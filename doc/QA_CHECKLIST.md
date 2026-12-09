# Test engineer release checklist

Use this checklist with the [test commands and coverage map](TEST_GUIDE.md).
The [player guide](USER_GUIDE.md) describes the intended experience; the
[design notes](DESIGN.md) describe state, data and transaction invariants.
Record actual results in a dated report, including unperformed checks.

## 1. Establish the target

| Target | Settings | Data | Expected use |
| --- | --- | --- | --- |
| Local Python | Current environment; optional `.env.local` signup fallback | Checkout `data/p60.sqlite3` or explicit DB override | Fast debugging and isolated HTTP fixtures |
| Local Docker | `.env.local`; URL printed by setup | `p60-local-data` | Disposable integration and persistence checks |
| VPS Docker | `.env`; production HTTPS domain and loopback port | Compose `p60-data` | Deployment smoke checks and monitored runtime |

Run `scripts/setup-local.sh --check` and `scripts/setup-vps.sh --check` for
saved-file validation. A successful check does not establish daemon access,
port availability, DNS, TLS, Google authorization or provider connectivity.
Do not infer the profile from the browser port alone: inspect its container and
volume. Keep local and VPS ports distinct when both are running.

Record branch, commit, modified files, Python/Node versions, timezone,
selected profile, and whether providers/accounts are fixtures. Never attach
environment files, signup codes, Google tokens, or database backups to a report.

## 2. Run automated regressions

Use the project virtual environment, installed documentation dependencies, and
[primary Python Playwright setup](TEST_GUIDE.md#python-playwright-browser-tests):

```bash
.venv/bin/python scripts/run_tests.py
.venv/bin/python -m pytest test/e2e_python --junitxml=test-results/e2e_python/results.xml
node scripts/benchmark-market-model.cjs
node scripts/benchmark-coin-format.cjs
python3 scripts/build-static.py
git diff --check
```

Expected: all executed suites pass; any skip has a recorded reason. If the
Google verifier suite skips, install the project requirements and repeat it.
If loopback sockets are restricted, distinguish that environment error from an
assertion failure; repeat the affected temporary fixtures where sockets work.

Python Playwright is the primary browser suite: expect 64 checks across desktop
and mobile, with no automatic retries. Preserve its JUnit report and any failure
artifacts under `test-results/e2e_python/`. The
[TypeScript account suite](TEST_GUIDE.md#typescript-playwright-backup) is an
optional backup for troubleshooting or comparison; it does not cover terminal
navigation. Run it separately when needed and record its result separately.

For an assertion-level Node report, use a separate process for each test file:
`node --test --test-isolation=none --test-reporter=tap FILE`. Count assertions
and files separately. Preserve raw logs, not just the final pass label.

## 3. Registration and session acceptance

Use disposable databases/accounts for registration and abuse cases.

| Case | Expected result |
| --- | --- |
| Default password signup | No organizer-code field; matching 8–16-character passwords create one account. |
| Default Google signup | Verified identity and display name create an account; no code is requested. |
| Optional code gate | With `SIGNUP_CODE_REQUIRED=True`, both methods require the correct server-side code. Missing configuration fails closed. |
| Removed account cap | Password and Google signup work beyond 100 accounts, including concurrent requests. |
| Removed network budgets | Old signup-event records and more than three registrations or ten attempts do not activate the removed hourly/daily signup budgets. General authentication throttling still applies. |
| Bot trap | A nonempty hidden website field creates no account; Google verification is not attempted for that trap. |
| IP trust | Untrusted forwarding headers cannot choose another IP for general authentication throttling. |
| Sessions | Logout clears state; an older response cannot sign the user back in. Password changes revoke other sessions. |

General authentication throttling does not establish identity. Password-email
ownership is not verified; do not claim this as a
CAPTCHA, email-confirmation or one-person-per-account guarantee.

## 4. Segment and chart acceptance

Check 1366×768, 390×844 and 320×720 in both themes. Record the browser and
whether the data is mocked. Use current, completed, pending and upcoming plays.

- The title, duration controls and coin selector stay pinned together as one
  HUD while scrolling. It groups player, C$ balance, UTC clock and view/menu
  controls. Names show at most ten characters, with a full-name tooltip. Clock
  stays beside the player panel; fixed-width digital digits follow wall time across
  midnight and historical views without a clock icon, flip animations or layout shifts. The C$ amount equals the current
  contest wallet, not a separate currency balance.
- Hour shows the selected coin price at the graph's top-left. Interval combines
  its prices and actions in a HUD headed by duration clock, coin icon, UTC range.
  Changing duration updates the clock number and color. Coin buttons use larger
  icons with names in tooltips/accessibility labels and ticker fallback on image
  failure. Coin/duration controls stay above the graph.
- Hour chart/card headers use duration clock, coin icon and UTC range without
  repeated ticker/duration text. Interval groups live/starting prices and actual
  percentage movement in one block; its countdown is beside the range (wrapping
  beneath it on phones), with no separate movement/countdown footer row.
- The segment shows coin, UTC range, status, live/closing price, starting price,
  actual movement, Up/Down estimates, relevant action and countdown. Prices use
  USD; stakes and payouts use credits. Probabilities and execution prices remain
  distinct. Missing prices are placeholders, never zero or fabricated values.
- Controls fit without page-level overflow. Narrow cards stack prices/actions;
  all prediction controls retain at least 44-pixel touch height. Hour rows appear
  in 60, 15, 30, 5 order on one axis, including all twelve five-minute cards.
  Narrow screens scroll the chart and rows together; duration labels stay pinned
  and Now reveals the current segment. Historical cards retain dates across midnight.
- Up/Down shortcuts preselect a side and open the Predict pane. They do not place
  orders; only the pane's `PREDICT UP · N%` / `PREDICT DOWN · N%` button does.
  Choosing a side with no amount flashes only the credits field.
  Main Predict and both shortcuts disable on stale/disconnected/paused feeds,
  unavailable benchmarks, or the five-second cutoff. Read-only Result/Details
  remain usable.
- Single-click selection keeps the view; card-body double-click switches it.
  Buttons do not trigger that shortcut. Hour clears old highlights; Interval
  opens the exact selected absolute start, including across midnight.
- Quotes arriving between second ticks do not retract the playhead. Returning
  to a coin/page preserves its observed trail. Valid minute backfills reconnect
  gaps; unavailable history and incomplete candles remain unconfirmed. Short
  Interval selections (5/15/30/60) should show ~5s or ~10s history behind the
  1s live tip, not minute-only steps; long plays and Hour may keep minute candles.
- Long plays (4h/12h/24h) force Interval, lock Hour, and stay Predict-ready when
  feed readiness passes. The HUD Last-6 strip reflects settled contest results.
- Changing data updates the UI, while an identical update causes no detail-view
  DOM mutations. Replacing account data updates saved prediction tags; logout
  clears them. Each open prediction has its own Interval HUD tag with hover
  details; opposite sides never collapse into a Mixed summary. Short durations, long Interval plays and minute/hour rollovers
  remain correct.
- Stable header ticks do not rescan settled history or rewrite duration labels.
  Account events, replaced snapshots, interval starts/ends and backwards clock
  changes refresh prediction markers. Reused number formatters preserve every
  supported precision and invalid-value placeholder.

## 5. Orders, settlement and performance

Use mocked provider fixtures for deterministic cutoff, outage and retry cases.
Use a separate end-to-end check for live provider and public HTTPS behavior.

- Predict Now accepts any stake of at least 1 credit within the available balance
  (daily 10k plus unlocked hourly grants). Replaying the same request ID does
  not create/spend twice. A late, stale or invalid order has no wallet effect.
  Inspect authoritative saved execution terms.
- Exact preceding-minute closes determine outcomes; ties resolve Up. Missing
  benchmarks leave orders pending and retryable. Winning payouts credit once.
- Same-day returns can be reused. At 00:00 GMT the daily 10,000-credit grant
  requires activity in the prior 24 hours; a skipped day forfeits that grant while
  hourly presence grants still work. A logged-on active session (or a prediction)
  awards each GMT hour's 10,000. Confirm hourly congrats and settlement win/lose
  splashes. Public boards show the top 10. Final ranks/prizes wait for every
  entry, and equal scores share ranks.
- Idle settlement and contests awaiting benchmarks do not acquire SQLite's
  writer lock. A closed empty contest still finalizes. Provider work happens
  outside writer transactions. Concurrency/overload slots remain bounded.
- Record chart benchmark inputs, medians and equality with an earlier version.
  Use operation-count regressions for CI; machine-dependent timings alone are
  not pass/fail gates or evidence of VPS capacity.

For VPS load evaluation, measure public HTTP p50/p95 latency, 503 rate, CPU/RSS,
open file descriptors, SQLite contention, provider failures and settlement lag.
Retain one app process and measure before changing `P60_MAX_REQUESTS`.

## 6. Disposable runtime and release checks

On an isolated local deployment, test startup, restart, persistence, deliberate
stop and a backup/restore round trip. Preserve the selected profile and volume
in the report. A backup is not proven until it has been restored into separate
test storage and its account/prediction data checked.

`restart-docker.sh` defaults to restarting the existing container with its current
image and environment. `--recreate` builds first, then replaces the selected app
and checks health; a failed build leaves it running. A missing container requires
`--recreate`. Before starting, both paths stop every Predict60 Docker container
so local and VPS can share host port 8085. Setup `--start` and
`deploy/start-docker.sh` explicitly recreate. Verify both local and VPS paths
with mocks before any real lifecycle check.

The profile reset commands require explicit `--confirm-reset` and permanently
empty the selected database's game/account state after saving a safety backup.
They retain catalog defaults and restart only after success. Test image fallback,
missing image and maintenance failure with mocks or disposable containers.
Use [database procedures](DATABASE_MAINTENANCE.md), never production storage for
reset/recovery experiments.

For a deployment smoke check, confirm the intended image/profile, container
health, public HTTPS, existing-user login, current prices and one controlled
prediction/settlement cycle. A health check alone does not prove Google login,
market-data availability, production throughput or correct public proxy routing.

## 7. Write the handoff

Include commands and logs, assertion/file totals, failures and skips, fixture
versus live coverage, browser sizes/themes, performance baseline/dataset, and
checks still outstanding. Include the image identifier for Docker verification
and the rollback backup location in a private operations record. Link the
player/design guides when behavior changed; do not label a deployment verified
when only unit or offline browser fixtures ran.
