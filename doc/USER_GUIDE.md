# Predict60 user guide

Predict60 is a crypto direction game using game coins, shown as **C$** in the
HUD. Tickets and results also call these coins credits; C$ 1 equals one credit.
C$ is a game unit, separate from the USD market price. Start with **Crypto**;
Oil and Weather are marked **Coming soon**. Prices and settlement benchmarks use
Coinbase minute candles. Credits cannot be purchased or redeemed for cash.

## Start and sign in

1. Open the address supplied by your administrator.
2. Choose **Sign up** for a new account or **Log in** for an existing one.
3. Register with a name, email, and matching 8–16-character passwords, or select
   a verified Google account and enter a display name.
4. Open **Crypto**, choose a coin and interval, and inspect the current play.

No organizer code is needed by default. If an administrator enables invite codes,
registration shows an additional code field. Registration has no account cap or
per-network signup limits.

A Google account with the same email as an existing password account must be
linked: sign in to the existing account, then complete the Google-link step.
Google-only accounts return using Google. Password registration checks email
format but does not verify mailbox ownership.

Signup day starts with **10,000 contest credits**. At 00:00 GMT the daily
**10,000-credit** grant requires activity in the prior 24 hours—skip a day and
the next day's daily bonus is withheld. Each GMT hour awards another
**10,000 credits** while you are logged on and active (a prediction also earns
that hour; hourly grants still work after a skipped day). Credits are shared
across all coins and intervals. Unused credits do not carry past 00:00 GMT.
Accounts and predictions belong to the installation where you registered; local
and VPS databases are separate. Refreshing or restarting the app preserves them
when its data volume is retained.

For a local installation, use the URL printed by
[local setup](../deploy/SETUP.md#local-testing) (default
`http://localhost:8085`). Local and VPS share that default port; starting one
Docker profile stops the other Predict60 containers first. Opening exported HTML
files alone cannot provide accounts, live orders, or settlement.

## Read the terminal

One integrated, pinned HUD contains the title bar, time intervals and coin
selector. The P60 mark has a red down arrow on the left and a green up arrow on
the right. The red and green dots along the top of the mark cycle with the
**PREDICT 60** caption: each letter and each top dot swaps between red and green
together, with neighbours holding the opposite colour. The bottom dots stay
alternating. The title bar groups that logo, one illuminated player/coin
readout, view controls, local/UTC clocks, and account menu. The mini readout
combines your name and C$ balance with a steady glow, without flashing. The player name displays at most ten
characters; hover it to see the full saved name. The **C$** balance is your
available contest balance and updates when predictions or settlements change it.
The clock sits immediately beside the player mini HUD on the left. Local time, using your browser timezone,
appears above UTC in the same font. Both follow current time even when you
browse a historical chart. Fixed-width digital digits update without a clock
icon, flip animations or layout shifts. The layout wraps into multiple rows
on smaller screens.

Use **Interval / Hour** in the HUD to choose your view. Choose a coin and a
5-, 15-, 30- or 60-minute play, or an Interval-only 4-, 12- or 24-hour play,
using the controls within the same pinned HUD. Interval clocks and coin icons
are the same size, centered in that pane, and evenly spaced. That shared size
shrinks as the screen gets smaller so the price graph keeps its space.
On wide screens they share one row; narrower screens place the timers above the
coins, and all seven timers stay on one line on a phone. The selected
timer has a bold, glowing full-circle ring; green/red rings mark intervals where
you have saved Up/Down predictions.
In Hour view, the selected coin's icon, USD price and hourly dollar/percentage
movement overlay the chart (no separate LIVE SPOT heading). Interval view uses
its combined HUD for live/closing and starting prices, without a second price pane. The former Current time /
Prediction cutoff legend below the coin controls has been removed; the graph's
time and cutoff markers still work. Open **Menu** for history, contests,
Prediction-Den, rules, account actions and navigation. The theme button switches
light/dark mode.

The default coins are BTC, ETH, SOL, XRP, DOGE, ADA, LTC, LINK, AVAX, and SUI.
Each coin tile shows its icon with the ticker beneath. Hover for the full coin
name; screen readers also announce it. If an image cannot load, its ticker
appears instead.

Each compact segment contains:

| Field | Meaning |
| --- | --- |
| Coin, interval, status | The instrument and exact UTC time you are inspecting. |
| Live price / Closing price | The current usable quote, or the confirmed close for a completed play. |
| Starting price | The exact opening benchmark used to determine the result. |
| Change from start | Actual price movement relative to that benchmark. |
| Up % / Down % | Model estimates for the interval outcome, separate from actual price movement. |
| Predict / Result / Details | Open the Predict pane for an open play, inspect its result, or view an upcoming play. |
| Countdown | Time until the interval opens or ends; betting closes five seconds before its end. |

The live/closing price is prominent; the starting price is smaller. Up is green,
Down is red, and Predict is highlighted. Saved prediction tags show the executed
side, credit amount, and execution percentage. Completed cards retain their date;
live and upcoming cards use a compact time display.
In Hour view, saved predictions use compact green `↑ 100 @ 74%` or red
`↓ 100 @ 74%` tags. Hover for the full amount, execution percentage, coin,
interval and settlement result/return. Each saved prediction has its own tag.
Completed Hour cards omit the countdown footer; their **COMPLETED** badge shows
that the interval has ended.

**Outcome estimates and purchase quotes are different values.** The Up/Down
percentages estimate outcomes from price, time and volatility. The Predict pane
shows the actual contract quote and possible return. Do not infer your execution
price from a displayed probability.

Price displays and countdowns update about once per second. **Loading…** or
**Data Not Available** means a usable current quote has not arrived. Available
history remains visible, while stale or incomplete data blocks new predictions.

## Interval and Hour views

**Interval** is the default. Its HUD starts with the selected duration clock,
then the coin icon and exact UTC range. It also contains Up/Down percentage buttons, prediction action,
prices, countdown and saved bets. There is no separate lower interval pane.
For a live play, one bold line reads `UTC range · Ends in … · Start $… · Now $…
· ±%`: the countdown, starting price, current price and actual percentage
movement sit beside the time, wrapping on smaller screens.

Each prediction on the interval has its own tag, green for Up and red for Down,
such as `↑ Up · 25.00 @ 62%`; predictions on both sides are never merged into a
single summary. A settled prediction keeps its tag and adds **Won** or **Lost**,
with the outline turning green for a win and red for a loss. Hover a tag, or focus it with the keyboard, to see its side,
stake, share price, shares, payout and profit if correct, starting price and
placement time. The **Last 10** strip under the graph lists your ten most recent
settled predictions, and **Active predictions** lists pending ones. Each chip
puts the interval clock and coin icon on the top row, and shows the up/down
percentage move in the chip. Hover or focus a Last 10 chip to open a details
card above it: date, side, stake, share price, shares, start and close, move, return,
profit, window, and placement time. Directly under those chips, a
**Last 50** row of small green and red dots shows the longer win/loss history,
oldest on the left and newest on the right.
Finished intervals show **COMPLETED** in green for an Up result or red for Down,
matching Hour view. Missing settlement candles show a neutral **PENDING** badge.
The completed result shows the winning direction and percentage change in green
or red. The starting price appears before the closing price, with a large
percentage and winning direction on the right (wrapping below on narrow screens).
The Up/Down buttons open the Predict pane with that direction selected; they
never place an order by themselves. The selected play’s price history appears below it.
Use the graph arrows to move by one interval; **Live** resumes the current
play. Changing duration or coin keeps the chosen view.

**Hour** shows one 60-minute, two 30-minute, four 15-minute, and twelve 5-minute
segments. The chart and card headers use the same duration clock, coin icon and
UTC range as Interval, without repeated ticker or duration text. Selecting Hour
clears previous duration/card highlights. Single-click a card to choose its exact
time without changing views. Select Interval to
inspect it, or double-click the card body to open it directly. Double-click the
Interval card body to return to Hour. Buttons retain their normal actions.

In Hour, the graph arrows move by UTC hour and **Live** returns to the
current hour. The rows appear in 60, 15, 30, and 5-minute order, all aligned to the
same hour. On narrow screens, the chart and all rows scroll together, with duration
labels pinned at the left; **Now**
finds the active five-minute card and **Select** chooses that duration. Past intervals are read-only, and
upcoming intervals have no opening benchmark until they start.

Both graphs have black backgrounds in either theme. Hour uses a white price
line; Interval uses its duration color: purple for 60 minutes, blue for 30, pink
for 15, and amber for 5. Green/red candles and the compact arrows beneath them
show completed minute movements. A current minute has an amber marker; missing
history stays unavailable. Minute candles are data resolution, not one-minute
tradable plays. Orange dashed markers indicate the five-second betting cutoff.

Recorded second-by-second prices survive coin navigation and page returns.
Minute backfills reconnect longer absences when history is available. Missing
history is never replaced with invented observations or settlement values.

## Make a prediction

1. Choose an open play with a fresh price and starting benchmark.
2. Use **Predict** to open the Predict pane, or tap **Up % / Down %** to preselect
   a direction. The pane header shows the interval clock, then the coin icon, beside
   **Predict**, with the UTC range beneath. Opening the pane never places an order.
3. Choose **Up** or **Down**. Until you enter an amount, the credits field
   flashes to prompt you.
4. Enter at least **1 credit**, or tap **1**, **10**, **100**, **1000** or **MAX**.
   Presets above your balance are hidden. **Shares available** shows your
   available balance (daily grant plus any unlocked hourly grants and settled
   winnings).
5. Check the contract quote, shares, cost, possible return and potential profit;
   they stay live as the market changes.
6. Press the green **PREDICT UP · 62%** or red **PREDICT DOWN · 38%** button
   (the percentage is the live estimate for your side) before the final five
   seconds. The order is placed immediately; there is no separate review step.
   Each placed prediction appears as its own green/red tag in the pane with its
   credits and share price. If the server rejects the order, the reason appears
   beneath the button and nothing is placed.

The server validates the current market again when you press the button. The
executed contract count and return can differ slightly from the quote shown. If a submission
times out, refresh your account/history before retrying an uncertain order;
network retries are not proof that a new order is needed.

For example, 10 credits at a quote of 0.70 credits buys about 14.285714 shares.
A win returns 14.29 credits; a loss returns zero. Winning payouts round upward
to the next hundredth of a credit. Settled returns can be reused the same day
within your available balance.

## Results and portfolio

The starting benchmark is the minute close immediately before the interval
begins. The closing benchmark is the minute close immediately before it ends.
**Up wins when closing is at least starting; Down wins when closing is lower.**
Missing exact candles leave the result pending until history can be recovered.

The terminal shows pending predictions. Open prediction history from the menu
or portfolio control to filter All/Pending/Wins/Losses and inspect cost, return
and profit/loss. A settled row shows the same prediction tag as the playfield,
green **Won** or red **Lost**, including the side, stake, and share price. Realized profit/loss and win rate use settled predictions only;
pending credit commitments are shown separately. **Historical points** are the
lifetime sum of every prediction stake. Placing a prediction adds that stake.
Settlement does not reduce the total. It appears under the balance and on the
portfolio, and a server restart keeps the saved tally.

Account pages check settlement every 15 seconds while visible, and the server
worker retries every 30 seconds. Restarting the app retries overdue predictions.
Use **Refresh settlements** for another check. Missing market data can delay a
result; it does not turn a pending prediction into a loss.

## Contests

Signup day starts with 10,000 credits. At 00:00 GMT the daily 10,000-credit
grant requires activity in the prior 24 hours. Stay logged on and active to earn
each hour's 10,000-credit bonus (a prediction also earns that hour). Skipping an
entire day forfeits the next day's daily grant (hourly grants still work).
Unused credits do not carry past 00:00 GMT. Late payouts return to the shared
daily pool. Contest scores reflect settled net profit/loss; pending entries keep
a period provisional. Public boards show the top 10. Hourly and daily winners
appear only after all of that period's entries settle, and equal scores share the
same rank.

The terminal's previous-hour summary and contest pages show your standing.
Contests & winners opens on the Hour tab as soon as your session is ready. All time, Today, Yesterday, History, Prizes and Rules are the other tabs. A link to the 24-hour pulse opens History.
**All Time Points** lists the top 10 players by the lifetime sum of stakes placed, and shows your rank.
**Return to Play** in the header goes back to the prediction screen.
Any configured gift-card prize remains subject to organizer review; automated
external prize delivery is not implemented.

## Prediction-Den

Predict60 is a social site for prediction fans. **Prediction-Den** is the
community floor — rooms for desk chatter, coin calls, long plays and contest
night. Open it from the terminal menu, contests or portfolio. Live chat
is not open yet; the page is a signed-in stub and does not send or store
messages. Guests are sent back to welcome.

## Change your password

While signed in, choose **Change password**, enter your current password, and
confirm a new 8–16-character password. Show/Hide controls let you inspect the
entry. Success keeps the current session and revokes other sessions. An incorrect
current password leaves credentials unchanged. Google-only users should continue
using Google; forgotten-password recovery is not currently available.

Use **Log out** to end the current session. If another tab already ended it,
logout still returns to the welcome page.

## Laptop and phone displays

Cards place prices and prediction controls together when space allows and stack
them on narrow screens. Interactive controls retain at least 44-pixel touch
sizes. Coin controls wrap to fit. Hour keeps all twelve five-minute cards on the
same time scale as the 60, 15, and 30-minute rows. When the screen is too narrow,
the chart and rows scroll horizontally together to preserve that alignment.

Use the sun/moon control to switch themes. The menu contains market navigation,
prediction history, contest results, logout and phone rotation controls. Graphs
retain their black backgrounds. For a small phone, horizontal card scrolling and
rotation are available without changing your selected coin or prediction.

## History and display controls

Historical cards include dates to distinguish hours across midnight. Switching
coins retains the viewed hour. Use Live before making a new
prediction. A completed card's Result action remains available when the live
feed disconnects; an open play requires fresh data before Predict is enabled.

## Troubleshooting

| Symptom | Next step |
| --- | --- |
| Invalid request origin | Use the configured address exactly, including http/https and port. For localhost signup/login, ask the administrator to allow `http://localhost:8085` and recreate the app container; see [Docker origin configuration](../deploy/DOCKER.md). |
| Organizer code requested | This installation enabled invite codes. Obtain its code from the organizer. |
| Signup is currently unavailable | Ask the administrator to check the optional invite-code configuration for this deployment. |
| Price unavailable, stale or disconnected | Wait for automatic retries and a fresh quote. Check your connection if it persists. |
| Starting benchmark unavailable / awaiting settlement | Exact minute history is missing; the server retries. Logging out or creating a new account does not repair provider data. |
| Too late to place | Choose a currently open interval and review a new prediction. |
| Insufficient credits | Reduce the stake or wait for settled returns or the next hourly presence grant. |
| Uncertain submission after a timeout | Refresh history and inspect saved predictions before trying again. |
| Site unavailable after maintenance | Wait for the app to return, then refresh. Contact the administrator if it persists. |

Administrators: use [setup](../deploy/SETUP.md) and
[database maintenance](DATABASE_MAINTENANCE.md). A database reset removes accounts
and game history; normal upgrades use migrations and retain existing data.
