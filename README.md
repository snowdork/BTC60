# Predict60 — Social prediction arena

Predict60 is a buildless web app for prediction fans: hourly direction plays with game credits, contests, and Prediction-Den as the community floor. See a complete UTC hour at once — one 60-minute market, two 30-minute markets, four 15-minute markets, twelve 5-minute markets — plus Interval-only 4h/12h/24h plays, a live chart and prediction popups.

![Predict60 Interval playfield with starting and live prices, percentage movement, and prediction controls](src/frontend/assets/previews/interval-playfield.png)

![Predict60 Hour playfield with a price chart and aligned prediction intervals](src/frontend/assets/previews/prediction-playfield.png)

*Illustrative demo preview. Prices, percentages, and account figures shown are sample values.*

## Overview

- **Complete-hour workspace:** inspect open, upcoming, and completed intervals without hiding duration tiers; navigate previous hours and return to the current hour.
- **Interval and Hour views:** Interval opens by default with one 5-, 15-, 30-, or 60-minute play. Hour shows all duration tiers. Use the title-bar view controls or double-click a card to switch views; single-click segment and duration selections stay in the current view.
- **Readable interval cards:** UTC time, starting/live or closing prices, actual movement, model estimates, and saved execution terms stay together. Missing values use placeholders; confirmed results have a green/red outcome arrow.
- **Top HUD:** pinned player name (ten displayed characters), C$ game-coin balance, local/UTC clocks, Interval/Hour controls, theme switch and account menu. Compact screens wrap the controls across rows. Interval timers and coin tiles (icon with ticker) share one compact row on wide screens and stack on narrow ones; the selected timer has a bold glowing ring.
- **Live market context:** Hour overlays the selected coin, USD price and hourly movement on the chart. Interval shows the selected duration clock, coin icon and UTC range together with its prices and prediction controls. Green/red minute candles and matching trend arrows retain gaps for missing data.
- **Points predictions:** choose Up or Down, set a budget (1 / 10 / 100 / 1000 / MAX presets; the credits field flashes until you enter one), and see fractional shares, cost, possible return, and potential profit. Segment percentages estimate outcomes; the Predict pane shows the contract quote and execution terms.
- **One-step Predict Now:** the green `PREDICT UP · 62%` or red `PREDICT DOWN · 38%` button places the order directly; the server executes at its current model price within your budget, so final quantity and return can differ slightly from the quote. Each open prediction gets its own green/red tag with hover details.
- **Persistent accounts:** signup/login, password changes, 1,000 hourly contest credits, saved predictions, and automatic settlement backed by SQLite.
- **Portfolio tracking:** pending orders, wins, losses, returns, and realized profit/loss, with committed funds shown separately.
- **Display controls:** light/dark themes, black chart backgrounds, aligned time markers, and 60, 15, 30, and 5-minute rows on the same hourly scale. Narrow screens scroll the chart and all rows together.
- **Prediction-Den:** social floor for prediction fans (stub today — rooms and composer reserved for live chat).

### Chart views

The title bar shows **Interval | Hour**. Entering Hour clears interval highlights;
a single click highlights a segment without switching views. Double-click an
Hour card to open its exact interval, or an Interval card to return to Hour.
Hour uses a white price line with green/red candles. Interval's line, grid, and
endpoint use the duration color. Both use compact black graphs with alternating
red/yellow dotted time markers: 180 pixels high on desktop and 150 pixels on
phones. A compact row of green up/red down summary arrows sits below the minute
candles. See the
[user guide](doc/USER_GUIDE.md#read-the-terminal) for navigation and display details.

### Default prediction coins

<p>
  <img src="src/frontend/assets/coins/btc.svg" width="32" height="32" alt="Bitcoin (BTC)">
  <img src="src/frontend/assets/coins/eth.svg" width="32" height="32" alt="Ethereum (ETH)">
  <img src="src/frontend/assets/coins/sol.svg" width="32" height="32" alt="Solana (SOL)">
  <img src="src/frontend/assets/coins/xrp.svg" width="32" height="32" alt="XRP">
  <img src="src/frontend/assets/coins/doge.svg" width="32" height="32" alt="Dogecoin (DOGE)">
  <img src="src/frontend/assets/coins/ada.svg" width="32" height="32" alt="Cardano (ADA)">
  <img src="src/frontend/assets/coins/ltc.svg" width="32" height="32" alt="Litecoin (LTC)">
  <img src="src/frontend/assets/coins/link.svg" width="32" height="32" alt="Chainlink (LINK)">
  <img src="src/frontend/assets/coins/avax.svg" width="32" height="32" alt="Avalanche (AVAX)">
  <img src="src/frontend/assets/coins/sui.svg" width="32" height="32" alt="Sui (SUI)">
  <img src="src/frontend/assets/coins/bnb.svg" width="32" height="32" alt="BNB">
  <img src="src/frontend/assets/coins/uni.svg" width="32" height="32" alt="Uniswap (UNI)">
  <img src="src/frontend/assets/coins/pepe.svg" width="32" height="32" alt="Pepe (PEPE)">
  <img src="src/frontend/assets/coins/trump.svg" width="32" height="32" alt="OFFICIAL TRUMP">
  <img src="src/frontend/assets/coins/wlfi.svg" width="32" height="32" alt="World Liberty Financial (WLFI)">
</p>

BTC · ETH · SOL · XRP · BNB · DOGE · ADA · LTC · LINK · AVAX · SUI · UNI · PEPE · TRUMP · WLFI. This is a curated Coinbase-supported selection with high-volume and meme/political names included; not a continuously re-ranked global ranking. The database catalog controls availability; all coins share the same account balance.

### Prediction rules

Prediction budgets have no fixed per-order cap beyond your available balance.
Credits are game points; market prices remain USD. Signup day starts with
**10,000 credits**. At **00:00 GMT** the daily **10,000-credit** grant requires
activity in the prior 24 hours—skip a day and the next day’s daily bonus is
withheld (hourly grants still work). Each GMT hour awards another
**10,000 credits** while you are logged on and active (a prediction also earns
that hour). Settled winnings can be reused the same day. Unused credits do not
carry past **00:00 GMT**. Public boards show the top 10. Hourly and daily
winners are declared after all entries for that period settle; missing
benchmarks delay results, not the next day’s reset.
Open **Contests & winners** to play or inspect results. Sponsor and prize setup is
documented in [contest operations](doc/CONTEST_OPERATIONS.md);
[revenue research](doc/CONTEST_REVENUE_PLAN.md) covers provider options.
Live advertising networks and automatic prize delivery are not connected.

Up wins when the closing benchmark is greater than or equal to the opening benchmark; Down wins when it is lower. Each benchmark uses the minute candle close immediately before its interval boundary. A winning contract returns 1 credit; a losing contract returns 0 credits, with zero demo fees. Missing history leaves orders awaiting settlement for retry.

Benchmark reads first reuse the exact product/minute from server history. On a
cache miss, Coinbase reads retry up to three times with wider history windows;
invalid/missing minutes still block an order. A successful 60-minute prediction
does not supply the benchmark for a later 15-minute interval. A history failure
is a provider-data problem, not a reason to log out. See the
[user guide](doc/USER_GUIDE.md#troubleshooting) and
[performance review](doc/VPS_PERFORMANCE.md#november-14-2026-pre-vps-cleanup).

These are uncalibrated model estimates, simulated prices, and Coinbase minute-close proxy results. Predict60 does not trade real money or claim official Kalshi or CF Benchmarks settlement. Synthetic preview and historical views cannot place orders.

Signed-in users can open **Change password** from Markets, the terminal, or the
portfolio. Changing a password keeps the current session and signs out all other
sessions. See the [user guide](doc/USER_GUIDE.md#change-your-password).

## Run locally

See [local operation](deploy/LOCAL.md) for Python/Docker lifecycle commands and
[deployment modes](deploy/README.md#choose-an-operating-mode) for VPS setup.

Requires Python 3.10+ on Linux/macOS. Google sign-in requires the packages in `requirements.txt`; no frontend build is needed.

```bash
python3 src/backend/server.py
```

Open http://127.0.0.1:8000 for the welcome page or http://127.0.0.1:8000/index.html for the terminal. Use `--port` to change the port. Internet access is required for live prices, benchmarks, and settlement. The terminal requires `/api/coins`; file previews and static hosting alone cannot initialize a working terminal or provide accounts.

### Run locally with Docker

Use [guided local and VPS setup](deploy/SETUP.md) to configure testing or
production: `bash scripts/setup-local.sh` or `bash scripts/setup-vps.sh`.
Add `--start` to build and launch the selected deployment.

Without the Compose plugin, use the plain-Docker restart script:

```bash
cp -n deploy/local.env.example .env.local
chmod 600 .env.local
sudo bash scripts/restart-docker.sh --local --recreate
```

Repeat the last command after code or environment edits. `--recreate` builds
first, replaces `p60-local`, preserves `p60-local-data`, and checks readiness at
http://localhost:8085. Omit `--recreate` to restart the existing container with
its current image and configuration. A missing container requires `--recreate`.
Signup requires no organizer code by default; see [registration policy](deploy/SETUP.md).
Local and VPS both default to port **8085**. Before starting, `restart-docker.sh`
stops every Predict60 Docker container (`p60-local` and Compose projects `p60` /
`p60-local`) so only one deployment owns that port; volumes are preserved.
The VPS `.env` configuration does not provide the local signup code.

Requires Docker Engine and the Docker Compose plugin. From the project root:

```bash
cp -n deploy/local.env.example .env.local
chmod 600 .env.local
sudo docker compose -f compose.local.yaml --env-file .env.local up -d --build
```

Open **http://localhost:8085**. Registration has no account cap or per-network
signup limits. Repeat the last command
after code changes to rebuild and recreate the app, then refresh your browser.
Local Docker uses its own persistent `p60-local-data` volume and leaves the
checkout's database unchanged.

If switching from the earlier `docker run --name p60-local` instructions, first
run `sudo docker stop p60-local` and `sudo docker rm p60-local` once. Compose
reuses the same named data volume, preserving those accounts.

```bash
sudo docker compose -f compose.local.yaml --env-file .env.local logs -f app
sudo docker compose -f compose.local.yaml --env-file .env.local down
```

`down` keeps account data; adding `--volumes` deletes it. The separate
`compose.yaml` runs the VPS app behind the shared host Caddy proxy. See
[the shared VPS plan](deploy/VPS.md) for both BTC60 and Phunky addresses.

Behind an HTTPS reverse proxy, set `P60_HOST` to the exact public origin
(scheme and hostname, optional port, no path or trailing slash):

```bash
P60_HOST=https://predict60.com python3 scripts/restart-server.py
```

POST requests with an `Origin` header must match `P60_HOST` or an exact alias
in `P60_ADDITIONAL_ORIGINS`. If neither is configured, the existing
`http://<Host header>` check applies.
Requests without an `Origin` header retain their existing behavior; authenticated
mutations still require a valid session and CSRF token. Restart the server after
changing the environment. An HTTPS origin automatically adds `Secure` to login
and logout cookies and enables HSTS responses. Invalid origins fail startup.

When a reverse proxy overwrites `X-Forwarded-For` with one client address, list
only its direct IP in `P60_TRUSTED_PROXIES` so authentication throttling remains
per-client. Never trust a public interface or arbitrary network range. The Caddy
deployment uses:

```bash
P60_TRUSTED_PROXIES=127.0.0.1,::1
```

`P60_SECURE_COOKIES=true` can force HTTPS-only cookies independently, but cannot
disable them for an HTTPS `P60_HOST`. See [the VPS deployment files](deploy/README.md), including the
[existing-checkout setup script](deploy/README.md#enable-https-for-an-existing-checkout)
for systemd startup and Caddy HTTPS.

### Automatic crash recovery (Linux)

Start or restart the server with a background watchdog:

```bash
python3 scripts/restart-server.py
# Optional custom port:
python3 scripts/restart-server.py --port 8080
```

The watchdog restarts the server three seconds after it exits. Both processes
inherit your environment (including API keys and `PREDICT60_DB`), and append output to
`/tmp/p60/server.log`. Only one watchdog can run for this checkout.

Before starting, the restart script stops the `p60-local` Docker container and
containers in the `p60` and `p60-local` Compose projects. Volumes are preserved.
If Docker is installed but cannot be checked or stopped, the script aborts
before starting the host server; restore Docker access and retry.
The shared host Caddy proxy continues running. Direct Python and systemd starts
require manually stopping Docker first. Before switching back to Docker, stop
the watchdog with `scripts/stop-server.sh`. Switching does not transfer
accounts between the host database and Docker volumes. See
[switching modes](deploy/LOCAL.md#switching-between-python-and-docker) for details.

To stop every Predict60 runtime (Docker, systemd service, and checkout watchdog),
run `scripts/stop.sh`; use `sudo bash scripts/stop.sh` if your installation needs
Docker or service permissions. Containers and volumes are preserved.

To stop intentionally:

```bash
scripts/stop-server.sh
```

Use `scripts/stop-docker.sh` to stop Predict60 Docker containers while preserving
volumes. For a backed-up database reset, stop its server and run
`scripts/reset-database.sh --confirm-reset`. Docker is the default; select
`--service` for systemd or `--local` for the checkout database; see [stop and reset commands](deploy/LOCAL.md#stop-and-reset-commands).

This stops the watchdog and server and writes `data/server.stopped`, preventing
automatic restarts. Run `restart-server.py` again to clear the marker and resume.
These scripts manage this checkout's processes; they do not install boot-time
startup or monitor HTTP health. Running `python3 src/backend/server.py` directly bypasses the
watchdog.

### Logging and rotation

`restart-server.py` initially defaults to `normal` and reuses the log level from
the last successful start when `--log-level` is omitted. Normal logs record user
POST actions, successful authentication and predictions, completed settlements,
server/watchdog lifecycle events, and important failures. Routine GET requests
and polling are omitted. Debug preserves HTTP request logging and adds diagnostic
tracebacks; request bodies, passwords, and session cookies are not logged.

```bash
python3 scripts/restart-server.py --log-level debug
python3 scripts/restart-server.py --log-level normal
```

`warning` and `error` levels are also available. The selected level survives
watchdog restarts. Logs go to `/tmp/p60/server.log`, with automatic rotation at
10 MiB and five numbered backups (`server.log.1` is newest). The watchdog captures
server stdout/stderr, so unexpected crashes are retained. Each write opens the
current log under a shared lock, allowing safe rotation while the server runs.

Apply the same policy manually, or force an immediate rotation:

```bash
python3 scripts/rotate-logs.py
python3 scripts/rotate-logs.py --force
```

No scheduled job is needed: rotation runs as logs are written. On the next
restart, the old `data/server.log` is imported under the same retention policy
and removed. `/tmp` logs may be cleared on reboot; `PREDICT60_LOG_DIR` can override
the directory when persistent storage is desired. Direct `src/backend/server.py` runs log to
the console and support the same `--log-level` option.

## Documentation

- [Project TODO](TODO.md): deferred launch work and prerequisites for re-enabling features.
- [Admin guide](doc/ADMIN_GUIDE.md): server scripts, log levels, rotation, maintenance, and troubleshooting.
- [Contest operations](doc/CONTEST_OPERATIONS.md): UTC scoring, sponsor strip, and prize review.
- [Test guide](doc/TEST_GUIDE.md): regression tests, Docker health, crash recovery, and restore checks.
- [Test engineer checklist](doc/QA_CHECKLIST.md): expected outcomes, acceptance matrix, performance checks, and release evidence.
- [Latest test results](doc/TEST_RESULTS.md): dated suite totals, browser checks, and unverified deployment checks.
- [User guide](doc/USER_GUIDE.md): accounts, predictions, history, portfolio, and troubleshooting.
- [Design](doc/DESIGN.md): interaction, pricing, settlement, architecture, and persistence.
- [Database maintenance](doc/DATABASE_MAINTENANCE.md): initialization, inspection, backups, and explicit reset.
- [VPS performance review](doc/VPS_PERFORMANCE.md): resource limits, query improvements, and local measurements.
- [VPS deployment](deploy/README.md): Caddy, systemd, secrets, backups, and cutover checks.
- [VPS update handoff](doc/DEPLOYMENT_REVIEW.md): current changes, backup/recreation steps, and post-update checks.

## Code documentation (Sphinx)

Python modules and procedures have docstrings; named browser procedures have JSDoc.
The Sphinx reference includes source listings, signatures, and branch/iteration
inventories, plus an architecture guide. Build it without executing app modules:

```bash
python3 -m pip install -r doc/requirements.txt
npm ci --prefix doc
python3 -m sphinx -W --keep-going -b html doc doc/_build/html
```

Open `doc/_build/html/index.html`. See [documentation maintenance](doc/contributing.rst).
Sphinx requires Python 3.11+; runtime requirements for the app are unchanged.
Node.js and the docs-only Acorn dependency parse browser source. Generated pages
and rendered docs are ignored by Git and excluded from the static app build.

## Development and validation

Application sources live under `src/backend`, `src/frontend`, and `src/seeds`. `bootstrap.js` loads the database coin catalog before loading the model, trading controller, and chart. `src/backend/server.py` serves the interface and account API with SQLite persistence. Keep development on the `Phase1` branch.

```bash
.venv/bin/python scripts/run_tests.py
.venv/bin/python -m pytest test/e2e_python
node --check src/frontend/app.js
node --check src/frontend/btc-chart.js
```

Python Playwright is the primary browser test suite. It covers 18 account and
14 terminal scenarios on desktop Chromium and emulated Pixel 7,
for 64 checks. Install its dependencies and browser before the first run:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r test/e2e_python/requirements.txt
.venv/bin/python -m playwright install chromium
.venv/bin/python -m pytest test/e2e_python
```

Each browser test uses a temporary SQLite database and its own loopback server.
Navigation tests use fixed market data. See the
[primary browser test guide](doc/TEST_GUIDE.md#python-playwright-browser-tests)
and [Python suite README](test/e2e_python/README.md) for profile selection,
account/navigation commands, reports and failure artifacts. The Python browser
suite does not require Node.js; JavaScript unit and documentation checks do.

The TypeScript Playwright account suite is retained as a backup for
troubleshooting and comparison. It covers 34 account checks and does not include
terminal navigation. Run it explicitly when needed:

```bash
npm ci
npx playwright install chromium
npm run test:e2e:accounts -- --retries=0 --output=test-results/e2e_typescript
```

See the [TypeScript backup guide](doc/TEST_GUIDE.md#typescript-playwright-backup)
for debugging commands. Routine validation uses the unit-test runner and primary
Python browser suite; the backup is optional.

The Python regression runner executes the JavaScript, application Python, and
scripts Python suites. Every run prints a colored summary and saves the complete colored log
as `/tmp/test_results/test_result_<date_time>.log`. Use `less -R` to retain the
PASS/FAIL colors while reading a saved log.

Tests cover manual Interval/Hour selection, candle-aligned summary arrows, hourly price changes, market calculations, catalog/bootstrap behavior, portfolio summaries, restored and expired sessions, login/signup errors, logout and settlement retries, community polling, weather benchmark boundaries, static build isolation, account/order/settlement handling, and database maintenance. They do not establish live Coinbase availability.

## Data and catalog

New installations use `data/p60.sqlite3`; `PREDICT60_DB` or `P60_DB` selects another path. Existing `data/btc60.sqlite3` databases remain in use when the new default does not exist. Legacy `BTC60_*` environment variables remain fallbacks after `PREDICT60_*` and `P60_*`. Session cookies and browser theme storage now use the `p60_` prefix; users must sign in again and reselect their theme after upgrading. Startup creates missing tables and applies catalog migrations. Players receive 1,000 contest credits per hour, resetting independently at each GMT hour boundary. Browser-only positions are not imported. Database files and backups are excluded from Git.

The database `coins` table is authoritative. The crypto seed has fifteen enabled records: BTC, ETH, SOL, XRP, BNB, DOGE, ADA, LTC, LINK, AVAX, SUI, UNI, PEPE, TRUMP and WLFI. Existing databases can have administrator edits. Triggers allow at most fifteen enabled instruments per category. Disabling a coin blocks new orders while preserving history and settlement. Keep referenced symbols and product mappings stable.

`src/seeds/coins.seed.json` seeds new databases; editing it does not overwrite existing catalog rows. One-time migration 6 expands LINK, AVAX and SUI; migration 7 raises the per-category cap to fifteen and enables BNB, UNI, PEPE, TRUMP and WLFI. It preserves saved bets/provider mappings and respects capacity when custom coins are enabled; later administrator edits remain intact on restart. Earlier migrations retain their historical catalog behavior. Refresh the terminal after database catalog edits.

```sql
BEGIN;
UPDATE coins SET enabled=0 WHERE symbol='DOGE';
-- Enabling another crypto requires free capacity within the 15-instrument cap.
COMMIT;
```

Custom coins need a supported Coinbase USD product, display precision, positive demo base, and sort order. Optional local SVG icons belong under `src/frontend/assets/coins/`; a blank icon uses a text button. See the maintenance guide before changing or resetting a database.

## Static distribution and hosting

`dist/` contains generated static copies, not a standalone account backend. After frontend changes, run `python3 scripts/build-static.py` to refresh the public HTML, CSS, browser JavaScript, and artwork in `dist/`. The build uses the server’s public file list and excludes backend scripts, tests, credentials, and account data. It stages sources before updating output and removes obsolete files; keep hand-edited files outside `dist/`. The welcome demo switches between `src/frontend/assets/previews/interval-playfield.png` and `prediction-playfield.png` in the same directory. `.openai/hosting.json` identifies the existing private Site.

The Python server binds to loopback for local development. Public account hosting requires a production server, HTTPS, Secure session cookies, and account recovery/email verification. Static hosting cannot replace the Python/SQLite API.

Odds use adaptive trailing 24-hour volatility and a normal-CDF probability model. To fit and validate historical calibration, run `python3 scripts/calibrate-odds.py BTC candles.json`; see [model details](doc/DESIGN.md#estimates-and-demo-pricing). Without a validated artifact, probabilities are labeled uncalibrated.

Historical calibration can be prepared with resumable downloads:

```bash
python3 scripts/download-odds-history.py BTC-USD data/btc-candles.json --days 30
python3 scripts/calibrate-odds.py BTC data/btc-candles.json
```

Both commands report progress. Rerun the download command after interruption to resume saved batches. Coinbase must be reachable from the machine running it. Calibration activates only if held-out Brier score and log loss both improve; otherwise the existing model is preserved. Repeat using each coin's product and symbol. Reload the terminal after a successful calibration export.

## Market categories

The entry screen at `/` (or `welcome.html`) offers login and signup. Signed-in visitors go directly to `categories.html`, which loads category buttons from `/api/categories`. Oil and Weather are visible as Coming soon; neither category can open a terminal or accept predictions while their data feeds are being completed. See [weather preparation](doc/WEATHER.md).
Choose **Crypto** to open the one-hour playfield at
`index.html?category=crypto`. The 5-, 15-, 30-,
and 60-minute intervals cover that hour; all four rows share the chart's hourly scale and scroll together on narrow screens, with **Now** and **Select** controls beside the five-minute row. Each category has its own
background, accent, instrument selection, and remembered instrument. The portfolio
shows both categories and can filter history and statistics by category; the demo
balance is shared.

Crypto retains Coinbase USD prices and minute-close proxy settlement. The dormant
Oil integration can query **Twelve Data live spot quotes** and exact one-minute
history for feed validation.
The public provider catalogue verifies WTI (`WTI/USD`) and Brent (`XBR/USD`).
Dubai, Oman, and Bonny Light remain visible but have no verified provider mapping;
they show an unavailable feed instead of synthetic values. Urals is available from
the provider but has not replaced any requested crude grade.

Configure `TWELVE_DATA_API_KEY` (or `TWELVEDATA_API_KEY`) in the server process and
restart it. For an interactive local session, read the key without placing it in
shell history:

```bash
read -r -s -p "Twelve Data API key: " TWELVE_DATA_API_KEY
export TWELVE_DATA_API_KEY
python3 src/backend/server.py
```

The key stays server-side and is sent in an Authorization header. The provider
subscription must include commodities. This adapter uses minute-updated REST spot
quotes, not WebSocket streaming. Quotes are cached for 20 seconds across clients,
and the original provider quote timestamp is preserved. Its readiness checks reject
prices older than 90 seconds, closed sessions, missing keys, unsupported grades,
and missing exact benchmark minutes. Crypto retains its 15-second freshness limit.
The Oil card does not request or display quotes while the category is Coming soon. The diagnostic feed endpoints and adapters remain available for development and validation, but server-side order validation rejects Oil predictions independently of the browser.

`live_oil.py` supplies quotes and minute history. No live request falls back to
simulation. Old oil predictions keep their original deterministic simulated source
from `simulated_prices.py`, so their settlement does not change after upgrading.
The separate synthetic-preview mode remains available and cannot place orders.

Startup migrates the database in place: `categories` stores category presentation,
and the existing `coins` instrument table gains `category`, `feed`, and `unit`.
Legacy symbols default to Crypto/Coinbase/USD. Version 3 adds five oil records from
`oil.seed.json`, preserving existing users, sessions, predictions, balances, and
administrator edits on subsequent restarts. Enabled-instrument limits are eight
**per category**. Instruments with saved predictions cannot change category or price
source, including a simulated base price, because that would change their settlement.
`categories.seed.json` seeds missing categories without overwriting existing metadata.

To add a future category, add its metadata to `categories` and its instruments to
`coins` with the appropriate category ID, supported feed, unit, precision, and sort
order. The entry screen and portfolio discover categories from the database. A new
feed type requires an explicit backend adapter and frontend transport; unsupported
feeds must not masquerade as live prices. `coins` and `/api/coins` keep their legacy
names for compatibility, but now contain all instrument types.

After pulling this change, restart `python3 src/backend/server.py` to apply migrations and open
`http://127.0.0.1:8000/`. To migrate explicitly while the server is stopped, use
`python3 scripts/database.py init`. Back up first with
`python3 scripts/database.py backup`.

### Live feed migration

Version 4 adds `instrument_sources` for authoritative feed overrides and
`prediction_sources` to freeze the provider/product used by each new prediction.
The legacy `coins.feed` field is retained so pre-upgrade orders settle with their
original source. The browser catalog merges the override and exposes `twelvedata`
for new oil prices. All five requested crude grades remain in the catalog; unmapped
products return an explicit unavailable response. Adding a mapping requires
verifying that the provider symbol represents the same crude, currency, and unit.

Validation includes `PYTHONPATH=src/backend:scripts:test/backend python3 -m unittest live_oil_test.py categories_test.py` for
provider parsing, credentials, cache behavior, quote freshness, migration, and
legacy-source preservation. Provider network calls are mocked in automated tests;
a successful live quote with the user's subscription is still required before
claiming live activation.

### OilPriceAPI trial connection

The local server also supports `OILPRICE_API_KEY`, or a server-only key file at
`data/oilpriceapi.key` with mode 0600. The data directory is ignored by Git and
blocked by the server's public asset allowlist. Never put credentials in browser
code. Restart the server after configuring the key.

With OilPriceAPI configured, all five oil instruments use verified physical spot
assessment codes: WTI_SPOT_USD, BRENT_SPOT_USD, DUBAI_CRUDE_USD, OMAN_CRUDE_USD,
and BONNY_LIGHT_USD. Quotes are cached for five
seconds per grade. Oil prices and the observation graph refresh every five seconds.
Graph points record when an assessment was checked; its original source date is
shown separately. Repeated values do not imply new market trades. The selector and banner show the
latest assessment with its original observation date, including delayed values.
No carried-forward synthetic value or futures contract is substituted.

These physical spot series do not supply exact minute candles. Oil orders remain
blocked under the existing hourly settlement rules; Crypto continues normally.
The faster WTI_USD and BRENT_CRUDE_USD series are front-month futures and are not
mapped as spot. Migration 5 expands instrument source providers while retaining
existing prediction source snapshots and account data.

## Project layout

- `src/backend/`: Python server and application modules.
- `src/frontend/`: browser JavaScript, styles, pages, and assets.
- `src/seeds/`: initial market catalogs and weather configuration.
- `test/backend/`, `test/frontend/`, `test/scripts/`: application and tooling tests.
- `test/e2e_python/`: primary Playwright browser tests for accounts and terminal navigation.
- `test/e2e/`: backup TypeScript account tests and the shared Python server launcher.
- `scripts/`: development, build, and maintenance commands.
- `deploy/` and `doc/`: deployment configuration and documentation.
- `data/` and `dist/`: local runtime data and generated static output.

Run unit tests with `.venv/bin/python scripts/run_tests.py` and primary browser
tests with `.venv/bin/python -m pytest test/e2e_python`. The TypeScript browser
suite is an optional backup. Start the application with `python3 src/backend/server.py`.

### Google sign-in

The login page uses Google Identity Services. The Python backend verifies tokens
with `google-auth`, checks the configured audience and verified email, and maps
Google's stable `sub` to `google_identities.user_id`. Google sign-in creates the
same SQLite session and HttpOnly cookie as password login. The supplied public
web client ID is the default; `GOOGLE_CLIENT_ID` overrides it for both backend
verification and the served login, signup, and account-linking pages. Set it in
`.env.local` for local Docker or `.env` for the VPS, then rebuild/recreate the
app. No frontend edits or Google client secret are needed.

Install the runtime dependencies in the Python environment that runs the server:

```sh
python3 -m pip install -r requirements.txt
```

Docker installs these dependencies during its build. Rebuild/restart the app to
activate backend changes. For a system service, install dependencies into that
service's Python environment, rather than an unrelated interactive environment.
Keep `P60_HOST` set to the exact public HTTPS origin and authorize that same
origin in the Google web client settings. Local testing uses an authorized
`http://localhost:<port>` origin.
For localhost access to the public Docker stack, also add the exact browser
origin (for example, `http://localhost:8085`) to `P60_ADDITIONAL_ORIGINS` in
`.env`, preserving the public aliases. This is required for password signup/login
as well as Google authentication. Recreate the app container to load the change;
see [allowed origins and the Docker apply command](deploy/DOCKER.md).
An `Invalid request origin.` response is an app origin-allowlist rejection;
Google's Authorized JavaScript origins are a separate configuration.

`GET /api/auth/google/csrf` returns a short-lived login CSRF token and sets a
matching HttpOnly cookie. The login callback sends that token in `X-CSRF-Token`
with its same-origin JSON `POST /api/auth/google`. Both endpoints require
`X-Requested-With: XMLHttpRequest`; login also requires the exact allowed Origin.
Invalid Google credentials never issue sessions. Unavailable Google verification
fails closed with a retryable error. Tokens and client secrets are not logged.

An unknown Google subject returns `LINK_REQUIRED` when the email already exists,
or `SIGNUP_REQUIRED` otherwise. Neither response creates or links an account.
The login page routes new Google users to `signup.html?google=1`. Google signup
requires selecting a Google account and a display name. An organizer code is
required only when `SIGNUP_CODE_REQUIRED` is enabled in `src/backend/CONST.py`.
`POST /api/auth/google/signup` verifies Google's token again and atomically
creates the user and subject mapping. Registration has no account cap or
per-network signup budgets; general authentication throttling remains active.
Google-only users have no local password; they return using Google. Existing
password registration remains available.

Existing password users are routed to `login.html?google=link`. A successful
normal login opens `google-link.html`, where the user explicitly selects the
matching Google account. `POST /api/auth/google/link` requires the existing
session and account CSRF token, exact origin, and matching verified email.
The page also links from the standard login screen. Linking rotates the session
and stores only the Google subject association; it never recreates the user,
resets credits, transfers predictions, or rewrites contest results. Matching
emails alone never merge accounts. Returning Google users resolve by subject,
even when their Google email changes.
