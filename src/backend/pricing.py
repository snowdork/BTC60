"""Provider pricing, history cache, and executable Up quotes."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.client import IncompleteRead
import json
import logging
import math
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import CONST
import live_oil
import odds
import oilprice_api
import simulated_prices

LOG = logging.getLogger(__name__)
HISTORY_CACHE = {}
HISTORY_LOCK = threading.Lock()
HISTORY_LOAD_LOCKS = tuple(threading.Lock() for _ in range(32))

_resolve_instrument = None


def configure(resolve_instrument):
    """Bind the catalog resolver from the server module after it is defined."""
    global _resolve_instrument
    _resolve_instrument = resolve_instrument


def _instrument(coin, source=None):
    """Return an explicit source or resolve the live catalog entry."""
    if source is not None:
        return source
    if _resolve_instrument is None:
        raise RuntimeError('Pricing is not configured.')
    return _resolve_instrument(coin)


def exact_candle_close(candles, boundary):
    """Return a positive numeric close for the exact preceding minute, ignoring malformed rows."""
    if not isinstance(candles, (list, tuple)):
        return None
    for candle in candles:
        if (isinstance(candle, (list, tuple)) and len(candle) >= 5
                and type(candle[0]) in (int, float) and candle[0] == boundary - 60
                and type(candle[4]) in (int, float) and math.isfinite(candle[4]) and candle[4] > 0):
            return float(candle[4])
    return None


def candle_close(coin, boundary, source=None, *, fresh=False):
    """Fetch the exact closing benchmark immediately before a UTC interval boundary; fail if it is unavailable."""
    record = _instrument(coin, source)
    if record['feed'] == 'oilpriceapi':
        raise ValueError('OilPriceAPI spot feed has no minute benchmark for this interval.')
    if record['feed'] == 'twelvedata':
        history = live_oil.candles(record['product'], boundary - 60, boundary)
        candle = next((c for c in history if c[0] == boundary - 60), None)
        if candle is None:
            raise ValueError('Exact oil settlement minute unavailable. Retry shortly.')
        return candle[4]
    if record['feed'] == 'simulated':
        return simulated_prices.price(coin, record['demo_base'], boundary - 1)
    # Order-time strike/odds may reuse the volatility cache; settlement must not.
    if not fresh:
        with HISTORY_LOCK:
            snapshots = [(key[1], candles) for key, candles in HISTORY_CACHE.items() if key[0] == record['product']]
        for _, candles in sorted(snapshots, key=lambda item: item[0], reverse=True):
            close = exact_candle_close(candles, boundary)
            if close is not None:
                return close
    product = urllib.parse.quote(record['product'], safe='')
    # Widen retries to bypass a cached empty narrow response, retaining the exact minute.
    for attempt, padding in enumerate((0, 120, 300)):
        start = datetime.fromtimestamp(boundary - 60 - padding, timezone.utc).isoformat()
        end = datetime.fromtimestamp(boundary, timezone.utc).isoformat()
        query = urllib.parse.urlencode({'granularity': 60, 'start': start, 'end': end})
        request = urllib.request.Request(
            f'{CONST.COINBASE_API_BASE}/products/{product}/candles?{query}',
            headers={'User-Agent': CONST.COINBASE_USER_AGENT, 'Cache-Control': 'no-cache'})
        try:
            with urllib.request.urlopen(request, timeout=CONST.COINBASE_CANDLE_TIMEOUT) as response:
                candles = json.load(response)
            close = exact_candle_close(candles, boundary)
            if close is not None:
                return close
        except urllib.error.HTTPError as error:
            error.close()
            if error.code != 429 and error.code < 500:
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError, IncompleteRead, json.JSONDecodeError):
            pass
        if attempt < 2:
            time.sleep(0.5 * (attempt + 1))
    LOG.warning('Benchmark unavailable coin=%s product=%s minute=%s after 3 attempts',
                coin, record['product'], boundary - 60)
    raise ValueError('Benchmark history is unavailable. Try again shortly.')


def settlement_close(coin, boundary, source=None):
    """Fetch an authoritative settlement close, never reusing the volatility history cache."""
    return candle_close(coin, boundary, source=source, fresh=True)


def fresh_spot(coin, source=None):
    """Return a validated current quote; reject stale data and providers without tradable benchmarks."""
    record = _instrument(coin, source)
    if record['feed'] == 'oilpriceapi':
        return oilprice_api.fresh_spot(record['product'])
    if record['feed'] == 'twelvedata':
        return live_oil.quote(record['product'])['price']
    if record['feed'] == 'simulated':
        return simulated_prices.price(coin, record['demo_base'], int(time.time()))
    product = record['product']
    request = urllib.request.Request(
        f'{CONST.COINBASE_API_BASE}/products/{urllib.parse.quote(product, safe="")}/ticker',
        headers={'User-Agent': CONST.COINBASE_USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=CONST.COINBASE_SPOT_TIMEOUT) as response:
            ticker = json.load(response)
        timestamp = datetime.fromisoformat(ticker['time'].replace('Z', '+00:00')).timestamp()
        price = float(ticker['price'])
        if not math.isfinite(price) or price <= 0 or not -5 <= time.time() - timestamp <= 15:
            raise ValueError('Price feed stale. Wait for a fresh price before predicting.')
        return price
    except ValueError:
        raise
    except Exception:
        raise ValueError('Live price unavailable. Reconnect before predicting.')


def estimated_up(strike, spot, now, start, end, volatility, calibration=None):
    """Calculate the integer Up purchase probability from validated provider history and current price."""
    return max(1, min(99, math.floor(100 * odds.probability(strike, spot, now, end, volatility, calibration) + .5)))


def pricing_history(product, now, instrument=None):
    """Coalesce concurrent history loads for a product before checking the minute cache."""
    with HISTORY_LOAD_LOCKS[hash(product) % len(HISTORY_LOAD_LOCKS)]:
        return _pricing_history(product, now, instrument)


def _pricing_history(product, now, instrument=None):
    """Load and combine provider minute history for the trailing volatility window."""
    if instrument and instrument['feed'] == 'oilpriceapi':
        return oilprice_api.candles(product, 0, 0)
    if instrument and instrument['feed'] == 'twelvedata':
        boundary = int(now) // 60 * 60
        return live_oil.candles(product, boundary - CONST.HISTORY_WINDOW_SECONDS, boundary)
    if instrument and instrument['feed'] == 'simulated':
        boundary = int(now) // 60 * 60
        return simulated_prices.candles(
            instrument['symbol'], instrument['demo_base'],
            boundary - CONST.HISTORY_WINDOW_SECONDS, boundary)
    # Six requests stay below Coinbase's 300-candle limit per request.
    boundary = int(now) // 60 * 60
    key = (product, boundary)
    with HISTORY_LOCK:
        cached = HISTORY_CACHE.get(key)
    if cached is not None:
        return cached
    with HISTORY_LOCK:
        previous = max(
            (k for k in HISTORY_CACHE
             if k[0] == product and 0 < boundary - k[1] <= CONST.HISTORY_DELTA_WINDOW_SECONDS),
            default=None, key=lambda k: k[1])
        previous_candles = list(HISTORY_CACHE[previous]) if previous else []
    candles = {c[0]: c for c in previous_candles
               if boundary - CONST.HISTORY_WINDOW_SECONDS <= c[0] < boundary}
    batch = CONST.HISTORY_BATCH_SECONDS
    ranges = ([(previous[1] - 60, boundary)] if previous
              else [(boundary - (i + 1) * batch, boundary - i * batch) for i in range(6)])

    def fetch_batch(interval):
        """Fetch one historical candle batch for the pricing-history aggregation."""
        start, end = interval
        query = urllib.parse.urlencode({
            'granularity': 60,
            'start': datetime.fromtimestamp(start, timezone.utc).isoformat(),
            'end': datetime.fromtimestamp(end, timezone.utc).isoformat()})
        request = urllib.request.Request(
            f'{CONST.COINBASE_API_BASE}/products/{urllib.parse.quote(product, safe="")}/candles?{query}',
            headers={'User-Agent': CONST.COINBASE_USER_AGENT})
        with urllib.request.urlopen(request, timeout=CONST.COINBASE_HISTORY_TIMEOUT) as response:
            batch_rows = json.load(response)
        if not isinstance(batch_rows, list):
            raise ValueError('Invalid pricing history.')
        return [c for c in batch_rows
                if isinstance(c, list) and len(c) >= 5
                and all(isinstance(c[i], (int, float)) and math.isfinite(c[i]) for i in (0, 4))
                and c[4] > 0 and start <= c[0] < end]

    # A cold load takes two bounded waves; subsequent minutes fetch only the delta.
    with ThreadPoolExecutor(max_workers=3) as pool:
        for batch_rows in pool.map(fetch_batch, ranges):
            candles.update({c[0]: c for c in batch_rows})
    result = sorted(candles.values())
    with HISTORY_LOCK:
        for old in list(HISTORY_CACHE):
            if boundary - old[1] > CONST.HISTORY_CACHE_TTL_SECONDS:
                del HISTORY_CACHE[old]
        HISTORY_CACHE[key] = result
    return result


def market_up(coin, strike, spot, now, start, end, source=None):
    """Compute the executable Up quote for an instrument and prediction interval."""
    instrument = _instrument(coin, source)
    try:
        volatility = odds.minute_volatility(pricing_history(instrument['product'], now, instrument), now)
        return estimated_up(strike, spot, now, start, end, volatility, odds.calibrations().get(coin))
    except Exception:
        raise ValueError('Pricing history unavailable. Review again shortly.')
