# Predict60 test guide

Run commands from the repository root. Use disposable accounts and data for
crash and restore checks; do not run destructive tests on the live service.

For a release-oriented sequence with explicit expected outcomes, use the
[test engineer checklist](QA_CHECKLIST.md). The [player guide](USER_GUIDE.md)
defines visible behavior; [design notes](DESIGN.md) define implementation
invariants. Keep measurements and execution evidence in
[test results](TEST_RESULTS.md), rather than marking unperformed checks complete.

Python Playwright is the primary browser test suite. Routine validation runs
the unit-test runner and Python browser suite:

```bash
.venv/bin/python scripts/run_tests.py
.venv/bin/python -m pytest test/e2e_python
```

Install the dependencies described below before the first run. The
[TypeScript account suite](#typescript-playwright-backup) is retained as an
optional backup for troubleshooting and comparison. Add new browser coverage
to the Python suite.

## Automated regression tests

Install Python 3.10+ and Node.js. The documentation coverage tests also need the
Acorn dependency (Sphinx is only needed to build the reference documentation):

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm ci --prefix doc
.venv/bin/python scripts/run_tests.py
```

The runner executes JavaScript tests, root Python application tests, and Python
script tests. It prints suite totals and saves a colored log under
`/tmp/test_results/test_result_<date_time>.log`; inspect it with `less -R`.
It does not run browser tests; invoke the primary Python suite separately.
A missing `acorn` module means the documentation dependency must be installed.
Tests mock provider calls and do not prove live Coinbase or paid-feed access.
Use the project virtual environment so Google verification dependencies are
available. A skipped Google verifier check is not equivalent to verified signup.
HTTP and watchdog tests need loopback sockets; a socket permission error is an
execution-environment failure. The watchdog fixture creates its own temporary
checkout and fake Docker executable, leaving real deployments alone.

Node reporter totals can count files instead of individual assertions on some
installed runtimes. Preserve the raw report and label the unit being counted.
For assertion-level troubleshooting with this project's Node 24 runtime, run
one file in isolation, for example:

```bash
node --test --test-isolation=none --test-reporter=tap test/frontend/market-detail.test.js
```

Run separate files in separate processes when collecting assertion totals;
the test harnesses can mutate cached model modules.

For focused checks:

```bash
PYTHONPATH=src/backend:scripts:test/backend python3 -m unittest server_test logging_test
PYTHONPATH=src/backend:scripts:test/backend python3 -m unittest discover -s test/scripts -p '*_test.py'
PYTHONPATH=src/backend:scripts:test/backend python3 -m unittest docs_test
node --test test/frontend/*.test.js
node --test test/frontend/btc-chart.test.js test/frontend/market-detail.test.js test/frontend/app.test.js test/frontend/bootstrap.test.js
python3 src/backend/server.py --help
git diff --check
```

The help output should show `--bind` with default `127.0.0.1`. Docker overrides
that address with `0.0.0.0`; this does not publish the port on the VPS.

For Python unit tests only, run:

```bash
PYTHONPATH=src/backend:scripts .venv/bin/python -m unittest discover -s test/backend -p '*_test.py'
PYTHONPATH=src/backend:scripts .venv/bin/python -m unittest discover -s test/scripts -p '*_test.py'
```

These select Python test files. Documentation and browser/server parity tests
within the backend suite still invoke Node.js. The Python Playwright suite
below can run without Node.js.

## Python Playwright browser tests

`test/e2e_python/` is the primary browser suite for development and release
validation. It covers 18 account and 14 terminal scenarios on desktop
Chromium and emulated Pixel 7, totaling 64 checks. It uses pytest-playwright and
the synchronous Python API. Install and run it without npm:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r test/e2e_python/requirements.txt
.venv/bin/python -m playwright install chromium
.venv/bin/python -m pytest test/e2e_python
```

The requirements include the application runtime dependencies. On a Linux CI
image without browser libraries, use
`.venv/bin/python -m playwright install --with-deps chromium` during image setup.
Loopback sockets and browser subprocesses must be allowed by the execution
environment.

Every test starts `test/e2e/server.py` with a fresh temporary SQLite database
and an OS-assigned loopback port, checks `/healthz`, and removes the server and
temporary data at teardown. No existing server is required. The child server
uses the running Python interpreter; `P60_E2E_PYTHON` can select another.
The launcher sanitizes deployment settings, provider credentials and database
paths, and pins the default no-code signup policy. Provider calls are blocked
and the Google Identity widget is stubbed. Account API, cookies, CSRF and SQLite
sessions use the real application. Uncaught browser JavaScript errors and
unexpected external requests fail the test.

The suite runs sequentially without automatic retries. Failure screenshots,
traces and server logs are retained under `test-results/e2e_python/`. The
second device in password-change tests inherits the same profile, network
restrictions and failure-artifact collection. Run a subset, inspect a browser,
or save a JUnit report:

```bash
.venv/bin/python -m pytest test/e2e_python -k desktop
.venv/bin/python -m pytest test/e2e_python -k mobile
.venv/bin/python -m pytest test/e2e_python/test_accounts.py
.venv/bin/python -m pytest test/e2e_python/test_terminal.py
.venv/bin/python -m pytest test/e2e_python -k password --headed
.venv/bin/python -m pytest test/e2e_python --junitxml=test-results/e2e_python/results.xml
.venv/bin/python -m playwright show-trace path/to/trace.zip
```

Account coverage includes signup, initial hourly credits, duplicate-email
protection, login errors and recovery, password visibility, session restoration,
protected navigation (including `prediction-den.html`), welcome redirects,
logout and revoked sessions, and password changes across two browser contexts.

Terminal coverage includes category availability, catalog bootstrap/retry,
player HUD, coin/theme preferences, short play durations on the Hour grid,
Interval/Hour cards and shortcuts, previous/upcoming plays, historical-hour/live
navigation and menu navigation. Browser fixtures intercept ticker, candle,
pricing-history and WebSocket data at a fixed time; accounts and the catalog use
the real API. Interval-only long plays (4h/12h/24h), sub-minute Interval history
granularity, Prediction-Den UI chrome and splash sky-coin presentation are
covered by frontend unit tests and the TypeScript splash suite rather than this
Python terminal file. These tests do not verify Google authentication, order
execution, settlement or live Coinbase connectivity. See the
[Python suite README](../test/e2e_python/README.md) for fixture details.

<a id="playwright-account-browser-tests"></a>

## TypeScript Playwright backup

The TypeScript account suite is retained as an optional backup for troubleshooting
and comparison. It covers the same 17 account scenarios on desktop and mobile,
for 34 checks; terminal navigation is covered by the primary Python suite.
Splash and Prediction-Den presentation checks live in `test/e2e/splash.spec.ts`
and run with the broader TypeScript Playwright invocation (`npm run test:e2e`),
not the accounts-only script. The root npm package contains Playwright Test;
`doc/package.json` remains the separate documentation dependency set. Install
the application Python dependencies as above, then run the backup explicitly:

```bash
npm ci
npx playwright install chromium
npm run test:e2e:accounts -- --retries=0 --output=test-results/e2e_typescript
npx playwright test test/e2e/splash.spec.ts --retries=0 --output=test-results/e2e_typescript
```

On a Linux CI image without browser libraries, use
`npx playwright install --with-deps chromium` during image setup. Node.js 20+
is required. Browser binaries must match the locked Playwright version.
The explicit output directory preserves primary Python artifacts when both
suites are run; the default TypeScript output directory is `test-results/`.

The account suite runs on desktop Chromium and emulated Pixel 7 Chromium.
To run one project, inspect a browser, or open the retained HTML report:

```bash
npm run test:e2e:accounts -- --project=chromium --output=test-results/e2e_typescript
npm run test:e2e:accounts -- --project=mobile-chromium --output=test-results/e2e_typescript
npm run test:e2e:accounts -- --project=chromium --headed --output=test-results/e2e_typescript
npm run test:e2e:ui -- --output=test-results/e2e_typescript
npm run test:e2e:report
```

Each test starts its own real Python HTTP server on an OS-assigned loopback
port, initializes a temporary SQLite database, checks `/healthz`, and removes
its database and server at teardown. No existing server is required. The fixture
uses `.venv/bin/python` when present, otherwise `python3`; set `P60_E2E_PYTHON`
to select another interpreter. Loopback sockets and browser subprocesses must be
allowed by the execution environment.

The test launcher pins the default no-code signup policy and excludes inherited
deployment settings, provider credentials and database paths. Backend provider
requests are blocked; the external Google widget script is replaced with an
empty script. Account, password, cookie, CSRF and SQLite session handling all use
the real application. These tests do not verify Google authentication, real
market feeds, predictions or settlement.

Coverage includes UI signup, initial hourly credits, password mismatch and
correction, duplicate-email protection, incorrect/unknown login credentials,
password visibility, session restoration on reload, protected navigation,
welcome-page redirects, logout cookie removal and server-side revocation,
missing sessions, password-change validation, the login-page password shortcut,
and password changes that retain the current session while revoking another
browser session and replacing the old credentials.

The suite uses two workers, with no local retries and one retry in CI. Review
retry-only passes as flaky. Failed tests retain screenshots, traces and a
`backend.log` attachment under the ignored `test-results/e2e_typescript/` and
`playwright-report/` directories. Reports and traces contain disposable test
credentials/session data; keep them in restricted CI artifacts. Uncaught browser
JavaScript errors fail the test. Routine validation uses the unit-test runner
and primary Python browser suite; this backup is run separately when needed.
See the [backup suite README](../test/e2e/README.md).

## Automated coverage map

The JavaScript unit suites execute browser logic with mocked DOM/network state;
Playwright account tests render the real pages against the real API. Python
HTTP tests start a loopback server against temporary SQLite databases. Provider
calls are mocked or blocked unless a manual procedure explicitly says to use a
live feed.

| Suite files | Coverage |
| --- | --- |
| `test/e2e_python/test_accounts.py` | Primary account browser coverage: 18 scenarios on desktop/mobile Chromium, including real SQLite sessions, signup/login/logout, protected navigation (categories, terminal, password, contests, Prediction-Den) and password changes across two browser contexts. Run with `.venv/bin/python -m pytest test/e2e_python/test_accounts.py`. |
| `test/e2e_python/test_terminal.py` | Primary terminal browser coverage: Crypto/category navigation, real catalog bootstrap and retry, coin/duration/view selection, card shortcuts, historical and upcoming intervals, the Predict pane up to submission (balance line, stake presets, credits-field prompt, side-percentage button), HUD/menu and persistent preferences with fixed browser time and provider fixtures. |
| `test/e2e/accounts.spec.ts` | Optional TypeScript backup for the same 17 account scenarios on desktop/mobile Chromium, including Prediction-Den as a protected path. Run separately with `npm run test:e2e:accounts -- --retries=0 --output=test-results/e2e_typescript`. Terminal navigation is covered by the primary Python suite. |
| `test/e2e/splash.spec.ts` | Splash trademark and sky-coin field (14 coins with green/red sparks), short plus long duration chips (5/15/30/60m and 4h/12h/24h), shared `prediction-master-splash.webp` island-auth backdrop on login/signup, welcome Log in CTA, and signed-out Prediction-Den redirect. Run with `npx playwright test test/e2e/splash.spec.ts --retries=0 --output=test-results/e2e_typescript`. |
| `test/frontend/account.test.js`, `test/frontend/auth.test.js`, `test/frontend/password.test.js` | Restored/expired sessions, ten-character HUD names with full-name tooltips, protected navigation, signup and login validation, password visibility, password changes, logout races, CSRF recovery, bounded retries, and request/body timeouts without automatic order replay. |
| `test/frontend/bootstrap.test.js`, `test/frontend/coins.test.js`, `test/frontend/categories.test.js` | Catalog-first startup, offline/static-server failures, larger icon buttons/ticker fallback, category availability, reused price formatters across all precisions, and displayed-hour prediction markers with account/time-boundary invalidation and no stable-tick history scans. |
| `test/frontend/btc-chart.test.js` | Minute history, candle geometry and summary arrows, current/historical-hour navigation, one-second price/UTC clock updates, digital clock midnight rollover, hourly signed dollar/percentage changes, moving time-axis geometry, stale response rejection, and quote/benchmark freshness. |
| `test/frontend/market-detail.test.js` | Interval default, view controls and double-click shortcuts, Interval-only long plays with Hour locked while open longs stay orderable, exact interval/past-hour returns, interactive-control guards, cleared and explicit duration highlights, exact selected starts, range-history cancellation/retry, saved execution tags, one HUD tag per open prediction (no combined Mixed summary) with hover/focus details, start/now prices on the time row, summary arrows and history across durations, missing candles, minute rollover, and upcoming intervals. |
| `test/frontend/app.test.js` | Segment selection events and popups, single-step Predict Now (double-submit guard, server errors kept in the pane, 5-second cutoff), `PREDICT UP · 55%` / `PREDICT DOWN · 45%` button labels, pending/upcoming placeholders, Last-6 prediction-trend strip and active-prediction chips with up/down % moves, stable DOM writes, disconnected live comparisons, winner badges, per-prediction budgets, and pending countdowns that skip settled history and clear after settlement/logout. |
| `test/frontend/market-model.test.js`, `test/frontend/portfolio-model.test.js` | `PLAY_DURATIONS` / long-play helpers, `formatRemaining` / `formatPlayBadge`, `recentPredictionTrend` (with start/close prices), 1/10/100/1000 stake presets limited by balance, Interval layout, Up/Down outcomes, probability and volatility calculations, cutoff rules, credit limits, payout rounding, settled P/L and numeric history sorting. |
| `test/frontend/community.test.js`, `test/frontend/contests.test.js`, `test/frontend/sponsor.test.js`, `test/frontend/splash.test.js` | Community polling recovery, hourly score states, contest history and lookup, pending resets, safe sponsor links and absent/failed sponsor configuration, and hourly/settlement splash queue behavior. |
| `server_test.py` | Exact-minute benchmark cache reuse, wider-window bounded recovery, malformed/truncated responses, permanent provider rejection and closed HTTP error streams, HTTP accounts, signup code, password changes, CSRF/origin/proxy/cookie rules, credit grants, idempotent predictions across short and long Interval windows, settlement, health, catalog, community, protected pages (including Prediction-Den) and static allowlist/compression/HEAD. |
| `contests_test.py` | Presence-based daily/hourly 10k wallet, end-of-day resets, top-10 boards, concurrent spending, reusable winnings, day/hour boundaries, daily winners, finalization, ties, history, gift-card pools, private-reference isolation, and contest entries for 5/15/30/60m plus Interval-only 4h/12h/24h. |
| `categories_test.py` | Idempotent catalog migrations, fifteen-coin capacity upgrades, custom-capacity preservation, and preservation of legacy simulated settlement sources. |
| `odds_test.py` | Browser/server parity, volatility response, calibration, settlement horizon, resumable/deduplicated history downloads and closed error responses on retries/exhaustion. |
| `live_oil_test.py`, `oilprice_api_test.py`, `weather_test.py` | Provider timestamps, exact observation boundaries, unavailable/stale/mismatched data, credential/error handling and dormant category behavior. These tests do not enable Oil or Weather trading. |
| `performance_test.py` | Bounded HTTP concurrency, database lifecycle, constant catalog query counts, bounded finalized leaderboard reads with complete tied winners/personal ranks, history coalescing, zero provider reads for 32 parallel cached interval benchmarks, and settlement retry deduplication. |
| `logging_test.py`, `docs_test.py` | Log levels/rotation and source documentation coverage/control-flow ownership. |
| `test/scripts/build_static_test.py`, `test/scripts/database_test.py` | Public-only static builds, preservation after a missing source, database initialization/backup/reset and process locking. |
| `test/scripts/server_control_test.py`, `test/scripts/docker_restart_test.py` | Watchdog crash/stop lifecycle, plain Docker restart versus explicit `--recreate`, missing containers, build-before-stop ordering and health checks in both profiles. Docker calls are mocked. |
| `test/scripts/run_tests_test.py` | Timestamped result filenames and Node/Python summary parsing. |
| `test/scripts/setup_env_test.py` | Isolated local/VPS configuration, signup validation, private backups, legacy migration, read-only checks and mocked rollout selection. |
| `test/scripts/reset_profile_database_test.py` | Profile isolation, explicit confirmation, image fallback, preflight failures, and reset/restart ordering with Docker mocked. |
| `signup_protection_test.py` | Optional signup-code gate, concurrent registrations beyond the removed account cap, removal of signup/IP budgets, bot trap and duplicate-email rejection. |

## Account test isolation and deterministic time

Each `server_test.AccountsTest` scenario initializes its own temporary database
and clears authentication-attempt state. The HTTP server is shared by the class,
but accounts, contests and finalized results are not shared between scenarios.
This prevents a settlement test that advances time and finalizes an hourly
contest from closing the contest used by a later test. The original database
selection is restored when the class finishes.

Order scenarios use a mocked open point within the hour where appropriate.
Keep cutoff-specific cases separate: an order is accepted before the final
5 seconds and rejected at the cutoff. Do not make a successful-order assertion
depend on the wall clock being outside the last 5 seconds of the hour.

## Credit limits

Signup starts with a 10,000-credit GMT-day grant. A signed-in **present** account
poll (session seen within the active window) awards the current hour's 10,000 as
well (`remaining_cents == 2_000_000`, `hourGranted == true`, `hourBonusSplash` on
the first presence grant of that hour). Idle dashboard polls must stay read-only
under the writer lock—use `present=False` when asserting no grant write.
After signup day, the daily grant at 00:00 GMT requires activity in the prior
24 hours (`dailyBonusEligible`). Stay logged on and active, or place a
prediction, to earn each hour's 10,000. Skipping an entire day forfeits the next
daily grant while hourly presence/play grants still work. There is no fixed
per-order cap; budgets below 1 credit are rejected, and overspending the
available grant pool is rejected without creating a prediction.

In the browser, MAX uses the spendable balance including a pending hourly unlock
when the current hour has not been granted yet. Confirm account/portfolio values
show credits while live crypto prices and settlement benchmarks still show USD.
Existing amounts are preserved in hundredths of a credit. Hourly grant and
win/lose settlement splash screens are covered by `splash.test.js` and contest
frontend tests.

The HTTP regression assertions use `contestWallet.remaining_cents` and
`contestWallet.spent_cents` for new orders. A successful contest prediction must
not debit the legacy `user.balance_cents` practice balance. Replaying the same
request ID must preserve both the wallet and the single saved prediction. Winning
payouts are checked once, losing payouts are zero, and settlement is user-scoped.

Contest tests cover presence grants, end-of-day resets (`contest_day_resets`),
top-10 hourly/daily boards (`LEADERBOARD_LIMIT=10`), concurrent entries, UTC
day/hour rollover, daily winner finalization, ties, prize allocation retries,
and private-reference isolation. External gift-card delivery is not implemented.
Gift cards are the only supported prize type; tests reject other types on both
new and existing database schemas.

## Docker restart helper regressions

Run without a Docker daemon:

```bash
PYTHONPATH=src/backend:scripts:test/backend python3 -m unittest discover -s test/scripts -p 'docker_restart_test.py'
```

The tests substitute a fake Docker executable and exercise
`scripts/restart-docker.sh` in local and VPS modes. Expected behavior:

- A default restart uses the existing container without building or creating;
  a missing container fails before stopping the host service and asks for `--recreate`.
- A failed `--recreate` build leaves the running deployment untouched: no stop, remove,
  recreate or run command occurs afterward.
- VPS recreation builds before `up -d --no-build --no-deps --force-recreate --wait`
  and never calls `down`. Initial-start and setup `--start` request recreation explicitly.
- Both modes stop an installed `predict60.service` after preflight and any requested build, then
  stop every Predict60 Docker container (`p60-local` and Compose projects `p60` /
  `p60-local`), before replacing/starting Docker. An absent service is skipped; a
  failed service stop aborts Docker replacement. The systemctl commands are mocked.
- Local recreate refuses a leftover non-Predict60 publisher on `P60_PORT` after
  that stop; sibling Predict60 stacks are cleared instead of requiring a second port.
- Local mode includes a read-only root, 64 MiB temporary filesystem, dropped
  capabilities, no-new-privileges and bounded local logs.
- Restart and readiness failures report an error without falling back to recreation.

These assertions verify generated commands and ordering. Real image builds,
volume ownership, readiness and recovery require the manual Docker checks below.

## Docker configuration and startup

Follow [Docker setup](../deploy/DOCKER.md) to configure a test domain in `.env`.
These checks require Docker Engine and the Compose plugin:

```bash
docker compose config --quiet
docker compose build app
docker compose run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker compose up -d
docker compose ps
docker compose logs --tail=100 app caddy
docker compose exec app python3 -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/healthz', timeout=3).read().decode())"
```

Expect the app to become healthy, Caddy to serve the configured HTTPS domain,
and no published host port for the app. From another machine, confirm port 8000
is unreachable, HTTP redirects to HTTPS, and `/healthz` returns HTTP 200 through
HTTPS. Verify login/logout cookies include Secure, HttpOnly, and SameSite=Lax.

## Account and persistence checks

1. Create a test account, sign in, and choose Crypto.
2. Wait for fresh live prices, submit a prediction, and record its ID and balance.
3. Restart with `docker compose restart app`; confirm the saved prediction remains.
4. Force a container replacement with `docker compose up -d --force-recreate app`;
   confirm the account and prediction still exist in the named volume.
5. Check settlement across an interval boundary. If provider history is unavailable,
   expect awaiting settlement and later retry, not an invented result.
6. Log out, confirm account access requires authentication, and sign in again.

For upgrades from the old naming, expect a fresh sign-in and theme selection.
An existing local legacy database is retained by the local fallback, but Docker
explicitly selects `/app/data/p60.sqlite3`. Import a consistent backup to that
path before starting if testing existing accounts.

## Crash and reboot recovery

Only on a disposable deployment, wait at least ten seconds after startup, then:

```bash
docker compose exec app python3 -c 'import os, signal; os.kill(1, signal.SIGKILL)'
# The interrupted exec command may fail; allow time for Docker to restart the app.
docker compose ps
docker inspect --format '{{.RestartCount}}' "$(docker compose ps -q app)"
docker compose logs --tail=30 app
```

Expect an increased restart count, healthy HTTP responses, retained accounts,
and settlement retries. A deliberate `docker compose stop app` should leave it
stopped; resume with `docker compose up -d`. In a planned VPS maintenance window,
reboot with the stack running, reconnect, and repeat the health/persistence checks.
Docker must be enabled at boot. An unhealthy status alone does not trigger restart.

## Backup and restoration

Use the [Docker backup instructions](../deploy/DOCKER.md) to create a consistent
SQLite backup and copy it off the VPS. Restore into a separate disposable Compose
project or VPS with empty data storage, using a distinct test domain and no port
or subnet conflicts. Confirm the saved account, balances, and predictions match
the backup. Never overwrite a live database or delete the production volume to
perform this test. Keep both the pre-upgrade image and database backup for rollback.

## Recording a test run

Keep execution results in a separate report, not in this guide. Record the date
and timezone, repository/commit and dirty-worktree status, commands, suite totals,
failures/skips, complete log location and checks not performed. For performance
measurements, also record the dataset, concurrency, environment and whether
providers were mocked. A successful mocked run does not establish live-feed
availability, rendered layout, Docker recovery or production capacity.

## Chart and view acceptance checks

Use a disposable local account or controlled browser fixtures. Repeat in dark
and light themes at a wide desktop width, 390 pixels, and 320 pixels. Mocked
fixtures establish layout and interaction behavior; live provider availability
and order execution require separate checks.

1. Reload the terminal. The title bar reads **Interval | Hour**, with Interval
   selected. Confirm the P60 mark (red down arrow left, green up arrow right,
   red/green dots above and below) and the **PREDICT 60** caption whose letters
   cycle red/green together with the top dots (static alternation under reduced
   motion; bottom dots stay fixed), coin icon beside the
   price, signed hourly dollar/percentage movement, and a single credits value.
   Switching coins must update the icon and price without overlapping controls.
2. Select Hour. No duration button or segment should remain highlighted. Choose
   a duration and a segment; Hour must stay visible, the segment and its duration
   must highlight, and a market refresh must preserve only that explicit choice.
   Select Interval to open the chosen exact time. Select Hour again to clear it.
3. Change durations, use the five-minute Now/Select controls, and navigate time.
   None may switch views automatically. The title-bar controls and card-body
   double-clicks are explicit view changes. Double-click a past, live, or upcoming
   Hour cell: Interval must show that exact UTC range. Double-click its card to
   return; a browsed past interval must load its containing hour. Confirm that
   single clicks stay selections and action buttons never invoke the shortcut.
4. Verify black plot backgrounds in live, completed, and upcoming states in both
   themes. Hour has a white line plus green up/red down candles. Interval's line,
   grid, and endpoint follow the duration color (including long-play sand/steel/gold).
   Completed card backgrounds must not turn the graph gray.
5. Check alternating red/yellow dotted time markers at the graph and card bounds
   and orange cutoffs 5 seconds before interval ends. Aligned rows share the
   graph axis; scrolled five-minute cards and the two rows of phone fifteen-minute cards use their
   own moving local markers. Historical views hide current-time markers.
6. Verify both plots are 180 pixels high on desktop and 150 pixels high at
   viewport widths of 700 pixels or less. A compact 16-pixel summary row places
   green up/red down arrows beneath completed candle centers; current minutes
   use an amber dash and missing/upcoming minutes stay neutral. Check short
   durations and Hour in both themes, including past/upcoming intervals and
   minute rollover. Candles, grid, chart navigation, UTC labels, and full-height
   moving time markers must remain visible and aligned.
6a. Select each short Interval (5 / 15 / 30 / 60). Confirm the live tip still
   advances about once per second, and that history behind that tip is not stuck
   on one-minute steps: expect about **5-second** buckets for 5- and 15-minute
   plays and **10-second** buckets for 30- and 60-minute plays. Long Interval
   plays (4h / 12h / 24h) and Hour may keep minute candles. Settlement still uses
   exact preceding-minute closes.
6b. Select 4h, 12h and 24h. Interval stays forced on, Hour is disabled, badges
   read `4h` / `12h` / `24h`, and an open long play remains Predict-ready when
   feed/history readiness passes. Choosing a short duration unlocks Hour again.
7. Compare the hourly percentage with the displayed hour's exact opening
   benchmark. Check up, down, zero, and small changes, then remove the benchmark
   or expire the quote: no stale or infinite percentage should remain.
8. Ensure one-minute plays, the old view toolbar, and the removed trend title do
   not reappear. History, predictions, menu navigation (including Prediction-Den),
   themes, and rotation controls remain usable. With settled contest history,
   the **Last 10** strip under the graph shows recent win/loss rows, with a
   Last 50 green/red dot history beneath it; with none it stays hidden.
9. Inspect a compact segment: coin/interval/status header, prominent live/closing
   price, smaller starting price, actual percentage movement, Up/Down estimates,
   Predict/Result/Details and a short countdown footer. Live/upcoming cards omit
   repeated dates; historical cards retain them. At 320/390 pixels, prices and
   controls must remain readable and all action targets at least 44 pixels high.
   Both the main Predict action and direction shortcuts must disable on stale
   data, disconnect, pause, or the final five seconds; result/details actions
   remain inspectable.
10. Check the selector: time intervals and coins form one compact row on wide
   screens and stack (timers above coin tiles) below 1000 pixels; all seven
   timers stay on one line at 390 pixels. The selected timer has a bold glowing
   full-circle ring outside any red/green prediction ring. No "Crypto desk USD"
   label appears.
11. In Interval, the time row reads `UTC range · Ends in … · Start $… · Now $… ·
   ±%` on one line in the same bold font, with no **LIVE · NOW** label. Place
   two predictions on opposite sides: each gets its own green/red HUD tag
   (`↑ Up · 25.00 @ 62%`), never a combined **Mixed** pill. On a completed
   interval the same tags remain, reading **Won** or **Lost** with a green or red
   outline. Hover or tab to a tag
   to see side, stake, share price, shares, payout/profit, start price and placed
   time. The Last 10 strip sits under the graph, with the Last 50 win/loss dots
   on the next row; it and the Active predictions
   chips show each prediction's up/down % move in the chip and tooltip.
12. Open the Predict pane. The header shows the coin and interval icons beside
   **Predict** with the UTC range beneath; no source/rule text. **Shares
   available:** shows the balance in bold. Presets read 1, 10, 100, 1000 and MAX,
   hiding amounts above the balance. Choosing Up or Down with no amount flashes
   only the credits field (not the presets) until a valid amount is entered.
   The button reads `PREDICT UP · 62%` (green) or `PREDICT DOWN · 38%` (red) and
   places the order directly, with no review step; placed predictions appear as
   green/red tags in the pane. Server errors stay in the pane beneath the button.

## Contest and sponsor acceptance checks

Run `PYTHONPATH=src/backend:scripts:test/backend python3 -m unittest contests_test` for backend and HTTP checks. In a browser,
use two disposable accounts and confirm:

1. The terminal uses contests only. There is no play mode selector, and the API
   rejects new practice predictions.
2. Signup shows C$ 10,000. An active signed-in session also receives the current
   hour's 10,000 (C$ 20,000 before spending). A first 600-credit contest entry
   leaves 19,400. Settled payouts refill the shared daily balance. MAX reflects
   available balance (including a pending hourly unlock before the first grant of
   the hour); overspending through the API is rejected. Confirm the hourly
   congrats splash on first grant and win/lose settlement splash with sprinkles.
3. The portfolio displays contest history and the current daily balance.
4. Closed hourly and daily periods show the **top 10** after all entries settle;
   ties retain equal rank. Old practice predictions never appear.
5. At 00:00 GMT a player active in the prior 24 hours receives a fresh 10,000
   daily grant; a skipped day forfeits that grant while hourly presence grants
   still work. Staying logged on into a later hour awards that hour's 10,000.
   Late payouts return to the shared daily pool. Final first-place results
   display the Winner trophy in Last hour. Verify Last hour, daily winners,
   older history pages, and a GMT date/hour lookup.
6. Sponsor configuration renders a labeled HTTPS link. With no configuration or
   a failed sponsor request, the game remains usable and no banner is inserted.
7. Only the signed-in user's prize records appear. Funding references, delivery
   references, email addresses, and audit notes are absent from dashboard output.
8. Using a temporary database, reserve a future pool via the CLI and check that
   it appears as upcoming, is allocated once, and cannot skip prize review.

Do not use real ad tags or send real gift cards during automated tests. Record
which rendered-browser checks were performed and whether they used mocked data.
Passing browser fixtures does not establish live order, contest, or delivery behavior.

## Signup access code

New account creation is code-free by default. The optional gate is controlled
by `SIGNUP_CODE_REQUIRED` in `src/backend/CONST.py`. With that gate enabled, API tests cover
missing, incorrect, non-string, and whitespace-altered codes, ensuring rejected
requests create neither an account nor a session. Login remains code-free.
The signup form sends the code to the server; it does not embed the expected
value in browser assets.

New signup passwords accept 8–16 characters and require a matching verification
value on both client and server. Check exact length boundaries, mismatches, and
Show/Hide controls for each password/code field. Existing accounts with longer
passwords can still log in; login requires neither confirmation nor signup code.

## VPS resource regressions

Run `node scripts/benchmark-market-model.cjs` for a repeatable synthetic chart
measurement. An optional earlier module path compares outputs and timings:
`node scripts/benchmark-market-model.cjs /path/to/earlier/market-model.js`.
The fixture uses 1,440 candles and 3,600 recorded seconds across 5/15/30/60-minute
intervals (short plays). Record medians and input equality; do not set a CI timing
threshold or infer public HTTP latency from this CPU-only benchmark.

Run `node scripts/benchmark-coin-format.cjs` for the median time to format 10,000
prices across the default fifteen-coin catalog. Seven runs follow warm-up. An optional
earlier catalog module verifies identical strings before measuring both versions:

```bash
git show 144a808:src/frontend/coins.js > /tmp/btc60-before-coins.js
node scripts/benchmark-coin-format.cjs /tmp/btc60-before-coins.js
```

`coins.test.js` covers every supported precision, fallback and invalid values.
`bootstrap.test.js` uses 1,000 settled orders to check zero stable-tick history
reads and duration-attribute writes, plus start/end expiry, clock rollback and
in-place/replaced account updates. These operation counts are regression gates;
local timings are not production throughput measurements.

`market-detail.test.js` verifies zero mutations/selectors on an identical update
and no repeated scan of a 1,000-order history between account updates.
`performance_test.ResourceTest` also holds an independent SQLite writer lock
while idle settlement polling and a pending contest run: those reads must
complete without another writer transaction. Closed empty contests must still
finalize, and existing settlement/payout idempotence checks remain required.

`PYTHONPATH=src/backend:scripts:test/backend python3 -m unittest performance_test` checks database closure/rollback, read-only
contest polling under a writer lock, concurrent history request sharing, failed
settlement deduplication, and HTTP overload recovery. These use temporary data
and mocked providers; see [local performance measurements](VPS_PERFORMANCE.md).

Legacy gate tests explicitly enable it and configure `P60_SIGNUP_CODE`, verify
code changes, and check that missing/empty configuration disables signup without
blocking login. Protection tests use the default open gate and verify registration beyond the
former account and network limits, concurrent registration, and bot traps.

## Password changes and logout

Run the focused browser regressions with:

```bash
node --test test/frontend/account.test.js test/frontend/password.test.js
PYTHONPATH=src/backend:scripts:test/backend python3 -m unittest server_test.AccountsTest.test_change_password_validation_and_session_revocation
PYTHONPATH=src/backend:scripts:test/backend python3 -m unittest server_test.AccountsTest.test_password_hashing_allows_other_database_writers
PYTHONPATH=src/backend:scripts:test/backend python3 -m unittest server_test.AccountsTest.test_password_change_rejects_concurrent_credentials_or_session_change
```

Browser tests cover CSRF submission, confirmation mismatch, retry after an
incorrect password, a settlement response arriving after logout, and logout
after another tab ends the session. API coverage checks authentication, CSRF,
password lengths, confirmation, current-password verification, other-session
revocation, old/new login credentials, and throttling.

The database-contention regression acquires an independent SQLite writer lock
during each of the two scrypt operations. Both acquisitions must succeed: password
hashing must not own the writer lock. The race regression changes the stored
password or revokes the caller's session during hashing. The stale password-change
request must return HTTP 409, and its proposed new password must not become valid.
The final credential update and other-session revocation remain atomic.

On a disposable installation, sign in with two separate browser profiles. Open
**Change password** in one and submit a valid change. Confirm that this profile
stays signed in, the other must log in again, the old password fails, and the new
password succeeds. Check the link from Markets, the terminal, and the portfolio.

## Welcome and category visual acceptance

Use a rendered browser at desktop and narrow mobile widths, in both themes:

1. Open the welcome page while signed out. Confirm the prediction-master splash
   fills the background edge-to-edge and the outlined P60 / PREDICT 60 lockup is
   the only logo (no header logo, no "Prediction master class" line). The header
   keeps its links right-aligned, and Join/Log in stay readable.
2. Confirm fourteen sky coins with green/red spark dots drift in the open sky
   (motion may be reduced under `prefers-reduced-motion`), and duration chips
   show 5 / 15 / 30 / 60 plus Interval-only 4h / 12h / 24h with interval sparks.
3. Confirm the playfield image is a smaller, uncropped preview with its caption,
   beside the welcome copy on desktop and below it on mobile. It must not cause
   horizontal scrolling or obscure signup/login actions.
4. Open login and signup. Both reuse the island-auth surface and the same
   `prediction-master-splash.webp` backdrop. The splash header does not link to
   Contests & winners or Prediction-Den. Opening the Den URL while signed out
   returns to welcome; signed-in Prediction-Den shows the social-floor stub
   (prediction fans hangout; no live messaging yet).
5. Sign in and open category selection. Confirm Crypto remains usable while
   Oil/Weather remain coming soon, and the catalog can surface up to fifteen
   enabled coins.
6. Verify keyboard focus, theme switching and signed-in redirection. Rebuild the
   Docker image after source edits; regenerate `dist/` with
   `python3 scripts/build-static.py` when validating the static export.

Static-hosting checks cover exported presentation only; account and game flows
require the Python API. Automated DOM tests do not replace these visual checks.
The TypeScript splash suite (`test/e2e/splash.spec.ts`) covers trademark, sky
coins, long-duration chips, shared auth backdrop and Den protection; run it
alongside the unit runner when validating splash changes.

## Coin prediction outlines

Run `node --test test/frontend/bootstrap.test.js` for marker-state regressions. Contest
predictions are grouped by the hour of their interval start, including settled
orders. The outer ring describes the hour displayed in the playfield, across all
coins; it does not disappear when a shorter interval ends or settles. Tests cover
Up, Down and mixed directions, exclusion of practice orders, new orders, settlement
retention, logout, hour rollover, historical navigation and synthetic preview.

In the rendered terminal, verify an outside green ring for Up, red for Down and a
split green/red ring when both directions were predicted in that hour. Selecting
a coin adds a separate inside white highlight in dark mode or black highlight in
light mode. The outer direction ring must remain visible while selected. Switch
coins, themes and hours; previous-hour marks should reappear only when that hour
is displayed. Check horizontal scrolling on mobile so the outside ring is not
clipped, and verify hover/focus do not hide the direction ring. Tooltips and
accessible labels should describe predictions in the displayed hour. Synthetic
preview must not show real prediction rings.

Test files are grouped in `test/backend`, `test/frontend`, and `test/scripts`; application sources live in `src/backend`, `src/frontend`, and `src/seeds`. Run the commands above from the repository root.

## Segment and benchmark maintenance checks

Use a disposable account to review one 60-minute prediction followed by a
15-minute prediction in a different interval; verify that each keeps its exact
opening benchmark. Provider tests mock data and cannot establish live recovery.
Force empty/malformed provider responses in tests and confirm bounded retries,
unchanged target minute, and no debit/order on failure. Cached reads must match
both product and minute; HTTP 404 must not enter the transient retry loop.

Check rendered cards at 1366×768 and phone widths of 390 and 320 pixels, in both
themes. Include open, completed, upcoming and pending-result intervals. Confirm
neutral benchmark text, green/red current prices, blue Open status, bold model
percentages, signed movement above the arrow, and visible controls without
horizontal overflow. Pending/upcoming cards omit unavailable rows. Disconnect
or pause the live feed and verify live movement clears while completed prices
remain. A standalone fixture validates layout only, not login, orders or live
provider behavior. Sphinx HTML still needs the documented optional dependency;
`python3 doc/conf.py` regenerates source reference pages without Sphinx.
