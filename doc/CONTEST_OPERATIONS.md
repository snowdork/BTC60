# Contest and sponsor operations

## Deploy and rules

Rule version: `daily-10k-active-hourly-presence-v8`.

- Signup day starts with **10,000 credits**. At 00:00 GMT the daily **10,000-credit**
  grant requires activity in the prior 24 hours; skip a day and the next day's daily
  bonus is withheld.
- Each GMT hour awards **10,000 credits** while the player is logged on and active.
  Placing a prediction also earns that hour's bonus. Keep playing, keep getting free
  credits.
- Settled payouts return to spendable credits and can be reused the same day.
- Unused credits do not carry past 00:00 GMT. The settlement worker runs end-of-day
  processing after midnight: account balances recompute for the new GMT day, closed
  contests finalize when settled, and `contest_day_resets` records the boundary.
- Public hourly and daily boards show the **top 10**.
- There is no per-prediction stake cap beyond the available balance.
- Hourly and daily scores are settled returns minus costs. Ties share first place.
- Daily winners are declared after 00:00 GMT once every entry for that day has settled.
- Missing benchmarks delay winners, with automatic retries. Late payouts count only toward their original hour/day.

Back up before deploying, then rebuild/restart. New predictions link to both hourly and daily contests. Historical records retain their original rule version. Run one app process against one database.

The history API uses `before` (exclusive Unix seconds) and optional `kind=hourly|daily`. Hourly pages return 24 periods; daily pages return 14.

## Sponsor strip

Set these environment variables, then recreate the container:

```dotenv
P60_SPONSOR_NAME=Your contracted sponsor
P60_SPONSOR_URL=https://sponsor.example.com/
P60_SPONSOR_MESSAGE=Today's sponsor
```

```bash
docker compose up -d
```

The strip renders on the welcome, category, terminal, history, and contest pages.
It is clearly labeled Advertisement, uses plain text and a validated HTTPS link,
and does not execute third-party scripts or refresh with market ticks. Missing
or invalid settings hide the strip. No sponsor is configured by default.
The link uses `sponsored noopener noreferrer`.

## Reserve a prize pool

Only configure valuable prizes after funding and eligibility/official terms are
ready. The CLI trusts a local operator's funding reference; it does not verify a
bank balance, call a provider, purchase a gift card, or send a notification.
Use the correct `PREDICT60_DB` when running outside Docker. No web admin endpoint
is exposed. Restrict shell/Docker access to trusted operators.

Choose an aligned future UTC timestamp. The following example uses a placeholder;
replace it with a real future timestamp and accurate provider/eligibility details:

```bash
docker compose exec app python3 scripts/contest-admin.py reserve \
  --period hourly --start FUTURE_UTC_TIMESTAMP \
  --kind gift_card --amount 2500 \
  --description 'USD gift card pool; replace with provider, region, eligibility and redemption terms' \
  --funding-reference 'Internal reserve reference'
```

Use `--period daily` for a GMT-day pool with an aligned `YYYY-MM-DDT00:00:00Z` start.
Gift cards are the only supported prize. Amounts are integer USD cents: 2500
means a $25 total pool. One pool can be reserved per contest, before it starts.

Tied first-place winners divide the pool evenly. Remaining cents go in ascending
account-ID order. No entries means the pool is unawarded.
