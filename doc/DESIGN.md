# Predict60 design

Predict60 is a social home for prediction fans: competitive Interval/Hour plays,
contests and leaderboards, and **Prediction-Den** as the community floor where
players talk calls, long reads and contest heat. Crypto is live first; Oil and
Weather stay on deck. Game credits only — no real-money trading claims.

## Workspace and visual language

One sticky header owns the title bar, duration selector and coin selector,
keeping them locked together during scroll. The top row groups the P60/Predict60 brand,
a single illuminated player/C$ readout, **Interval | Hour**, local/UTC clocks,
and account tools. The readout shares a dark instrument-panel surface across
themes with a static mint accent, player icon, name and tabular coin balance. Player names are rendered as plain text, limited to ten displayed Unicode
code points with the full saved name in a tooltip. The saved name is not changed.
The clock sits beside the player mini HUD on the left, with local time above UTC, both
in the same font. Both use wall time independently of the viewed hour. The clock is digital only, with fixed-width digits and no
clock icon, flip animations or layout shifts. Responsive layouts wrap across
multiple rows. `src/frontend/hud.css` owns the pinned HUD and Interval HUD
layouts; `responsive.css` retains the shared chart/card and selector styles.

The selected coin icon, USD price, and hourly dollar/percentage change sit
inside the Hour chart plot as a compact overlay (no separate “LIVE SPOT”
heading row). Interval keeps the selected play’s live/closing and starting
prices in its combined HUD, avoiding duplicate price panes. Coin and
duration controls are inside the pinned HUD above the graph. Coin buttons show
larger icons without repeated ticker text; accessible names and tooltips identify
each coin, and a missing/failed image reveals the ticker fallback. The redundant time/cutoff legend is
removed while its graph markers remain active. C$ denotes game credits; USD
prices remain instrument prices. Interval is the default and
shows one play: a short 5-, 15-, 30-, or 60-minute window, or an Interval-only
long 4-, 12-, or 24-hour window. Hour shows one 60-minute card, two
30-minute cards, four 15-minute cards, and twelve 5-minute cards. Long plays
never appear on the Hour grid. Selecting 4h/12h/24h forces Interval and locks
the Hour switch until a short duration is chosen again. One-minute
candles are Coinbase history resolution for Hour and long plays, not a
tradable duration; short Interval plots use finer sub-minute history once
selected (see Compact charts).

Interval view places its existing detail card into one HUD above the graph,
sharing a row between identity and Up/Down prediction controls. Identity reads
selected duration clock, coin icon, then UTC range; the clock uses the same duration
colors as the selector. The redundant lower panel and duplicate card identity are removed from the layout;
prices, status, countdown, saved predictions and Result/Details remain in the HUD.
Live/closing price, starting price and actual percentage movement share one
bordered price block. The countdown sits alongside the UTC range and wraps under
it on narrow screens; neither field occupies a separate footer row. Result or
unavailable-data messages remain inside the price block.
The same card data fields, delegated prediction actions and double-click handling
remain active.

The title-bar controls and card-body double-clicks change modes. Double-clicking
an Hour card opens its exact start and duration; double-clicking an Interval card
returns to Hour. A past interval returns to its containing UTC hour. Interactive
buttons/links/form fields do not trigger the shortcut. Entering Hour clears
duration and segment selection highlights. Choosing a duration or segment while in Hour keeps it visible and
prepares the selected interval; selecting Interval then opens it. In Interval,
left/right arrows move by one play and Live resumes following. In Hour,
left/right arrows move by one UTC hour and Live restores the live hour.

Both graph backgrounds stay black in either theme and across live, completed,
and upcoming states. Hour has a white price line and green/red candles.
Interval's line, grid, and endpoint use the duration palette: 60 purple, 30 blue,
15 pink, 5 amber, 4h warm sand, 12h cool steel, and 24h soft gold. Alternating
red/yellow dotted markers show current time; orange dashed markers show
prediction cutoffs 5 seconds before the end. Historical views hide current
time markers. The theme applies to the surrounding controls and cards, not the
black plot background.

A **Last 10** prediction-trend strip under the Interval graph shows the most recent
settled contest results (win/loss tone, coin, compact interval badge, signed
net, and the start-to-close % move in the chip). Hover or focus a chip to open a
details card above it. Beneath the chips, a
**Last 50** row of green and red dots shows the longer win/loss history, oldest
on the left. **Active
predictions** chips show each pending prediction's live % move from its start
price. The Interval HUD gives every open prediction its own green/red
`.play-bet-tag` (`renderYourBets` in `market-detail.js`) with a hover/focus
details card; opposite sides are never merged into a Mixed summary. Settled tags add the `won` or `lost` class and the words Won or Lost, so the outline follows the result rather than the side. `market-model.recentPredictionTrend` builds the rows; empty history keeps
the strip hidden. Duration badges and countdowns share
`formatPlayBadge` / `formatRemaining` / `formatCountdown` so tickets, pending
rows, cards and long-play clocks stay consistent (`15 MIN`, `4h`,
`4h 1m 30s`).

Hour chart and card identities use the same duration clock, coin icon and UTC
range as Interval, without an additional ticker or duration label. Five-minute
cards use smaller versions of those icons and place the range below them.

The Hour graph and all duration rows share their left/right bounds, in
60, 15, 30, and 5-minute order. All twelve five-minute cards fit the same hourly
axis. Narrow screens scroll the chart and every row together, with a shared
minimum width of 1,200 pixels to keep cards readable. Time markers use the same
full-hour scale and span the full graph or row height. Duration labels stay pinned
at the left while the playfield scrolls; Now scrolls the shared timeline to the
current segment. Coin
controls remain pinned above the scrolling playfield.

## Registration policy

Registration policy is centralized in `src/backend/CONST.py`. Organizer codes
are optional (off by default). Both identity methods allow registration without
an account cap or per-network attempt/success budgets. Account and Google
identity insertion share a SQLite writer transaction. A honeypot rejects basic
bots and general authentication throttling remains active. Password registration
does not verify email ownership. Switching the optional code gate changes the
served signup fields, its cache key and the static export.
See [setup and abuse controls](../deploy/SETUP.md#registration-abuse-controls).

## Segment layout and refresh

`segment-card.js` supplies the shared card markup. `responsive.css` owns the
final state and viewport layout. Keep new state/viewport rules with their existing section
instead of appending competing overrides.

Cards include UTC range, coin, status, starting and live/closing prices, actual
movement, available model estimates, saved bet amount/execution percentage, and
the relevant action.
Each card has a compact coin/interval/status header and emphasizes the live or
closing price, with a smaller starting benchmark and actual percentage change.
Green Up and red Down percentage shortcuts sit beside Predict. Wide cards share
one row for prices and controls; narrow cards stack them, retaining touch targets
of at least 44 pixels. The countdown is a short footer. Live/upcoming cards omit
the repeated date; historical cards retain it. Direction selection and the normal
freshness/cutoff gates remain in force. Actual movement
is `(current - starting price) / starting price`; it is separate from Up/Down
probabilities. Completed results have an outcome-colored heading arrow only
when both exact settlement benchmarks are available. Missing values remain
placeholders. Live cards use a duration tint, completed cards use a light gray
surface, and upcoming cards use light yellow.

Hour saved-order tags show only the direction arrow, credit amount and executed
percentage (for example, `↑ 100 @ 74%`). They share compact sizing across all
durations, wrap as separate tags and truncate within a card when necessary.
Native hover tooltips and accessible labels retain the full amount, percentage,
coin, UTC interval, settlement state and settled return. Tags are keyboard
focusable; green/red denotes the saved Up/Down direction independently of outcome.

`renderMarkets` rebuilds structural state on market/view changes and preserves
horizontal scroll. `renderChances` reuses indexed nodes and avoids rewriting
unchanged values. Disconnected or paused live quotes clear live comparisons;
completed comparisons retain their exact historical close. Explicit Hour card
selection is kept in the grid's dataset and survives a structural refresh, but
is cleared on entering Hour or changing the displayed instrument/hour.

`market-detail.js` caches stable workspace elements separately from replaceable
card fields. DOM properties and serialized SVG/image attributes are written only
when their values change. Saved orders are indexed by coin, market and exact
start/end boundaries; replacing the account snapshot or emitting `account-update`
invalidates that index. Readiness is still evaluated on every update, including
wall-clock cutoff and quote-expiry checks. The main action uses its own
`data-detail-action` marker so an Up/Down shortcut cannot capture its disabled
state by appearing earlier in the card.

`coins.js` reuses an `Intl.NumberFormat` per supported price precision (0–12)
within each catalog. Price strings and missing-value placeholders stay unchanged.
The bootstrap header indexes unsettled predictions when the account snapshot or
user changes, or an `account-update` event arrives. Direction markers refresh at
the next start/end boundary and after backwards clock changes. Stable ticks skip
history scans and unchanged duration attributes; coin, hour and demo navigation
still select the corresponding cached markers immediately.

## Compact charts

`market-model.js` projects valid minute OHLC bars at each minute's midpoint and
closes at minute ends. It merges those closes with observed one-second live
prices (`secondPoints`) so the tip of an open Interval updates about once per
second. The live endpoint uses display time so quote arrival timing does not
pull the line backwards. Candle range checks precede OHLC validation, duplicate
seconds are collected in a single pass, and min/max reduction avoids temporary
range arrays. Unsorted/duplicate inputs still resolve by timestamp, with exact
boundary closes remaining authoritative. Samples up to one minute apart stay
connected, including when coin switches, page returns, or delayed browser
timers skip second recordings. Minute backfills reconnect longer absences;
gaps longer than a minute without history remain visible. No second
observations are invented, and synthetic and incomplete data do not replace
settlement candles.

Short Interval selections (5 / 15 / 30 / 60 minutes) must not leave the trail
behind the live tip on one-minute steps. Once that play is selected, history
loads at sub-minute granularity: **5-second** buckets for 5- and 15-minute
plays, **10-second** buckets for 30- and 60-minute plays. Coinbase Exchange
public candles stop at 60-second granularity, so the fine trail is aggregated
from public trades (last trade price in each bucket), not from inventing
candles. Hour view and Interval-only long plays (4h / 12h / 24h) keep minute
candles; the 1-second live tip still overlays when the feed is live. Settlement
benchmarks remain exact preceding-minute closes regardless of plot resolution.

Both views inherit `--price-chart-height` from the workspace: 180 pixels on
desktop and 150 pixels at widths of 700 pixels or less. The Hour cursor uses
that same height so it spans the entire plot. Time labels sit directly below
the chart and its compact minute summary. Probability estimates remain in the
segment controls.

`minute-trend.js` renders a 16-pixel summary row beneath each graph. Its arrows
align with candle midpoints and use the same OHLC validity rules as `minutePlot`.
Completed minutes are green Up when close is at least open, otherwise red Down.
Current minutes use an amber dash; missing/upcoming minutes remain neutral.
The renderer caches candle identity, interval bounds, minute, and historical
state so price ticks reuse the row. Common arrow styles live in `styles.css`;
`responsive.css` aligns the row with the corresponding chart gutters.

The title-bar hourly movement uses the exact close before the UTC hour starts.
Live views compare a valid quote with that benchmark; historical views compare
the selected hour's close. The percentage is `100 * dollar change / opening
benchmark`, displayed with two to four decimals. Quotes refresh the model
immediately; displayed prices coalesce to one-second updates. Missing quotes or
opening benchmarks leave the change unavailable.

## Market state and navigation

Selecting a segment highlights it and updates the ticket without changing views.
Predict opens the single-step Predict pane for an available live interval; Result and
Details inspect completed or upcoming intervals. Open long plays use
`dataStatus` readiness (with `allowLocked` where the detail ticket must stay
orderable even though those windows sit off the Hour grid); they are not blocked
merely because Hour has no matching card. The five-minute row's Now
control scrolls to the current card and Select chooses its duration. Neither
control changes the chart view. Historical navigation preserves the selected
instrument and does not switch modes. Dates distinguish midnight boundaries.
Missing candles leave affected benchmarks or results unavailable.

`PLAY_DURATIONS` is `[60, 15, 30, 5, 240, 720, 1440]`;
`LONG_MARKET_DURATIONS` is `[240, 720, 1440]`. Server quotes, contest entries and
order validation accept the same set. A full UTC day can hold six 4h, two 12h and
one 24h Interval play alongside the usual hourly short-play grid.

Crypto is the only active category. Oil and Weather render as non-navigable
**Coming soon** cards. Direct Oil/Weather terminal requests are redirected, and
server-side validation rejects their orders. Oil feed adapters remain available
for diagnostics until a verified feed can support prediction settlement.

The database catalog supplies selectable coins, Coinbase products, precision,
icons, and synthetic base prices. The default seed enables fifteen Coinbase-
supported instruments: BTC, ETH, SOL, XRP, BNB, DOGE, ADA, LTC, LINK, AVAX, SUI,
UNI, PEPE, TRUMP and WLFI. Up to fifteen instruments per category may be
enabled (`MAX_ENABLED_INSTRUMENTS`). Catalog migrations raise capacity and
enable the later additions once, preserve saved source mappings and respect
existing custom selections. Predictions retain their original coin independently
of current selection; account balance is shared across coins.

## Data and readiness

`btc-chart.js` uses Coinbase Exchange public ticker WebSocket updates and REST minute candles. The status strip distinguishes spot freshness, history availability, and order readiness. The browser blocks orders for historical/synthetic views, paused charts, disconnected feeds, source timestamps older than 15 seconds or more than 5 seconds in the future, history errors, missing opening benchmarks, missing quote configuration, and closed intervals.

Demo preview explicitly uses animated synthetic data and cannot save predictions. Pause freezes chart rendering and blocks orders; UTC interval availability continues advancing. Reconnect reloads live data. The backend independently checks the interval, retrieves the benchmark, fetches a fresh Coinbase ticker, and recomputes pricing before accepting an order.

Benchmark reads first search same-product history snapshots for the exact
preceding minute. Cold reads use three attempts at most, with 3-second socket
timeouts and 0.5/1-second delays, widening the start by 0/120/300 seconds while
keeping the same end/target minute. This is bounded recovery, not a hard overall
HTTP deadline. Empty/malformed/truncated responses and transient network errors
retry; HTTP 429 and 5xx retry, while other 4xx errors fail immediately. Only
numeric, finite, positive exact-minute closes are accepted. No nearby minute,
ticker or browser-provided benchmark is substituted. Failed reads are not cached,
and prediction POSTs are not automatically replayed by this recovery path.

## Prediction pane context

The ticket shows a compact UTC-hour bar highlighting the selected interval, time remaining, a spot/source timestamp, distance from the opening benchmark, and explicit Up/Down closing-price thresholds. Selected-side rules receive emphasis. Historical/completed intervals use their closing benchmark; upcoming intervals wait for an opening benchmark. Live comparisons require a connected fresh feed; synthetic context is labeled. This context lives in the ticket and does not add overlays to the hourly graph.

## Estimates and demo pricing

Open-market probabilities use zero expected log return and a normal terminal log-return distribution. Minute variance blends equal weights of EWMA estimates with 10- and 60-minute half-lives, using completed consecutive returns from a trailing 24-hour history. Missing history blocks quotes; a numerical variance floor of 1e-12 prevents division by zero. These initial parameters are candidates for historical validation, not fitted constants.

```text
variance = 0.5 × fastEWMA + 0.5 × slowEWMA
z = log(spot / benchmark) / sqrt(variance × minutes to settlement)
rawUp = NormalCDF(z)
calibratedUp = sigmoid(slope × logit(rawUp) + intercept)  # when available
Up = clamp(round(100 × probability), 1, 99)
Down = 100 − Up
```

The first second responds to live price movement. The 5-second betting cutoff does not change time to settlement. Ties resolve Up. Upcoming cards hide probabilities; completed cards show confirmed 100/0 outcomes. Quotes remain simulated prices, not exchange order-book prices.

The server caches 24 hours of Coinbase candles per product per minute. Cold loads fetch six batches with three concurrent requests and eight-second request timeouts; subsequent minutes fetch only the missing delta from a recent snapshot. Each batch stays below Coinbase's 300-candle request limit. The browser uses this history alongside its chart history. Python and JavaScript implement equivalent algorithms, with parity tests. Execution recalculates using authoritative live prices, so a displayed quote can move before confirmation.

Run `python3 scripts/calibrate-odds.py BTC candles.json` using chronological Coinbase-format minute candles (`[timestamp, low, high, open, close, volume]`, timestamp in seconds). The fitter samples each 15/30/60-minute window at its midpoint, derives labels from the actual settlement rule, and uses the first 70% of time for calibration fitting and the remainder for validation. Whole-hour splits prevent outcomes crossing the split. It requires at least 500 fitting and 200 validation windows and exports only when both held-out Brier score and log loss improve. The artifact records metrics and time bounds in `data/odds-calibration.json`; `/api/coins` distributes coefficients to the browser. Reload the terminal after calibration changes. Midpoint validation does not establish accuracy at every time remaining; validate more granular observations before extending claims.

Without a validated artifact for a coin, the normal-CDF model remains explicitly uncalibrated. Historical outcomes have not been supplied with this repository. Do not fabricate calibration coefficients or claim measured accuracy improvements. Keep a subsequent untouched period for independent evaluation after model selection.

## Predict pane and execution

Users select a side and a budget of at least 1 credit within their available
balance. Signup day starts with 10,000 credits; at 00:00 GMT the daily 10,000
requires activity in the prior 24 hours. Each GMT hour awards another 10,000
while the player is logged on and active. There is no fixed per-order cap.
Fractional shares use the full budget; fees are zero. Stakes with sub-cent
precision round up to the next credit cent. Winning payouts use integer
arithmetic: `(cost_cents * 100 + price_cents - 1) // price_cents`. A winning
contract returns 1 credit and a losing contract returns zero. Potential profit
is winning return minus cost; USD market prices are distinct from game credits.

There is no separate review step. The Predict pane stays live as spot, benchmark, and model prices change, showing contract price, count, cost, potential return, profit, and interval countdown. Its header carries the coin and interval icons, **Shares available** shows the spendable balance, and presets offer 1 / 10 / 100 / 1000 (only those within the balance) plus MAX. With a side chosen and no valid amount, `#prediction-form.needs-amount` pulses the credits field only. The green `PREDICT UP · N%` / red `PREDICT DOWN · N%` button (N is the live estimate for that side) authorizes execution at the server's current model price within the selected budget; a submit guard blocks double clicks, the 5-second cutoff is re-checked client-side, and server errors render in `#prediction-error`. The server does not enforce the browser quote or benchmark, and there is no 2¢ tolerance. Final quantity and return can differ from the displayed quote. Expired intervals, unavailable authoritative data, and insufficient balance prevent saving.

The server validates coin availability, side, request ID, budget, and current UTC start. It computes the authoritative opening benchmark, spot, model price, fractional share count, and cost. A transaction atomically debits funds and inserts the prediction. Per-account unique request IDs make retries idempotent. Saved terms remain fixed after execution.

## Settlement and portfolio

The opening proxy is the close of the minute candle immediately before the interval start; the closing proxy is the close immediately before its end. This is not a 60-second average. Closing price greater than or equal to opening resolves Up; a lower close resolves Down. There is no tie band. All durations use this demo rule; no official Kalshi or CF Benchmarks settlement is claimed.

A worker checks due predictions every 30 seconds. Visible signed-in pages request settlement every 15 seconds and on focus/visibility changes; these requests process only that account. Missing history leaves orders awaiting settlement for retry, including after restart. Settlement insertion and winning credits are atomic and idempotent.

The terminal lists unsettled predictions with countdowns and marks account wagers on market cards. Portfolio history includes pending, awaiting settlement, wins, and losses. Realized profit/loss includes settled returns minus their costs; pending costs are shown separately. Win rate counts settled predictions only.

## Splash, auth surfaces and Prediction-Den

The signed-out welcome splash is a single composition: the outlined P60 /
PREDICT 60 lockup as the only logo (the header carries navigation only), one hero line, short support copy, Join/Log in CTAs, and a full-bleed
`prediction-master-splash.webp` arena sky. Fourteen drifting sky-coin marks with
green/red spark dots sit in the open sky; duration chips show short plays plus
Interval-only 4h / 12h / 24h with matching interval sparks. Login and signup use
the shared `island-auth-page` surface and the same master-splash backdrop so
auth does not introduce a second visual language. Legacy backgrounds remain in
`src/frontend/assets/backgrounds/` for reference only.

**Prediction-Den** (`prediction-den.html`) is the social hub for prediction fans:
rooms for general desk chatter, coin calls and long-play reads, with contests and
settled results feeding the conversation. The shipped page is still a signed-in
stub (room list, empty thread, disabled composer) — no messages are sent or
stored yet. Guests who open the Den URL are redirected to welcome like other
protected pages. Nav links appear on the terminal menu, contests and
portfolio so the community floor is discoverable before live chat ships.
The signed-out splash header keeps theme, log in and join only.
Product direction: fans gather here around plays, not a generic chat product
bolted on beside the terminal.

## Architecture and storage

| Component | Responsibility |
| --- | --- |
| `bootstrap.js`, `coins.js` | Catalog loading, coin controls, startup errors |
| `market-model.js` | Pure quote, estimate, volatility, readiness, duration helpers, prediction-trend rows, and minute-plot logic |
| `market-detail.js` | Explicit view controls, Interval-only long plays, interval selection, start/now time row, per-prediction HUD tags, minute history and short-play fine trails |
| `minute-trend.js` | Shared candle-aligned summary arrows with cached DOM updates |
| `segment-card.js` | Shared interval cards and observed price-movement labels |
| `app.js` | Market selection, Predict pane and direct order placement, Last-6 trend, active-prediction chips, wager displays |
| `btc-chart.js` | Feed, candle history, Coinbase trade-tick trail loader, chart, UTC market lifecycle |
| `account.js`, `auth.js`, `password.js` | Session/account API, authentication UI, and password changes |
| `portfolio.js`, `portfolio-model.js` | Account history, filters, summary calculations |
| `splash.js` / `splash.css` | Hourly grant and settlement splash overlays |
| `metal.css`, welcome/auth HTML | Competitive splash stage, sky coins, island auth backdrop |
| `prediction-den.html` / `prediction-den.css` | Social floor stub for prediction fans (no messaging yet) |
| `theme.js`, shared CSS | Persisted theme and responsive presentation |
| `src/backend/server.py` | Static serving, catalog/account API, orders, settlements, protected Den |
| `scripts/database.py` | Explicit initialization, status, backup, reset |

SQLite stores users, hashed sessions, predictions, settlements, coins, and migration versions. `users.historical_points_cents` is the lifetime sum of prediction stakes. Contests & winners lists the top 10 as All Time Points. Migration 10 backfills it from saved orders, and each new prediction adds its stake. Each player receives 10,000 contest credits per GMT day, plus 10,000 more the first time they play in a GMT hour. Unused credits reset at 00:00 GMT. Hourly and daily contests finalize after all entries settle. Passwords use salted scrypt; sessions use HttpOnly/SameSite cookies and CSRF tokens. Account data persists across browser sessions and server restarts. Local storage holds presentation preferences rather than balances or saved orders.

Browser POST origins must exactly match `P60_HOST` or an alias in
`P60_ADDITIONAL_ORIGINS`, including scheme and port. Localhost access to the
public Docker stack requires an explicit `http://localhost:8085` alias; the
signup page path is not part of that origin. Compose environment changes require
recreating the app container. Google authentication additionally checks the
requested-with header, CSRF token, and signed Google credential. Google's
Authorized JavaScript origins are configured separately from the app allowlist.
See [deployment login configuration](../deploy/DOCKER.md).

Authenticated `POST /api/change-password` requires the session CSRF token and
`currentPassword`, `newPassword`, and `confirmPassword` fields. It verifies the
current password (8–128 characters), validates the new password (8–16 characters)
and confirmation, then atomically replaces the salted scrypt hash and revokes
all other sessions. Login, signup, and password changes share a per-client-IP
limit of 20 attempts per minute. Password recovery remains unavailable.

Account requests carry a local generation counter so responses started before
a completed logout cannot restore signed-in state. Logout treats an already
expired session as success, clears account and contest-wallet state, and returns
to the welcome page. Settlement requests pause while logout is in progress.

UI/chart updates run once per second; incoming prices update the model immediately. The controller caches controls, delegates market selection, and avoids rebuilding unchanged rows and totals. Volatility is cached until candles change or a minute closes. Hidden tabs skip rendering and account polling. Static text assets support gzip and ETag revalidation; account/API responses are uncached.

Settlement fetches provider benchmarks outside SQLite writer transactions and
deduplicates each coin/boundary/source per pass. Finalization uses an indexed
read-only preflight: only an ended hourly or daily contest with no unsettled entries
needs a writer transaction. The transaction still rechecks the contest before
persisting ranks and prizes. Empty closed contests finalize normally; active,
already-finalized and still-pending periods do not acquire the idle writer lock.
Retain the single application process and nonblocking settlement lock; increasing
replicas is not a substitute for reducing repeated work.

The local server is a demo development service. Production hosting needs HTTPS, a production server, Secure cookies, and account recovery/email verification. See [README.md](../README.md) for development and [the maintenance guide](DATABASE_MAINTENANCE.md) for database operations.

Historical downloads use `scripts/download-odds-history.py` with progress and atomic per-batch checkpoints. The fitter uses damped Newton optimization (at most 80 iterations), reports each preparation stage, and preserves existing coefficients on unsuccessful validation. Network failures stop with a resumable checkpoint instead of silently waiting indefinitely.
