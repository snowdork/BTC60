"""Local Predict60 demo server: SQLite accounts, sessions, orders and settlements."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from decimal import Decimal, ROUND_CEILING
import argparse
import CONST
import ipaddress
import odds
import contests
from google_login import DEFAULT_CLIENT_ID, GoogleVerificationUnavailable, configured_client_id, verify_google_login
from local_settings import local_signup_code
import simulated_prices
import live_oil
import oilprice_api
import weather
import fcntl
import hashlib
import html
import gzip
import json
import math
import logging
from p60_logging import configure
import os
import re
import secrets
import sqlite3
import time
import threading
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from http.client import IncompleteRead
from http import cookies
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FRONTEND = ROOT / "src/frontend"
SEEDS = ROOT / "src/seeds"
# Keep existing installations on their current database unless explicitly configured.
DEFAULT_DB = ROOT / 'data' / 'p60.sqlite3'
LEGACY_DB = ROOT / 'data' / 'btc60.sqlite3'
if not DEFAULT_DB.exists() and LEGACY_DB.exists():
    DEFAULT_DB = LEGACY_DB
DB = Path(os.environ.get('PREDICT60_DB') or os.environ.get('P60_DB')
          or os.environ.get('BTC60_DB') or DEFAULT_DB)
QUOTES = {'60-0': 68, '30-0': 54, '30-1': 58, '15-0': 49, '15-1': 57, '15-2': 62, '15-3': 50}
QUOTES.update({f'5-{index}': 50 for index in range(12)})
# Interval-only long plays: 6×4h, 2×12h, and 1×24h slots per GMT day.
QUOTES.update({f'240-{index}': 50 for index in range(6)})
QUOTES.update({f'720-{index}': 50 for index in range(2)})
QUOTES['1440-0'] = 50
COMING_SOON_CATEGORIES = {'oil', 'weather'}
AUTH_ATTEMPTS = {}
AUTH_LOCK = threading.Lock()
SETTLE_LOCK = threading.Lock()
STATIC_CACHE = {}
LOG = logging.getLogger(__name__)
PUBLIC_ASSETS = {
    'assets/previews/interval-playfield.png',
    'assets/previews/prediction-playfield.png',
    'assets/backgrounds/icy-coins-color.webp',
    'assets/backgrounds/tropical-markets.webp',
    'assets/backgrounds/markets-horizon.webp',
    'assets/backgrounds/btc-clouds-oil-flares.webp',
    'assets/backgrounds/prediction-master-splash.webp',
    'assets/brand/p60-mark.svg',
    'assets/fonts/manrope-latin.woff2',
    'assets/fonts/space-grotesk-latin.woff2',
    'assets/fonts/manrope-OFL.txt',
    'assets/fonts/spacegrotesk-OFL.txt',
}
PUBLIC_FILES = {
    'brand.css', 'hud.css',
    'password.html', 'password.js',
    'contests.html', 'contests.js', 'contests.css', 'sponsor.js',
    'account.js',
    'splash.css', 'splash.js',
    'app.js', 'segment-card.js',
    'auth.css',
    'auth.js', 'google-onboarding.js', 'google-link.html',
    'bootstrap.js',
    'btc-chart.js',
    'categories.css',
    'categories.html',
    'categories.js',
    'coins.js',
    'community.js',
    'index.html',
    'login.html',
    'market-model.js',
    'market-detail.js',
    'metal.css',
    'minute-trend.js',
    'portfolio-model.js',
    'portfolio.css',
    'portfolio.html',
    'portfolio.js',
    'prediction-den.css',
    'prediction-den.html',
    'responsive.css',
    'signup.html',
    'styles.css',
    'theme.css',
    'theme.js',
    'orientation.js',
    'terminal-menu.js',
    'island-auth.css',
    'welcome.css',
    'welcome.js',
    'welcome.html',
}


def configured_public_origin(value=None):
    """Return and validate the optional exact browser origin used behind a proxy."""
    origin = (os.environ.get('P60_HOST', '') if value is None else value).strip()
    if not origin:
        return ''
    try:
        parsed = urllib.parse.urlsplit(origin)
        port = parsed.port  # Force validation of malformed ports.
    except ValueError as error:
        raise ValueError(f'Invalid P60_HOST: {error}') from error
    if (parsed.scheme not in ('http', 'https') or not parsed.hostname
            or parsed.username or parsed.password or parsed.path
            or parsed.query or parsed.fragment):
        raise ValueError('P60_HOST must be an exact http(s) origin with no path, credentials, query, or fragment.')
    default_port = 443 if parsed.scheme == 'https' else 80
    expected_netloc = parsed.hostname if port in (None, default_port) else f'{parsed.hostname}:{port}'
    if ':' in parsed.hostname:
        expected_netloc = f'[{parsed.hostname}]' if port in (None, default_port) else f'[{parsed.hostname}]:{port}'
    normalized = f'{parsed.scheme}://{expected_netloc}'
    if origin != normalized:
        raise ValueError(f'P60_HOST must use its normalized form: {normalized}')
    return origin


def configured_public_origins():
    """Explicit browser origins accepted for this deployment."""
    primary = configured_public_origin()
    aliases = os.environ.get('P60_ADDITIONAL_ORIGINS', '')
    return {origin for origin in [primary, *(
        configured_public_origin(value) for value in aliases.split(',') if value.strip()
    )] if origin}


def configured_signup_code():
    """Honor explicit environment settings; support saved codes for local Python runs."""
    if 'P60_SIGNUP_CODE' in os.environ:
        return os.environ['P60_SIGNUP_CODE']
    # A production origin must continue to use its deployment's environment.
    origin = configured_public_origin()
    hostname = urllib.parse.urlsplit(origin).hostname if origin else None
    if hostname not in (None, 'localhost', '127.0.0.1', '::1'):
        return ''
    return local_signup_code(ROOT)


def trusted_proxies():
    """Parse explicitly trusted reverse-proxy addresses from the environment."""
    configured = os.environ.get('P60_TRUSTED_PROXIES', '').strip()
    if not configured:
        return set()
    try:
        return {str(ipaddress.ip_address(value.strip())) for value in configured.split(',') if value.strip()}
    except ValueError as error:
        raise ValueError(f'Invalid P60_TRUSTED_PROXIES: {error}') from error


def secure_session_cookies():
    """Require HTTPS-only cookies whenever the configured public origin uses HTTPS."""
    override = os.environ.get('P60_SECURE_COOKIES', '').strip().lower()
    if override not in ('', '0', '1', 'false', 'true', 'no', 'yes'):
        raise ValueError('P60_SECURE_COOKIES must be true/false or 1/0.')
    return configured_public_origin().startswith('https://') or override in ('1', 'true', 'yes')


def request_cookie(header, name):
    """Read an application cookie without parsing unrelated providers' cookie values."""
    for part in header.split(';'):
        key, separator, _ = part.strip().partition('=')
        if not separator or key != name:
            continue
        jar = cookies.SimpleCookie()
        try:
            jar.load(part.strip())
            return jar[name].value
        except (cookies.CookieError, KeyError):
            return None
    return None


def session_cookie(value, max_age):
    """Build matching login/logout cookie attributes for the current deployment."""
    attributes = [f'p60_session={value}', 'HttpOnly', 'SameSite=Lax', 'Path=/', f'Max-Age={max_age}']
    if secure_session_cookies():
        attributes.append('Secure')
    return '; '.join(attributes)


def validate_environment():
    """Fail startup before binding when deployment security settings are malformed."""
    configured_public_origins()
    trusted_proxies()
    secure_session_cookies()


class AuthenticationError(ValueError):
    """An expected authentication rejection safe to present to the user."""

    def __init__(self, message, status=400):
        """Attach the HTTP status for an expected, user-facing rejection."""
        super().__init__(message)
        self.status = status


def validate_signup_code(provided):
    """Apply the same organizer-code gate to password and Google registration."""
    if not CONST.SIGNUP_CODE_REQUIRED:
        return
    expected = configured_signup_code()
    if not expected:
        raise AuthenticationError('Signup is currently unavailable.', status=503)
    if not isinstance(provided, str) or not secrets.compare_digest(provided.encode(), expected.encode()):
        raise AuthenticationError('Invalid signup code.', status=403)


class Predict60HTTPServer(ThreadingHTTPServer):
    """Bounded, promptly terminating HTTP server intended for loopback proxying."""
    daemon_threads = True
    request_queue_size = 128
    allow_reuse_address = True

    def __init__(self, *args, **kwargs):
        """Limit in-flight HTTP threads so bursts cannot exhaust VPS memory."""
        limit = int(os.environ.get('P60_MAX_REQUESTS', '32'))
        if not 1 <= limit <= 256:
            raise ValueError('P60_MAX_REQUESTS must be between 1 and 256.')
        self.request_slots = threading.BoundedSemaphore(limit)
        super().__init__(*args, **kwargs)

    def process_request(self, request, client_address):
        """Reject overload promptly instead of creating an unbounded request thread."""
        if not self.request_slots.acquire(blocking=False):
            try:
                request.settimeout(1)
                request.sendall(b'HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nRetry-After: 1\r\nConnection: close\r\n\r\n')
            except OSError:
                pass
            finally:
                self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.request_slots.release()
            raise

    def process_request_thread(self, request, client_address):
        """Return the concurrency slot even if a request handler raises."""
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.request_slots.release()


@contextmanager
def connect():
    """Commit or roll back one database scope and always close its connection."""
    conn = sqlite3.connect(DB, timeout=CONST.SQLITE_TIMEOUT_SECONDS)
    try:
        conn.row_factory = sqlite3.Row
        conn.execute('PRAGMA foreign_keys=ON')
        with conn:
            yield conn
    finally:
        conn.close()


def initialize():
    """Create missing tables and apply idempotent catalog migrations while preserving saved accounts and orders."""
    DB.parent.mkdir(parents=True, exist_ok=True)
    with connect() as conn:
        seed_coins = not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='coins'").fetchone()
        cap = CONST.MAX_ENABLED_INSTRUMENTS
        conn.executescript(f'''
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS coins (
          symbol TEXT PRIMARY KEY, name TEXT NOT NULL, product TEXT UNIQUE NOT NULL,
          precision INTEGER NOT NULL CHECK(precision BETWEEN 0 AND 12),
          demo_base REAL NOT NULL CHECK(demo_base>0), icon TEXT NOT NULL DEFAULT '',
          enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)), sort_order INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS catalog_migrations (version INTEGER PRIMARY KEY);
        CREATE TRIGGER IF NOT EXISTS max_enabled_coins_insert BEFORE INSERT ON coins
        WHEN NEW.enabled=1 AND (SELECT count(*) FROM coins WHERE enabled=1)>={cap}
        BEGIN SELECT RAISE(ABORT,'Maximum enabled prediction coins reached'); END;
        CREATE TRIGGER IF NOT EXISTS max_enabled_coins_update BEFORE UPDATE OF enabled ON coins
        WHEN NEW.enabled=1 AND OLD.enabled=0 AND (SELECT count(*) FROM coins WHERE enabled=1)>={cap}
        BEGIN SELECT RAISE(ABORT,'Maximum enabled prediction coins reached'); END;
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL, salt TEXT NOT NULL,
          balance_cents INTEGER NOT NULL DEFAULT 1000000 CHECK(balance_cents>=0), created_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS google_identities (
          google_sub TEXT PRIMARY KEY, user_id INTEGER UNIQUE NOT NULL REFERENCES users(id),
          created_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS signup_events (
          address TEXT NOT NULL, created_at INTEGER NOT NULL,
          successful INTEGER NOT NULL CHECK(successful IN (0,1)));
        CREATE INDEX IF NOT EXISTS signup_events_address ON signup_events(address,successful,created_at);
        CREATE INDEX IF NOT EXISTS signup_events_time ON signup_events(created_at);
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
          csrf TEXT NOT NULL, expires_at INTEGER NOT NULL,
          last_seen_at INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS predictions (
          id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), request_id TEXT NOT NULL,
          coin TEXT NOT NULL REFERENCES coins(symbol), market_id TEXT NOT NULL, side TEXT NOT NULL CHECK(side IN ('up','down')),
          starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, strike REAL NOT NULL,
          cents INTEGER NOT NULL CHECK(cents BETWEEN 1 AND 99), contracts INTEGER NOT NULL CHECK(contracts>0),
          cost_cents INTEGER NOT NULL, created_at INTEGER NOT NULL, UNIQUE(user_id,request_id));
        CREATE TABLE IF NOT EXISTS settlements (
          prediction_id TEXT PRIMARY KEY REFERENCES predictions(id), close_price REAL NOT NULL,
          outcome TEXT NOT NULL, payout_cents INTEGER NOT NULL, settled_at INTEGER NOT NULL,
          source TEXT NOT NULL DEFAULT 'Coinbase minute-close proxy');
        CREATE TRIGGER IF NOT EXISTS prediction_coin_exists BEFORE INSERT ON predictions
        WHEN NOT EXISTS(SELECT 1 FROM coins WHERE symbol=NEW.coin)
        BEGIN SELECT RAISE(ABORT,'Unknown coin'); END;
        CREATE TRIGGER IF NOT EXISTS preserve_prediction_coin BEFORE DELETE ON coins
        WHEN EXISTS(SELECT 1 FROM predictions WHERE coin=OLD.symbol)
        BEGIN SELECT RAISE(ABORT,'Coin has predictions; disable it instead'); END;
        CREATE TRIGGER IF NOT EXISTS preserve_prediction_symbol BEFORE UPDATE OF symbol ON coins
        WHEN EXISTS(SELECT 1 FROM predictions WHERE coin=OLD.symbol)
        BEGIN SELECT RAISE(ABORT,'Coin has predictions; preserve its symbol'); END;
        CREATE INDEX IF NOT EXISTS predictions_user ON predictions(user_id,created_at);
        CREATE INDEX IF NOT EXISTS predictions_due ON predictions(ends_at);
        CREATE INDEX IF NOT EXISTS predictions_user_window ON predictions(user_id,coin,starts_at,ends_at);
        CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
        CREATE INDEX IF NOT EXISTS sessions_user_seen ON sessions(user_id,last_seen_at);
        CREATE INDEX IF NOT EXISTS sessions_active ON sessions(expires_at,last_seen_at);
        ''')
        contests.initialize(conn)
        if seed_coins:
            for coin in json.loads((SEEDS / 'coins.seed.json').read_text()):
                conn.execute('INSERT INTO coins(symbol,name,product,precision,demo_base,icon,enabled,sort_order) VALUES(?,?,?,?,?,?,?,?)', (coin['symbol'],coin['name'],coin['product'],coin['precision'],coin['demoBase'],coin['icon'],int(coin['enabled']),coin['sortOrder']))
        # Apply this migration once; saved prediction sources and account state must survive restarts.
        if not conn.execute('SELECT 1 FROM catalog_migrations WHERE version=1').fetchone():
            # Add new catalog entries once, preserving administrator changes on restart.
            for coin in json.loads((SEEDS / 'coins.seed.json').read_text())[5:]:
                if conn.execute('SELECT 1 FROM coins WHERE symbol=?', (coin['symbol'],)).fetchone():
                    continue
                room = conn.execute('SELECT count(*) FROM coins WHERE enabled=1').fetchone()[0] < 8
                conn.execute('INSERT INTO coins(symbol,name,product,precision,demo_base,icon,enabled,sort_order) VALUES(?,?,?,?,?,?,?,?)', (coin['symbol'],coin['name'],coin['product'],coin['precision'],coin['demoBase'],coin['icon'],int(coin['enabled'] and room),coin['sortOrder']))
            conn.execute('INSERT INTO catalog_migrations VALUES(1)')
        # Apply this migration once; saved prediction sources and account state must survive restarts.
        if not conn.execute('SELECT 1 FROM catalog_migrations WHERE version=2').fetchone():
            conn.execute("UPDATE coins SET enabled=0 WHERE symbol='LINK'")
            coin = next(c for c in json.loads((SEEDS / 'coins.seed.json').read_text()) if c['symbol']=='LTC')
            room = conn.execute('SELECT count(*) FROM coins WHERE enabled=1').fetchone()[0] < 8
            conn.execute('INSERT OR IGNORE INTO coins(symbol,name,product,precision,demo_base,icon,enabled,sort_order) VALUES(?,?,?,?,?,?,?,?)', (coin['symbol'],coin['name'],coin['product'],coin['precision'],coin['demoBase'],coin['icon'],int(room),coin['sortOrder']))
            conn.execute('INSERT INTO catalog_migrations VALUES(2)')


        # Add categories without rebuilding existing accounts or prediction tables.
        conn.execute('CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, icon TEXT NOT NULL, accent TEXT NOT NULL, background TEXT NOT NULL, unit TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0)')
        # Insert missing category metadata without overwriting administrator customizations.
        for category in json.loads((SEEDS / 'categories.seed.json').read_text()):
            conn.execute('INSERT OR IGNORE INTO categories VALUES(?,?,?,?,?,?,?,?)', (category['id'],category['name'],category['description'],category['icon'],category['accent'],category['background'],category['unit'],category['sortOrder']))
        columns = {row['name'] for row in conn.execute('PRAGMA table_info(coins)')}
        for name, definition in [('category', "TEXT NOT NULL DEFAULT 'crypto'"), ('feed', "TEXT NOT NULL DEFAULT 'coinbase' CHECK(feed IN ('coinbase','simulated'))"), ('unit', "TEXT NOT NULL DEFAULT 'USD'")]:
            if name not in columns:
                conn.execute(f'ALTER TABLE coins ADD COLUMN {name} {definition}')
        cap = CONST.MAX_ENABLED_INSTRUMENTS
        conn.executescript(f"""
        DROP TRIGGER IF EXISTS max_enabled_coins_insert;
        DROP TRIGGER IF EXISTS max_enabled_coins_update;
        CREATE TRIGGER max_enabled_coins_insert BEFORE INSERT ON coins
        WHEN NEW.enabled=1 AND (SELECT count(*) FROM coins WHERE enabled=1 AND category=NEW.category)>={cap}
        BEGIN SELECT RAISE(ABORT,'Maximum enabled instruments per category reached'); END;
        CREATE TRIGGER max_enabled_coins_update BEFORE UPDATE OF enabled,category ON coins
        WHEN NEW.enabled=1 AND (OLD.enabled=0 OR OLD.category<>NEW.category)
          AND (SELECT count(*) FROM coins WHERE enabled=1 AND category=NEW.category)>={cap}
        BEGIN SELECT RAISE(ABORT,'Maximum enabled instruments per category reached'); END;
        CREATE TRIGGER IF NOT EXISTS preserve_prediction_feed BEFORE UPDATE OF product,feed,category,demo_base ON coins
        WHEN (NEW.product<>OLD.product OR NEW.feed<>OLD.feed OR NEW.category<>OLD.category OR NEW.demo_base<>OLD.demo_base)
          AND EXISTS(SELECT 1 FROM predictions WHERE coin=OLD.symbol)
        BEGIN SELECT RAISE(ABORT,'Instrument has predictions; preserve its price source'); END;
        CREATE TRIGGER IF NOT EXISTS instrument_category_insert BEFORE INSERT ON coins
        WHEN NOT EXISTS(SELECT 1 FROM categories WHERE id=NEW.category)
        BEGIN SELECT RAISE(ABORT,'Unknown category'); END;
        CREATE TRIGGER IF NOT EXISTS instrument_category_update BEFORE UPDATE OF category ON coins
        WHEN NOT EXISTS(SELECT 1 FROM categories WHERE id=NEW.category)
        BEGIN SELECT RAISE(ABORT,'Unknown category'); END;
        CREATE TRIGGER IF NOT EXISTS preserve_instrument_category BEFORE DELETE ON categories
        WHEN EXISTS(SELECT 1 FROM coins WHERE category=OLD.id)
        BEGIN SELECT RAISE(ABORT,'Category has instruments'); END;
        CREATE TRIGGER IF NOT EXISTS preserve_category_id BEFORE UPDATE OF id ON categories
        WHEN EXISTS(SELECT 1 FROM coins WHERE category=OLD.id)
        BEGIN SELECT RAISE(ABORT,'Category has instruments; preserve its id'); END;
        CREATE INDEX IF NOT EXISTS coins_category ON coins(category,enabled,sort_order);
        """)
        # Apply this migration once; saved prediction sources and account state must survive restarts.
        if not conn.execute('SELECT 1 FROM catalog_migrations WHERE version=3').fetchone():
            for instrument in json.loads((SEEDS / 'oil.seed.json').read_text()):
                conn.execute('INSERT INTO coins(symbol,name,product,precision,demo_base,icon,enabled,sort_order,category,feed,unit) VALUES(?,?,?,?,?,?,?,?,?,?,?)', (instrument['symbol'],instrument['name'],instrument['product'],instrument['precision'],instrument['demoBase'],instrument['icon'],int(instrument['enabled']),instrument['sortOrder'],instrument['category'],instrument['feed'],instrument['unit']))
            conn.execute('INSERT INTO catalog_migrations VALUES(3)')

        conn.executescript("""
        CREATE TABLE IF NOT EXISTS instrument_sources(
          coin TEXT PRIMARY KEY REFERENCES coins(symbol), provider TEXT NOT NULL CHECK(provider='twelvedata'),
          product TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS prediction_sources(
          prediction_id TEXT PRIMARY KEY REFERENCES predictions(id), provider TEXT NOT NULL,
          product TEXT NOT NULL);
        """)
        # Apply this migration once; saved prediction sources and account state must survive restarts.
        if not conn.execute('SELECT 1 FROM catalog_migrations WHERE version=4').fetchone():
            for row in conn.execute("SELECT symbol FROM coins WHERE category='oil'").fetchall():
                conn.execute('INSERT OR IGNORE INTO instrument_sources VALUES(?,?,?)',(row['symbol'],'twelvedata',live_oil.SYMBOLS.get(row['symbol'],'')))
            conn.execute('INSERT INTO catalog_migrations VALUES(4)')

        # Apply this migration once; saved prediction sources and account state must survive restarts.
        if not conn.execute('SELECT 1 FROM catalog_migrations WHERE version=5').fetchone():
            conn.executescript("""
            ALTER TABLE instrument_sources RENAME TO instrument_sources_v4;
            CREATE TABLE instrument_sources(
              coin TEXT PRIMARY KEY REFERENCES coins(symbol),
              provider TEXT NOT NULL CHECK(provider IN ('twelvedata','oilpriceapi')),
              product TEXT NOT NULL DEFAULT '');
            INSERT INTO instrument_sources SELECT * FROM instrument_sources_v4;
            DROP TABLE instrument_sources_v4;
            INSERT INTO catalog_migrations VALUES(5);
            """)
        # Expand the curated crypto set once, preserving saved sources and later admin edits.
        if not conn.execute('SELECT 1 FROM catalog_migrations WHERE version=6').fetchone():
            additions = [coin for coin in json.loads((SEEDS / 'coins.seed.json').read_text())
                         if coin['symbol'] in ('LINK', 'AVAX', 'SUI')]
            for coin in additions:
                conn.execute('INSERT OR IGNORE INTO coins(symbol,name,product,precision,demo_base,icon,enabled,sort_order) VALUES(?,?,?,?,?,?,0,?)',
                             (coin['symbol'], coin['name'], coin['product'], coin['precision'], coin['demoBase'], coin['icon'], coin['sortOrder']))
                room = conn.execute("SELECT count(*) FROM coins WHERE enabled=1 AND category='crypto'").fetchone()[0] < CONST.MAX_ENABLED_INSTRUMENTS
                if room:
                    conn.execute("UPDATE coins SET enabled=1,sort_order=? WHERE symbol=? AND category='crypto' AND feed='coinbase' AND product=?",
                                 (coin['sortOrder'], coin['symbol'], coin['product']))
            conn.execute('INSERT INTO catalog_migrations VALUES(6)')

        # Raise crypto capacity and enable SHIB, PEPE, UNI, and BNB once.
        if not conn.execute('SELECT 1 FROM catalog_migrations WHERE version=7').fetchone():
            cap = CONST.MAX_ENABLED_INSTRUMENTS
            conn.executescript(f"""
            DROP TRIGGER IF EXISTS max_enabled_coins_insert;
            DROP TRIGGER IF EXISTS max_enabled_coins_update;
            CREATE TRIGGER max_enabled_coins_insert BEFORE INSERT ON coins
            WHEN NEW.enabled=1 AND (SELECT count(*) FROM coins WHERE enabled=1 AND category=NEW.category)>={cap}
            BEGIN SELECT RAISE(ABORT,'Maximum enabled instruments per category reached'); END;
            CREATE TRIGGER max_enabled_coins_update BEFORE UPDATE OF enabled,category ON coins
            WHEN NEW.enabled=1 AND (OLD.enabled=0 OR OLD.category<>NEW.category)
              AND (SELECT count(*) FROM coins WHERE enabled=1 AND category=NEW.category)>={cap}
            BEGIN SELECT RAISE(ABORT,'Maximum enabled instruments per category reached'); END;
            """)
            additions = [coin for coin in json.loads((SEEDS / 'coins.seed.json').read_text())
                         if coin['symbol'] in ('BNB', 'UNI', 'PEPE', 'SHIB')]
            for coin in additions:
                conn.execute(
                    'INSERT OR IGNORE INTO coins(symbol,name,product,precision,demo_base,icon,enabled,sort_order,category,feed,unit) '
                    "VALUES(?,?,?,?,?,?,0,?,'crypto','coinbase','USD')",
                    (coin['symbol'], coin['name'], coin['product'], coin['precision'],
                     coin['demoBase'], coin['icon'], coin['sortOrder']))
                # Refresh catalog fields for coins that already existed (e.g. disabled rows).
                conn.execute(
                    'UPDATE coins SET name=?, product=?, precision=?, demo_base=?, icon=?, sort_order=? '
                    "WHERE symbol=? AND category='crypto' AND feed='coinbase'",
                    (coin['name'], coin['product'], coin['precision'], coin['demoBase'],
                     coin['icon'], coin['sortOrder'], coin['symbol']))
                room = conn.execute(
                    "SELECT count(*) FROM coins WHERE enabled=1 AND category='crypto'").fetchone()[0] < CONST.MAX_ENABLED_INSTRUMENTS
                if room:
                    conn.execute(
                        "UPDATE coins SET enabled=1 WHERE symbol=? AND category='crypto' AND feed='coinbase' AND product=?",
                        (coin['symbol'], coin['product']))
            conn.execute('INSERT INTO catalog_migrations VALUES(7)')

        # Drop stale WLFI (thin Coinbase updates) and enable SHIB once; keep WLFI rows for history.
        if not conn.execute('SELECT 1 FROM catalog_migrations WHERE version=8').fetchone():
            conn.execute("UPDATE coins SET enabled=0 WHERE symbol='WLFI'")
            additions = [coin for coin in json.loads((SEEDS / 'coins.seed.json').read_text())
                         if coin['symbol'] == 'SHIB']
            for coin in additions:
                conn.execute(
                    'INSERT OR IGNORE INTO coins(symbol,name,product,precision,demo_base,icon,enabled,sort_order,category,feed,unit) '
                    "VALUES(?,?,?,?,?,?,0,?,'crypto','coinbase','USD')",
                    (coin['symbol'], coin['name'], coin['product'], coin['precision'],
                     coin['demoBase'], coin['icon'], coin['sortOrder']))
                conn.execute(
                    'UPDATE coins SET name=?, product=?, precision=?, demo_base=?, icon=?, sort_order=? '
                    "WHERE symbol=? AND category='crypto' AND feed='coinbase'",
                    (coin['name'], coin['product'], coin['precision'], coin['demoBase'],
                     coin['icon'], coin['sortOrder'], coin['symbol']))
                room = conn.execute(
                    "SELECT count(*) FROM coins WHERE enabled=1 AND category='crypto'").fetchone()[0] < CONST.MAX_ENABLED_INSTRUMENTS
                if room:
                    conn.execute(
                        "UPDATE coins SET enabled=1 WHERE symbol=? AND category='crypto' AND feed='coinbase' AND product=?",
                        (coin['symbol'], coin['product']))
            conn.execute('INSERT INTO catalog_migrations VALUES(8)')

        # Cap crypto at 14 (7×2 picker) and retire TRUMP once; keep rows for settlement history.
        if not conn.execute('SELECT 1 FROM catalog_migrations WHERE version=9').fetchone():
            cap = CONST.MAX_ENABLED_INSTRUMENTS
            conn.execute("UPDATE coins SET enabled=0 WHERE symbol='TRUMP'")
            conn.executescript(f"""
            DROP TRIGGER IF EXISTS max_enabled_coins_insert;
            DROP TRIGGER IF EXISTS max_enabled_coins_update;
            CREATE TRIGGER max_enabled_coins_insert BEFORE INSERT ON coins
            WHEN NEW.enabled=1 AND (SELECT count(*) FROM coins WHERE enabled=1 AND category=NEW.category)>={cap}
            BEGIN SELECT RAISE(ABORT,'Maximum enabled instruments per category reached'); END;
            CREATE TRIGGER max_enabled_coins_update BEFORE UPDATE OF enabled,category ON coins
            WHEN NEW.enabled=1 AND (OLD.enabled=0 OR OLD.category<>NEW.category)
              AND (SELECT count(*) FROM coins WHERE enabled=1 AND category=NEW.category)>={cap}
            BEGIN SELECT RAISE(ABORT,'Maximum enabled instruments per category reached'); END;
            """)
            conn.execute('INSERT INTO catalog_migrations VALUES(9)')

        # Lifetime placed-stake tally. Backfill once, then each new prediction adds its cost.
        if not conn.execute('SELECT 1 FROM catalog_migrations WHERE version=10').fetchone():
            columns = {row['name'] for row in conn.execute('PRAGMA table_info(users)')}
            if 'historical_points_cents' not in columns:
                conn.execute('ALTER TABLE users ADD COLUMN historical_points_cents INTEGER NOT NULL DEFAULT 0')
            conn.execute('''UPDATE users SET historical_points_cents=(
              SELECT COALESCE(SUM(cost_cents),0) FROM predictions WHERE predictions.user_id=users.id)''')
            conn.execute('''CREATE TRIGGER IF NOT EXISTS historical_points_insert
              AFTER INSERT ON predictions
              BEGIN
                UPDATE users SET historical_points_cents=historical_points_cents+NEW.cost_cents
                WHERE id=NEW.user_id;
              END''')
            conn.execute('INSERT INTO catalog_migrations VALUES(10)')

        if oilprice_api.configured():
            for symbol,product in oilprice_api.SYMBOLS.items():
                conn.execute("UPDATE instrument_sources SET provider='oilpriceapi',product=? WHERE coin=?",(product,symbol))

    os.chmod(DB, 0o600)


def instrument_source(coin, legacy=False):
    """Resolve the authoritative feed and product, optionally retaining the legacy settlement source."""
    with connect() as conn:
        row=conn.execute('SELECT symbol,product,feed,demo_base,category FROM coins WHERE symbol=?',(coin,)).fetchone()
        override=None if legacy else conn.execute('SELECT provider,product FROM instrument_sources WHERE coin=?',(coin,)).fetchone()
    if not row:
        raise ValueError('Unknown instrument.')
    source=dict(row)
    if override:
        source.update(feed=override['provider'],product=override['product'])
    return source



import pricing
from pricing import (
    HISTORY_CACHE, HISTORY_LOCK, HISTORY_LOAD_LOCKS,
    exact_candle_close, candle_close, fresh_spot,
    estimated_up, pricing_history, market_up,
)
pricing.configure(instrument_source)


def settlement_close(coin, boundary, source=None):
    """Fetch an authoritative settlement close through the patchable candle_close binding."""
    return candle_close(coin, boundary, source=source, fresh=True)



def _pending_settlements(user_id=None):
    """Load unsettled predictions that are past the betting cutoff."""
    with connect() as conn:
        query = ('SELECT p.*,ps.provider AS frozen_provider,ps.product AS frozen_product '
                 'FROM predictions p LEFT JOIN settlements s ON s.prediction_id=p.id '
                 'LEFT JOIN prediction_sources ps ON ps.prediction_id=p.id '
                 'WHERE s.prediction_id IS NULL AND p.ends_at<=?')
        parameters = [int(time.time()) - CONST.BETTING_CUTOFF_SECONDS]
        if user_id is not None:
            query += ' AND p.user_id=?'
            parameters.append(user_id)
        return conn.execute(query, parameters).fetchall()


def _settlement_source_label(feed):
    """Human-readable settlement source for a frozen feed."""
    if feed == 'twelvedata':
        return 'Twelve Data live oil minute close'
    if feed == 'simulated':
        return 'Simulated oil minute close · ' + simulated_prices.VERSION
    return 'Coinbase minute-close proxy'


def _resolve_settlement_prices(pending):
    """Fetch authoritative open/close for unique interval keys.

    Outcome uses the interval open and close, never a per-order cached strike, so
    every prediction on the same window shares one Up/Down result. Failures stay
    deferred; prices are never invented. Runs without the settle lock so concurrent
    account polls are not blocked on provider HTTP/sleep.
    """
    opens, closes, sources, failed, ready = {}, {}, {}, set(), []
    for p in pending:
        if p['coin'] not in sources:
            sources[p['coin']] = instrument_source(p['coin'], legacy=True)
        source = dict(sources[p['coin']])
        if p['frozen_provider'] is not None:
            source.update(feed=p['frozen_provider'], product=p['frozen_product'])
        open_key = (p['coin'], p['starts_at'], source['feed'], source['product'])
        close_key = (p['coin'], p['ends_at'], source['feed'], source['product'])
        if open_key in failed or close_key in failed:
            continue
        try:
            if open_key not in opens:
                opens[open_key] = settlement_close(p['coin'], p['starts_at'], source=source)
            if close_key not in closes:
                closes[close_key] = settlement_close(p['coin'], p['ends_at'], source=source)
            strike = opens[open_key]
            close = closes[close_key]
        except Exception:
            failed.add(open_key)
            failed.add(close_key)
            LOG.debug('Settlement deferred prediction=%s', p['id'], exc_info=True)
            continue
        outcome = 'up' if close >= strike else 'down'
        payout = (p['cost_cents'] * 100 + p['cents'] - 1) // p['cents'] if outcome == p['side'] else 0
        ready.append((p, source, strike, close, outcome, payout))
    return ready


def _apply_settlements(ready):
    """Write all resolved settlements in one transaction and align stored opens."""
    if not ready:
        return
    now = int(time.time())
    with connect() as conn:
        conn.execute('BEGIN IMMEDIATE')
        for p, source, strike, close, outcome, payout in ready:
            settlement_source = _settlement_source_label(source['feed'])
            inserted = conn.execute(
                'INSERT OR IGNORE INTO settlements(prediction_id,close_price,outcome,payout_cents,settled_at,source) VALUES(?,?,?,?,?,?)',
                (p['id'], close, outcome, payout, now, settlement_source)).rowcount
            if inserted:
                # Keep the saved open on the shared interval benchmark used for outcome.
                if p['strike'] != strike:
                    conn.execute('UPDATE predictions SET strike=? WHERE id=?', (strike, p['id']))
                if not conn.execute('SELECT 1 FROM contest_entries WHERE prediction_id=?', (p['id'],)).fetchone():
                    conn.execute('UPDATE users SET balance_cents=balance_cents+? WHERE id=?', (payout, p['user_id']))
                LOG.info('Settlement prediction=%s user=%s coin=%s outcome=%s payout_cents=%s',
                         p['id'], p['user_id'], p['coin'], outcome, payout)


def _inconsistent_settlement_groups(conn, user_id=None):
    """Find settled intervals where stored opens or outcomes disagree across bets."""
    query = (
        'SELECT p.coin,p.starts_at,p.ends_at,'
        'COALESCE(ps.provider,\'\') AS feed,COALESCE(ps.product,\'\') AS product,'
        'COUNT(DISTINCT p.strike) AS strikes,COUNT(DISTINCT s.outcome) AS outcomes '
        'FROM predictions p JOIN settlements s ON s.prediction_id=p.id '
        'LEFT JOIN prediction_sources ps ON ps.prediction_id=p.id '
        'WHERE 1=1')
    parameters = []
    if user_id is not None:
        query += ' AND p.user_id=?'
        parameters.append(user_id)
    query += (' GROUP BY p.coin,p.starts_at,p.ends_at,feed,product '
              'HAVING strikes>1 OR outcomes>1')
    return conn.execute(query, parameters).fetchall()


def _repair_inconsistent_settlements(user_id=None):
    """Rebuild shared open/close outcomes when same-interval bets disagree.

    Contest scores read settlements live until finalize, so correcting payout and
    strike here repairs open hours without inventing prices.
    """
    with connect() as conn:
        groups = _inconsistent_settlement_groups(conn, user_id)
    if not groups:
        return
    for group in groups:
        source = instrument_source(group['coin'], legacy=True)
        if group['feed']:
            source = dict(source, feed=group['feed'], product=group['product'])
        try:
            strike = settlement_close(group['coin'], group['starts_at'], source=source)
            close = settlement_close(group['coin'], group['ends_at'], source=source)
        except Exception:
            LOG.debug('Settlement repair deferred coin=%s start=%s', group['coin'], group['starts_at'], exc_info=True)
            continue
        outcome = 'up' if close >= strike else 'down'
        with connect() as conn:
            rows = conn.execute(
                'SELECT p.id,p.user_id,p.side,p.cost_cents,p.cents,p.strike,s.outcome,s.payout_cents,s.close_price '
                'FROM predictions p JOIN settlements s ON s.prediction_id=p.id '
                'LEFT JOIN prediction_sources ps ON ps.prediction_id=p.id '
                'WHERE p.coin=? AND p.starts_at=? AND p.ends_at=? '
                'AND COALESCE(ps.provider,\'\')=? AND COALESCE(ps.product,\'\')=?',
                (group['coin'], group['starts_at'], group['ends_at'], group['feed'], group['product'])).fetchall()
            changes = []
            for row in rows:
                payout = (row['cost_cents'] * 100 + row['cents'] - 1) // row['cents'] if outcome == row['side'] else 0
                if row['strike'] == strike and row['outcome'] == outcome and row['payout_cents'] == payout and row['close_price'] == close:
                    continue
                changes.append((row, payout))
            if not changes:
                continue
            conn.execute('BEGIN IMMEDIATE')
            for row, payout in changes:
                conn.execute('UPDATE predictions SET strike=? WHERE id=?', (strike, row['id']))
                conn.execute(
                    'UPDATE settlements SET close_price=?,outcome=?,payout_cents=? WHERE prediction_id=?',
                    (close, outcome, payout, row['id']))
                LOG.info('Settlement repaired prediction=%s user=%s outcome=%s→%s payout_cents=%s→%s',
                         row['id'], row['user_id'], row['outcome'], outcome, row['payout_cents'], payout)


def _settle_due(user_id=None):
    """Resolve and write due settlements without taking the process lock (tests and settle_due)."""
    pending = _pending_settlements(user_id)
    ready = _resolve_settlement_prices(pending)
    _apply_settlements(ready)
    _repair_inconsistent_settlements(user_id)


def settle_due(user_id=None):
    """Settle due orders under a nonblocking lock; fetch provider prices outside the lock."""
    if not SETTLE_LOCK.acquire(blocking=False):
        return
    try:
        pending = _pending_settlements(user_id)
    finally:
        SETTLE_LOCK.release()
    ready = _resolve_settlement_prices(pending)
    if not SETTLE_LOCK.acquire(blocking=False):
        return
    try:
        _apply_settlements(ready)
        _repair_inconsistent_settlements(user_id)
        with connect() as conn:
            now = int(time.time())
            # Idle polls stay read-only while entries are pending; finalize + EOD only when ready.
            if contests.ready_to_finalize(conn, now):
                conn.execute('BEGIN IMMEDIATE')
                contests.finalize(conn, now)
                contests.end_of_day(conn, now)
    finally:
        SETTLE_LOCK.release()


def settlement_worker():
    """Retry pending settlements and end-of-day resets continuously without terminating the worker."""
    while True:
        try:
            settle_due()
        except Exception:
            LOG.error('Settlement worker failed; retrying in 30 seconds')
            LOG.debug('Settlement worker details', exc_info=True)
        time.sleep(30)


class Handler(SimpleHTTPRequestHandler):
    """Serve allowlisted frontend assets and account, quote, prediction, and community HTTP endpoints."""
    def __init__(self, *args, **kwargs):
        """Initialize the HTTP handler with this checkout as its static source directory."""
        super().__init__(*args, directory=str(FRONTEND), **kwargs)

    def setup(self):
        """Bound the lifetime of stalled backend connections from the local proxy."""
        super().setup()
        self.connection.settimeout(30)

    def client_ip(self):
        """Return a proxy-provided client IP only when the direct peer is trusted."""
        peer = str(ipaddress.ip_address(self.client_address[0]))
        if peer not in trusted_proxies():
            return peer
        forwarded = self.headers.get('X-Forwarded-For', '').strip()
        # The deployment proxy overwrites this header with exactly one address.
        if not forwarded or ',' in forwarded:
            return peer
        try:
            return str(ipaddress.ip_address(forwarded))
        except ValueError:
            return peer

    def log_message(self, format, *args):
        # Preserve existing HTTP diagnostics in debug mode.
        """Route HTTP diagnostics to debug logging without writing request bodies or credentials."""
        LOG.debug('%s %s', self.client_ip(), format % args)

    def log_request(self, code='-', size='-'):
        """Record user actions and server failures while keeping routine polling out of normal logs."""
        path = urllib.parse.urlsplit(self.path).path
        if self.command == 'POST':
            LOG.info('User action method=POST path=%s status=%s', path, code)
        elif str(code).startswith('5'):
            LOG.error('HTTP failure method=%s path=%s status=%s', self.command, path, code)
        super().log_request(code, size)

    def end_headers(self):
        """Add browser security headers before completing an HTTP response."""
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'same-origin')
        self.send_header('X-Frame-Options', 'DENY')
        if secure_session_cookies():
            self.send_header('Strict-Transport-Security', 'max-age=31536000')
        super().end_headers()

    def reply(self, status, payload, cookie=None):
        """Send a JSON response with no-store caching and an optional session cookie; suppress bodies for HEAD."""
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        if cookie:
            self.send_header('Set-Cookie', cookie)
        self.end_headers()
        if self.command!='HEAD':
            self.wfile.write(body)

    def redirect(self, target):
        """Send an uncached redirect with an empty response body."""
        self.send_response(302)
        self.send_header('Location', target)
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def session(self):
        """Validate the session cookie and expiry, then periodically refresh its activity timestamp."""
        token = request_cookie(self.headers.get('Cookie', ''), 'p60_session')
        if not token:
            return None
        with connect() as conn:
            session = conn.execute('SELECT s.*,u.name,u.email,u.balance_cents FROM sessions s JOIN users u ON u.id=s.user_id WHERE token_hash=? AND expires_at>?', (hashlib.sha256(token.encode()).hexdigest(), int(time.time()))).fetchone()
            if session and session['last_seen_at'] < int(time.time()) - CONST.SESSION_HEARTBEAT_SECONDS:
                conn.execute('UPDATE sessions SET last_seen_at=? WHERE token_hash=?', (int(time.time()), session['token_hash']))
            return session

    def account(self, session):
        """Build the signed-in account snapshot with saved predictions, settlement results, and CSRF token."""
        prediction_sql = ("SELECT p.*,CASE WHEN ce.prediction_id IS NULL THEN 'practice' ELSE 'contest' END AS mode,"
                          "i.category,i.name AS instrument_name,i.unit,ps.provider AS pricing_source,"
                          "s.close_price,s.outcome,s.payout_cents,s.settled_at,s.source "
                          "FROM predictions p LEFT JOIN contest_entries ce ON ce.prediction_id=p.id "
                          "JOIN coins i ON i.symbol=p.coin LEFT JOIN prediction_sources ps ON ps.prediction_id=p.id "
                          "LEFT JOIN settlements s ON s.prediction_id=p.id WHERE p.user_id=?")
        with connect() as conn:
            user = conn.execute('SELECT id,name,email,balance_cents,historical_points_cents FROM users WHERE id=?', (session['user_id'],)).fetchone()
            # Keep every unsettled row; cap settled history so 15s polls stay bounded.
            unsettled = [dict(row) for row in conn.execute(
                prediction_sql + ' AND s.prediction_id IS NULL ORDER BY p.created_at DESC',
                (session['user_id'],))]
            settled = [dict(row) for row in conn.execute(
                prediction_sql + ' AND s.prediction_id IS NOT NULL ORDER BY p.created_at DESC LIMIT ?',
                (session['user_id'], CONST.ACCOUNT_SETTLED_PREDICTION_LIMIT))]
            positions = unsettled + settled
            positions.sort(key=lambda row: row['created_at'], reverse=True)
            # Account heartbeats record GMT-day resets and award the current hour's 10k presence bonus.
            contests.end_of_day(conn)
            contest_wallet = contests.wallet(conn, session['user_id'], present=True)
            last_hour = contests.last_hour_score(conn, session['user_id'])
            last_day = contests.last_day_score(conn, session['user_id'])
        return {'user': dict(user), 'csrf': session['csrf'], 'predictions': positions,
                'predictionsTruncated': len(settled) >= CONST.ACCOUNT_SETTLED_PREDICTION_LIMIT,
                'contestWallet': contest_wallet, 'lastHourContest': last_hour, 'lastDayContest': last_day}

    def do_GET(self):
        """Dispatch read endpoints and enforce authentication and the static-file allowlist."""
        path = urllib.parse.urlsplit(self.path).path
        if path == '/api/sponsor':
            return self.reply(200, contests.sponsor())
        if path == '/api/contests':
            session = self.session()
            if not session:
                return self.reply(401, {'error': 'Log in to view contests.'})
            query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            try:
                before = int(query['before'][0]) if 'before' in query else None
                if before is not None and not 0 <= before <= 253402300799:
                    raise ValueError()
                kind = query.get('kind', ['hourly'])[0]
                if kind not in ('hourly', 'daily'):
                    raise ValueError()
            except (ValueError, TypeError):
                return self.reply(400, {'error': 'Choose a valid history timestamp or contest kind.'})
            with connect() as conn:
                dashboard = contests.dashboard(conn, session['user_id'], before=before, kind=kind)
            return self.reply(200, dashboard)
        if path == '/api/auth/google/csrf':
            # A cross-origin page cannot read this JSON or set our custom header.
            allowed = configured_public_origins() or {f'http://{self.headers.get("Host")}'}
            if (self.headers.get('X-Requested-With') != 'XMLHttpRequest'
                    or self.headers.get('Origin', next(iter(allowed))) not in allowed):
                return self.reply(403, {'error': 'Invalid request origin.'})
            csrf = secrets.token_urlsafe(32)
            cookie = f'p60_google_csrf={csrf}; HttpOnly; SameSite=Strict; Path=/api/auth/google; Max-Age=600'
            if secure_session_cookies():
                cookie += '; Secure'
            return self.reply(200, {'csrf': csrf}, cookie)
        if path == '/healthz':
            try:
                with connect() as conn:
                    conn.execute('SELECT id FROM users LIMIT 1').fetchone()
                return self.reply(200, {'ok': True})
            except (OSError, sqlite3.Error):
                return self.reply(503, {'ok': False})
        # Heartbeat valid sessions before counting distinct accounts across tabs/devices.
        if path == '/api/community':
            self.session()  # Record this signed-in visitor's heartbeat.
            now = int(time.time())
            with connect() as conn:
                total = conn.execute('SELECT count(*) FROM users').fetchone()[0]
                active = conn.execute(
                    'SELECT count(DISTINCT user_id) FROM sessions WHERE expires_at>? AND last_seen_at>=?',
                    (now, now - contests.ACTIVE_WINDOW_SECONDS)).fetchone()[0]
            return self.reply(200, {'users': total, 'activeUsers': active,
                                    'activeWindowSeconds': contests.ACTIVE_WINDOW_SECONDS})
        if path == '/api/categories':
            with connect() as conn:
                categories = [dict(row) for row in conn.execute('SELECT c.*,count(i.symbol) AS instrumentCount FROM categories c LEFT JOIN coins i ON i.category=c.id AND i.enabled=1 GROUP BY c.id ORDER BY c.sort_order,c.id')]
                instruments_by_category = {}
                overrides = {}
                for row in conn.execute(
                    'SELECT i.symbol,i.name,i.category,s.coin AS override_coin,s.product '
                    'FROM coins i LEFT JOIN instrument_sources s ON s.coin=i.symbol '
                    'WHERE i.enabled=1 ORDER BY i.sort_order,i.symbol'
                ):
                    instruments_by_category.setdefault(row['category'], []).append(row)
                    if row['override_coin'] is not None:
                        overrides[row['symbol']] = row['product']
                for category in categories:
                    if category['id'] == 'weather':
                        category.update(weather.catalog())
                        continue
                    instruments = instruments_by_category.get(category['id'], [])
                    category['instruments']=[{'symbol':i['symbol'],'name':i['name'],'liveSupported':bool(overrides.get(i['symbol'])) if i['symbol'] in overrides else True} for i in instruments]
                    if any(i['symbol'] in overrides for i in instruments):
                        category.update(provider=oilprice_api.PROVIDER if oilprice_api.configured() else 'Twelve Data',feedState='configured' if oilprice_api.configured() or live_oil.configured() else 'setup_required',supportedCount=sum(bool(overrides.get(i['symbol'])) for i in instruments),quoteCadence='Spot assessments · hourly predictions unavailable' if oilprice_api.configured() else 'Minute updates')
                    else:category.update(provider='Coinbase',feedState='available',supportedCount=len(instruments),quoteCadence='Streaming prices')
                    if category['id'] in COMING_SOON_CATEGORIES:
                        category.update(availability='coming_soon', tradable=False)
            return self.reply(200, {'categories':categories})
        if path == '/api/coins':
            with connect() as conn:
                records = [dict(row) for row in conn.execute(
                    'SELECT i.symbol,i.name,i.product,i.precision,i.demo_base AS demoBase,'
                    'i.icon,i.enabled,i.sort_order AS sortOrder,i.category,i.feed,i.unit,'
                    's.provider AS override_provider,s.product AS override_product '
                    'FROM coins i LEFT JOIN instrument_sources s ON s.coin=i.symbol '
                    'ORDER BY i.category,i.sort_order,i.symbol'
                )]
                for instrument in records:
                    provider = instrument.pop('override_provider')
                    product = instrument.pop('override_product')
                    if provider is not None:
                        configured = oilprice_api.configured() if provider == 'oilpriceapi' else live_oil.configured()
                        instrument.update(
                            feed=provider, product=product, maxPriceAgeMs=live_oil.MAX_AGE * 1000,
                            feedState='unsupported' if not product else 'configured' if configured else 'setup_required',
                        )
            return self.reply(200, {'coins': records, 'marketConfig': {'quotes': QUOTES, 'oddsVersion': odds.VERSION, 'calibrations': odds.calibrations(), 'settlement': {'source':'Coinbase Exchange', 'method':'Minute candle close immediately before interval boundaries', 'version':'coinbase-minute-close-v1', 'tie':'up'}}})
        if path in ('/api/spot','/api/candles'):
            query=urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            coin=query.get('coin',[''])[0]
            with connect() as conn:
                record=conn.execute('SELECT * FROM coins WHERE symbol=? AND enabled=1',(coin,)).fetchone()
            if not record:
                return self.reply(400, {'error':'Unknown instrument.'})
            record=instrument_source(coin)
            if record['feed'] not in ('simulated','twelvedata','oilpriceapi'):
                return self.reply(400, {'error':'Use the instrument price feed.'})
            now=int(time.time())
            if path=='/api/spot':
                try:
                    tick=oilprice_api.quote(record['product']) if record['feed']=='oilpriceapi' else live_oil.quote(record['product']) if record['feed']=='twelvedata' else {'price':simulated_prices.price(coin,record['demo_base'],now),'time':now*1000,'source':simulated_prices.VERSION}
                    return self.reply(200,tick)
                except ValueError as error:
                    return self.reply(503,{'error':str(error)})
            try:
                start=int(query.get('start',[''])[0]);end=int(query.get('end',[''])[0])
                # Allow a one-minute pad around a full 24h Interval play (1440m).
                if not now-86400*30<=start<end<=now or end-start>90000:
                    raise ValueError()
            except (ValueError,TypeError):
                return self.reply(400, {'error':'Choose a candle range within the last 30 days, at most 25 hours long.'})
            try:
                candles=oilprice_api.candles(record['product'],start,end) if record['feed']=='oilpriceapi' else live_oil.candles(record['product'],start,end) if record['feed']=='twelvedata' else simulated_prices.candles(coin,record['demo_base'],start,end)
                return self.reply(200,candles)
            except ValueError as error:
                return self.reply(503,{'error':str(error)})
        if path == '/api/pricing-history':
            query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            coin = query.get('coin', [''])[0]
            with connect() as conn:
                row = conn.execute('SELECT symbol,product,feed,demo_base FROM coins WHERE symbol=? AND enabled=1', (coin,)).fetchone()
            if row is None:
                return self.reply(400, {'error':'Unknown coin.'})
            try:
                source=instrument_source(coin)
                return self.reply(200, {'candles':pricing_history(source['product'], time.time(), source)})
            except Exception:
                return self.reply(503, {'error':'Pricing history unavailable.'})
        if path == '/api/account':
            session = self.session()
            if not session:
                return self.reply(401, {'error': 'Log in to save your predictions.'})
            return self.reply(200, self.account(session))
        if path.startswith('/api/'):
            return self.reply(404, {'error': 'Unknown endpoint.'})
        # Serve only public application assets, never SQLite, source or dotfiles.
        relative = urllib.parse.unquote(path).lstrip('/')
        if not relative:
            self.path = '/welcome.html'
        elif relative not in PUBLIC_FILES and relative not in PUBLIC_ASSETS and not (re.fullmatch(r'assets/coins/[a-zA-Z0-9_-]+\.svg', relative)):
            return self.reply(404, {'error': 'Not found.'})
        # Returning signed-in visitors enter categories without seeing the guest splash.
        if relative in {'', 'welcome.html'} and self.session():
            return self.redirect('/categories.html')
        if relative == 'index.html' and set(urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query).get('category', [])) & COMING_SOON_CATEGORIES:
            return self.redirect('/welcome.html')
        if relative == 'google-link.html' and not self.session():
            return self.redirect('/login.html?google=link')
        # Protect direct terminal/category URLs independently of client-side navigation.
        if relative in {'index.html', 'categories.html', 'contests.html', 'password.html', 'prediction-den.html'} and not self.session():
            return self.redirect('/welcome.html')
        self.serve_static()

    def serve_static(self):
        """Serve an allowlisted file with gzip, ETag revalidation, and private caching for account entry pages."""
        relative = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path).lstrip('/')
        path = FRONTEND / relative
        if not path.is_file():
            return self.reply(404, {'error': 'Not found.'})
        stat = path.stat()
        compressed = path.suffix in {'.html','.css','.js','.svg'} and 'gzip' in self.headers.get('Accept-Encoding','')
        client_id = configured_client_id() if relative in {'login.html', 'signup.html', 'google-link.html'} else None
        key = (relative,stat.st_mtime_ns,stat.st_size,compressed,client_id,CONST.SIGNUP_CODE_REQUIRED)
        cached = STATIC_CACHE.get(key)
        if cached is None:
            raw = path.read_bytes()
            if relative == 'signup.html' and not CONST.SIGNUP_CODE_REQUIRED:
                raw = re.sub(rb'[ \t]*<!-- signup-code:start -->.*?<!-- signup-code:end -->\n?', b'', raw, flags=re.S)
            if client_id is not None:
                raw = raw.replace(f'data-client_id="{DEFAULT_CLIENT_ID}"'.encode(),
                                  f'data-client_id="{html.escape(client_id, quote=True)}"'.encode())
            body = gzip.compress(raw,compresslevel=6) if compressed else raw
            etag = '"' + hashlib.sha256(body).hexdigest()[:24] + '"'
            cached = (body,etag)
            # Keep at most the current plain/gzip versions of each public file.
            for old in list(STATIC_CACHE):
                if old[0]==relative and old[3]==compressed:
                    STATIC_CACHE.pop(old,None)
            STATIC_CACHE[key] = cached
        body,etag = cached
        unchanged = self.headers.get('If-None-Match')==etag
        self.send_response(304 if unchanged else 200)
        self.send_header('Cache-Control','private, no-store' if relative in {'index.html', 'categories.html', 'welcome.html'} else 'public, max-age=0, must-revalidate')
        self.send_header('ETag',etag)
        self.send_header('Vary','Accept-Encoding')
        if not unchanged:
            self.send_header('Content-Type',self.guess_type(str(path)))
            self.send_header('Content-Length',str(len(body)))
            if compressed:
                self.send_header('Content-Encoding','gzip')
        self.end_headers()
        if not unchanged and self.command!='HEAD':
            self.wfile.write(body)

    def do_HEAD(self):
        """Reuse GET routing and headers while suppressing response bodies."""
        self.do_GET()

    def do_POST(self):
        """Validate request origin, JSON size, session, and CSRF token before routing account mutations."""
        origin = self.headers.get('Origin')
        # Pin the public origin behind HTTPS proxies; retain local behavior without an override.
        allowed_origin = configured_public_origins() or {f'http://{self.headers.get("Host")}'}
        if origin and origin not in allowed_origin:
            return self.reply(403, {'error': 'Invalid request origin.'})
        if self.headers.get('Content-Type', '').split(';')[0] != 'application/json':
            return self.reply(415, {'error': 'JSON required.'})
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 8192:
                raise ValueError('Invalid request size.')
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError('Invalid request.')
            path = urllib.parse.urlsplit(self.path).path
            # Authentication creates a session; all later mutations require that session and its CSRF token.
            if path in ('/api/auth/google', '/api/auth/google/signup'):
                return self.authenticate_google(data, signup=path.endswith('/signup'))
            if path in ('/api/signup', '/api/login'):
                return self.authenticate(path, data)
            session = self.session()
            if not session:
                return self.reply(401, {'error': 'Log in to save your predictions.'})
            if not secrets.compare_digest(self.headers.get('X-CSRF-Token', ''), session['csrf']):
                return self.reply(403, {'error': 'Refresh the page and try again.', 'code': 'csrf_mismatch'})
            if path == '/api/auth/google/link':
                return self.authenticate_google(data, link_session=session)
            if path == '/api/logout':
                with connect() as conn:
                    conn.execute('DELETE FROM sessions WHERE token_hash=?', (session['token_hash'],))
                return self.reply(200, {'ok': True}, session_cookie('', 0))
            if path == '/api/change-password':
                return self.change_password(session, data)
            if path == '/api/settle':
                settle_due(session['user_id'])
                return self.reply(200, self.account(session))
            if path == '/api/predictions':
                return self.predict(session, data)
            return self.reply(404, {'error': 'Unknown endpoint.'})
        except AuthenticationError as exc:
            return self.reply(exc.status, {'error': str(exc)})
        except (ValueError, TypeError, KeyError, OverflowError) as exc:
            return self.reply(400, {'error': str(exc) or 'Invalid request.'})
        except sqlite3.IntegrityError:
            return self.reply(409, {'error': 'Account or request already exists.'})
        except Exception:
            LOG.error('User action failed path=%s', urllib.parse.urlsplit(self.path).path)
            LOG.debug('User action failure details', exc_info=True)
            return self.reply(503, {'error': 'Service unavailable. Please try again.'})

    def auth_rate_limited(self):
        """Limit password verification attempts per client address."""
        with AUTH_LOCK:
            now = time.time()
            for address in list(AUTH_ATTEMPTS):
                AUTH_ATTEMPTS[address] = [t for t in AUTH_ATTEMPTS[address] if t > now - 60]
                if not AUTH_ATTEMPTS[address]:
                    del AUTH_ATTEMPTS[address]
            attempts = AUTH_ATTEMPTS.setdefault(self.client_ip(), [])
            if len(attempts) >= 20:
                return True
            attempts.append(now)
        return False

    def change_password(self, session, data):
        """Verify the current password and revoke other sessions atomically."""
        if self.auth_rate_limited():
            return self.reply(429, {'error': 'Too many attempts. Try again in a minute.'})
        current = data.get('currentPassword')
        password = data.get('newPassword')
        confirmation = data.get('confirmPassword')
        if not isinstance(current, str) or not 8 <= len(current) <= 128:
            raise ValueError('Enter your current password.')
        if not isinstance(password, str) or not 8 <= len(password) <= 16:
            raise ValueError('Use a password of 8–16 characters.')
        if not isinstance(confirmation, str) or not secrets.compare_digest(password.encode(), confirmation.encode()):
            raise ValueError('Passwords do not match.')
        with connect() as conn:
            user = conn.execute('SELECT password_hash,salt FROM users WHERE id=?', (session['user_id'],)).fetchone()
        if user is None:
            return self.reply(401, {'error': 'Log in to change your password.'})
        digest = hashlib.scrypt(current.encode(), salt=bytes.fromhex(user['salt']), n=16384, r=8, p=1).hex()
        if not secrets.compare_digest(digest, user['password_hash']):
            return self.reply(403, {'error': 'Current password is incorrect.'})
        salt = secrets.token_hex(16)
        digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()
        # Hash outside the writer lock; reject stale credentials or a revoked session
        # if another password change/logout completed while hashing.
        with connect() as conn:
            conn.execute('BEGIN IMMEDIATE')
            changed = conn.execute(
                'UPDATE users SET password_hash=?,salt=? WHERE id=? AND password_hash=? AND salt=? '
                'AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND user_id=users.id AND expires_at>?)',
                (digest, salt, session['user_id'], user['password_hash'], user['salt'], session['token_hash'], int(time.time())),
            ).rowcount
            if changed:
                conn.execute('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', (session['user_id'], session['token_hash']))
        if not changed:
            return self.reply(409, {'error': 'Your credentials or session changed. Sign in again before retrying.'})
        return self.reply(200, {'ok': True})

    def authenticate(self, path, data):
        """Validate credentials, throttle attempts, create or verify the account, and issue a session cookie."""
        if self.auth_rate_limited():
            return self.reply(429, {'error': 'Too many attempts. Try again in a minute.'})
        if path == '/api/signup':
            self.validate_signup_request(data)
            validate_signup_code(data.get('signupCode'))
        email, password = data.get('email', ''), data.get('password', '')
        if not isinstance(email, str) or not isinstance(password, str):
            raise ValueError('Enter a valid email and password.')
        email = email.strip().lower()
        if not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', email) or len(email) > 254:
            raise ValueError('Enter a valid email address.')
        if path == '/api/signup':
            if not 8 <= len(password) <= 16:
                raise ValueError('Use a password of 8–16 characters.')
            confirmation = data.get('confirmPassword')
            if not isinstance(confirmation, str) or not secrets.compare_digest(password.encode('utf-8'), confirmation.encode('utf-8')):
                raise ValueError('Passwords do not match.')
        elif not 8 <= len(password) <= 128:
            raise ValueError('Enter your password.')
        with connect() as conn:
            if path == '/api/signup':
                name = data.get('name', '')
                if not isinstance(name, str) or not 1 <= len(name.strip()) <= 60:
                    raise ValueError('Enter your name (up to 60 characters).')
                salt = secrets.token_hex(16)
                digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()
                conn.execute('BEGIN IMMEDIATE')
                user_id = conn.execute('INSERT INTO users(name,email,password_hash,salt,created_at,balance_cents) VALUES(?,?,?,?,?,?)', (name.strip(), email, digest, salt, int(time.time()), 1000000)).lastrowid
            else:
                user = conn.execute('SELECT * FROM users WHERE email=?', (email,)).fetchone()
                salt = user['salt'] if user else '0' * 32
                digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()
                if not user or not secrets.compare_digest(digest, user['password_hash']):
                    return self.reply(401, {'error': 'Email or password is incorrect.'})
                user_id = user['id']
            token = self.create_session(conn, user_id)
        LOG.info('Authentication action=%s user=%s', path.rsplit('/', 1)[-1], user_id)
        return self.reply(200, {'ok': True}, session_cookie(token, CONST.SESSION_TTL_SECONDS))

    def validate_signup_request(self, data):
        """Reject the hidden bot-trap field without limiting registrations."""
        if data.get('website'):
            raise AuthenticationError('Unable to register. Please try again.', status=400)

    def create_session(self, conn, user_id):
        """Rotate a caller's session and reuse the normal SQLite session store."""
        previous = request_cookie(self.headers.get('Cookie', ''), 'p60_session')
        if previous:
            conn.execute('DELETE FROM sessions WHERE token_hash=?',
                         (hashlib.sha256(previous.encode()).hexdigest(),))
        now = int(time.time())
        token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        conn.execute('DELETE FROM sessions WHERE expires_at<=?', (now,))
        conn.execute('INSERT INTO sessions(token_hash,user_id,csrf,expires_at,last_seen_at) VALUES(?,?,?,?,?)',
                     (hashlib.sha256(token.encode()).hexdigest(), user_id, csrf, now + CONST.SESSION_TTL_SECONDS, now))
        return token

    def link_google_identity(self, conn, identity, session, linked):
        """Associate an identity only with a valid session and matching account email."""
        if not conn.execute('SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>?',
                            (session['token_hash'], int(time.time()))).fetchone():
            raise AuthenticationError('Sign in again before linking Google.', status=401)
        user = conn.execute('SELECT email FROM users WHERE id=?', (session['user_id'],)).fetchone()
        if not user or user['email'].lower() != identity['email']:
            raise AuthenticationError('Use the Google account matching your Predict60 email.', status=409)
        if linked and linked['user_id'] != session['user_id']:
            raise AuthenticationError('This Google account is already linked.', status=409)
        existing = conn.execute('SELECT google_sub FROM google_identities WHERE user_id=?',
                                (session['user_id'],)).fetchone()
        if existing and existing['google_sub'] != identity['googleSub']:
            raise AuthenticationError('A different Google account is already linked.', status=409)
        conn.execute('INSERT OR IGNORE INTO google_identities VALUES(?,?,?)',
                     (identity['googleSub'], session['user_id'], int(time.time())))
        return session['user_id']

    def authenticate_google(self, data, link_session=None, signup=False):
        """Verify Google credentials, resolve stable subjects, and issue normal sessions."""
        allowed = configured_public_origins() or {f'http://{self.headers.get("Host")}'}
        if (self.headers.get('Origin') not in allowed
                or self.headers.get('X-Requested-With') != 'XMLHttpRequest'):
            return self.reply(403, {'error': 'Invalid request origin.'})
        if link_session is None:
            expected = request_cookie(self.headers.get('Cookie', ''), 'p60_google_csrf')
            supplied = self.headers.get('X-CSRF-Token', '')
            if not expected or not secrets.compare_digest(expected.encode(), supplied.encode()):
                return self.reply(403, {'error': 'Refresh the page and try again.', 'code': 'csrf_mismatch'})
        if self.auth_rate_limited():
            return self.reply(429, {'error': 'Too many attempts. Try again in a minute.'})
        if signup and link_session is None:
            self.validate_signup_request(data)
        try:
            identity = verify_google_login(data.get('credential'))
        except ValueError:
            return self.reply(401, {'error': 'Google credential is invalid or expired.'})
        except GoogleVerificationUnavailable as exc:
            LOG.warning('Google sign-in verification unavailable reason=%s', exc.reason)
            if exc.reason == 'dependencies_missing':
                LOG.warning('Install requirements.txt in the server Python environment and restart the server')
            return self.reply(503, {'error': 'Google sign-in is temporarily unavailable.'})
        except Exception:
            # Never log credentials, decoded claims, or upstream response bodies.
            LOG.warning('Google sign-in verification unavailable')
            return self.reply(503, {'error': 'Google sign-in is temporarily unavailable.'})
        with connect() as conn:
            conn.execute('BEGIN IMMEDIATE')
            linked = conn.execute('SELECT user_id FROM google_identities WHERE google_sub=?',
                                  (identity['googleSub'],)).fetchone()
            if link_session is not None:
                user_id = self.link_google_identity(conn, identity, link_session, linked)
            elif linked:
                user_id = linked['user_id']
            else:
                exists = conn.execute('SELECT id FROM users WHERE email=? COLLATE NOCASE',
                                      (identity['email'],)).fetchone()
                if exists or not signup:
                    code = 'LINK_REQUIRED' if exists else 'SIGNUP_REQUIRED'
                    return self.reply(409, {'code': code, 'error': 'Link your existing account.' if exists
                                           else 'Create an account first.'})
                # Registration and identity association commit together; a code never links an existing user.
                validate_signup_code(data.get('signupCode'))
                name = data.get('name', '')
                if not isinstance(name, str) or not 1 <= len(name.strip()) <= 60:
                    raise ValueError('Enter your name (up to 60 characters).')
                email = identity['email']
                if not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', email) or len(email) > 254:
                    raise ValueError('Enter a valid email address.')
                # Google-only users have no password credential. Empty hashes never match scrypt.
                user_id = conn.execute(
                    'INSERT INTO users(name,email,password_hash,salt,created_at,balance_cents) VALUES(?,?,?,?,?,?)',
                    (name.strip(), email, '', secrets.token_hex(16), int(time.time()), 1000000)).lastrowid
                conn.execute('INSERT INTO google_identities VALUES(?,?,?)',
                             (identity['googleSub'], user_id, int(time.time())))
            token = self.create_session(conn, user_id)
        return self.reply(200, {'ok': True, 'redirect': '/categories.html'}, session_cookie(token, CONST.SESSION_TTL_SECONDS))

    def predict(self, session, data):
        """Validate order timing and budget, freeze the provider quote, and atomically debit and save an idempotent order."""
        mode = data.get('mode', 'contest')
        if mode != 'contest':
            raise ValueError('Practice mode is no longer available. Use contests.')
        coin, market_id, side = data.get('coin'), data.get('marketId'), data.get('side')
        budget, request_id = data.get('budget'), data.get('requestId')
        if not isinstance(coin, str) or not isinstance(market_id,str) or not isinstance(side,str):
            raise ValueError('Invalid market or prediction.')
        with connect() as conn:
            available_coin = conn.execute('SELECT category FROM coins WHERE symbol=? AND enabled=1', (coin,)).fetchone()
        if not available_coin or market_id not in QUOTES or side not in ('up', 'down'):
            raise ValueError('Invalid market or prediction.')
        if available_coin['category'] in COMING_SOON_CATEGORIES:
            raise ValueError(f"{available_coin['category'].title()} predictions are coming soon.")
        if isinstance(budget, bool) or not isinstance(budget, (int, float)) or not math.isfinite(budget) or budget < 1:
            raise ValueError('Enter a prediction budget of at least 1 credit.')
        if not isinstance(request_id, str) or not re.fullmatch(r'[a-zA-Z0-9-]{16,80}', request_id):
            raise ValueError('Invalid request ID.')
        with connect() as conn:
            existing = conn.execute('SELECT id FROM predictions WHERE user_id=? AND request_id=?', (session['user_id'], request_id)).fetchone()
        if existing:
            return self.reply(200, self.account(session))
        now = int(time.time())
        duration, index = map(int, market_id.split('-'))
        if duration >= 240:
            day = now // 86400 * 86400
            start = day + index * duration * 60
        else:
            start = now // 3600 * 3600 + index * duration * 60
        end = start + duration * 60
        requested_start = data.get('startsAt')
        cutoff = CONST.BETTING_CUTOFF_SECONDS
        if isinstance(requested_start, (int, float)) and time.time() >= requested_start / 1000 + duration * 60 - cutoff:
            raise ValueError('Betting closed. Bets must be placed at least 5 seconds before the interval ends.')
        if not start <= now < end - cutoff or data.get('startsAt') != start * 1000:
            raise ValueError('This market is closed or changed. Review again.')
        source=instrument_source(coin)
        # Opening strike must ignore the volatility history cache so every bet on
        # this interval freezes the same authoritative minute close.
        strike = settlement_close(coin, start, source=source)
        spot = fresh_spot(coin, source=source)
        # Execute at the authoritative live quote, even if the browser's
        # benchmark/history or displayed quote changed during confirmation.
        up = market_up(coin, strike, spot, now, start, end, source=source)
        cents = up if side == 'up' else 100 - up
        if not start <= time.time() < end - cutoff:
            raise ValueError('Betting closed. Bets must be placed at least 5 seconds before the interval ends.')
        cost = int((Decimal(str(budget))*100).to_integral_value(rounding=ROUND_CEILING))
        contracts = cost / cents
        created = False
        with connect() as conn:
            conn.execute('BEGIN IMMEDIATE')
            if conn.execute('SELECT id FROM predictions WHERE user_id=? AND request_id=?', (session['user_id'], request_id)).fetchone():
                pass
            else:
                if time.time() >= end - cutoff:
                    raise ValueError('Betting closed. Bets must be placed at least 5 seconds before the interval ends.')
                prediction_id = secrets.token_hex(16)
                conn.execute('INSERT INTO predictions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', (prediction_id, session['user_id'], request_id, coin, market_id, side, start, end, strike, cents, contracts, cost, now))
                conn.execute('INSERT INTO prediction_sources VALUES(?,?,?)', (prediction_id, source['feed'], source['product']))
                contests.enter(conn, prediction_id, session['user_id'], coin, start, end, cost, placed_at=now)
                created = True
        if created:
            LOG.info('Prediction created user=%s coin=%s market=%s side=%s cost_cents=%s',
                     session['user_id'], coin, market_id, side, cost)
        return self.reply(201, self.account(session))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8000)
    parser.add_argument(
        '--bind',
        default='127.0.0.1',
        help='Address to listen on (default: 127.0.0.1)',
    )
    parser.add_argument('--log-level', choices=('normal', 'debug', 'warning', 'error'),
                        default=os.environ.get('PREDICT60_LOG_LEVEL') or os.environ.get('P60_LOG_LEVEL') or os.environ.get('BTC60_LOG_LEVEL', 'normal'))
    args = parser.parse_args()
    try:
        validate_environment()
    except ValueError as error:
        parser.error(str(error))
    configure(args.log_level)
    DB = DB.expanduser().resolve()
    DB.parent.mkdir(parents=True, exist_ok=True)
    with open(str(DB) + '.lock', 'a') as database_lock:
        os.chmod(database_lock.name, 0o600)
        try:
            fcntl.flock(database_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit('Database is in use by a server or maintenance command. Stop it before starting another server.')
        initialize()
        threading.Thread(target=settlement_worker, daemon=True).start()
        LOG.info('Predict60 listening on http://%s:%s', args.bind, args.port)
        Predict60HTTPServer((args.bind, args.port), Handler).serve_forever()
