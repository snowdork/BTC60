"""Deployment-wide registration policy and shared runtime constants."""

SIGNUP_CODE_REQUIRED = False

# Contest credit grants (game points). Frontend copy should stay aligned.
DAILY_CREDITS = 10000
HOURLY_CREDITS = 10000

# Match /api/community: a signed-in heartbeat within this window counts as active.
ACTIVE_WINDOW_SECONDS = 300

# Public hourly/daily boards show the top ten ranks (ties may expand the winner set).
LEADERBOARD_LIMIT = 10

# Reject new bets in the final seconds of an open interval.
BETTING_CUTOFF_SECONDS = 5

# Session cookie Max-Age and DB expiry share this TTL.
SESSION_TTL_SECONDS = 604800

# Heartbeat cadence for last_seen_at refreshes on authenticated reads.
SESSION_HEARTBEAT_SECONDS = 15

# Auth attempt window and limit per client IP.
AUTH_RATE_WINDOW_SECONDS = 60
AUTH_RATE_LIMIT = 20

# SQLite connect busy timeout.
SQLITE_TIMEOUT_SECONDS = 15

# Provider HTTP timeouts (seconds).
COINBASE_CANDLE_TIMEOUT = 3
COINBASE_SPOT_TIMEOUT = 8
COINBASE_HISTORY_TIMEOUT = 8
HTTP_HANDLER_TIMEOUT = 30

COINBASE_USER_AGENT = 'Predict60-local-demo/1.0'
COINBASE_API_BASE = 'https://api.exchange.coinbase.com'

# Trailing volatility / history windows.
HISTORY_WINDOW_SECONDS = 86400
HISTORY_BATCH_SECONDS = 14400
HISTORY_CACHE_TTL_SECONDS = 600
HISTORY_DELTA_WINDOW_SECONDS = 300

# Account snapshot: keep all unsettled rows plus this many recent settled.
ACCOUNT_SETTLED_PREDICTION_LIMIT = 100

# Max enabled instruments per category (catalog policy mirrored in schema triggers).
MAX_ENABLED_INSTRUMENTS = 14
