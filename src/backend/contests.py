"""UTC points contests, deterministic rankings, prize records, and sponsor configuration."""
import os
import time
from urllib.parse import urlsplit

import CONST

DAILY_CREDITS = CONST.DAILY_CREDITS
HOURLY_CREDITS = CONST.HOURLY_CREDITS
RULE_VERSION = 'daily-10k-active-hourly-presence-v8'
ACTIVE_WINDOW_SECONDS = CONST.ACTIVE_WINDOW_SECONDS
LEADERBOARD_LIMIT = CONST.LEADERBOARD_LIMIT


def day_start(seconds):
    """Align a Unix timestamp to the enclosing GMT day."""
    return int(seconds) // 86400 * 86400


def hour_start(seconds):
    """Align a Unix timestamp to the enclosing GMT hour."""
    return int(seconds) // 3600 * 3600


def initialize(conn):
    """Create contest tables without importing historical practice predictions."""
    conn.executescript('''
    CREATE TABLE IF NOT EXISTS contests (
      id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('hourly','daily')),
      starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL,
      rule_version TEXT NOT NULL, finalized_at INTEGER,
      UNIQUE(kind,starts_at));
    CREATE TABLE IF NOT EXISTS contest_entries (
      prediction_id TEXT PRIMARY KEY REFERENCES predictions(id),
      daily_id INTEGER REFERENCES contests(id),
      hourly_id INTEGER NOT NULL REFERENCES contests(id));
    CREATE INDEX IF NOT EXISTS contest_entries_daily ON contest_entries(daily_id);
    CREATE INDEX IF NOT EXISTS contest_entries_hourly ON contest_entries(hourly_id);
    CREATE TABLE IF NOT EXISTS contest_results (
      contest_id INTEGER NOT NULL REFERENCES contests(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      rank INTEGER NOT NULL, score_cents INTEGER NOT NULL, predictions INTEGER NOT NULL,
      PRIMARY KEY(contest_id,user_id));
    CREATE INDEX IF NOT EXISTS contests_recent ON contests(starts_at DESC,kind);
    CREATE INDEX IF NOT EXISTS contests_pending ON contests(ends_at,id) WHERE finalized_at IS NULL;
    CREATE INDEX IF NOT EXISTS contest_results_rank ON contest_results(contest_id,rank,user_id);
    CREATE TABLE IF NOT EXISTS contest_prize_plans (
      contest_id INTEGER NOT NULL REFERENCES contests(id),
      kind TEXT NOT NULL CHECK(kind='gift_card'),
      amount INTEGER NOT NULL CHECK(amount>0), description TEXT NOT NULL,
      funding_reference TEXT NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY(contest_id,kind));
    CREATE TABLE IF NOT EXISTS contest_prizes (
      id INTEGER PRIMARY KEY, contest_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK(kind='gift_card'),
      amount INTEGER NOT NULL CHECK(amount>0), description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'review' CHECK(status IN ('review','approved','fulfilled','rejected')),
      delivery_reference TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL,
      UNIQUE(contest_id,user_id,kind),
      FOREIGN KEY(contest_id,user_id) REFERENCES contest_results(contest_id,user_id));
    CREATE INDEX IF NOT EXISTS contest_prizes_user ON contest_prizes(user_id,id DESC);
    CREATE TABLE IF NOT EXISTS contest_prize_events (
      id INTEGER PRIMARY KEY, prize_id INTEGER NOT NULL REFERENCES contest_prizes(id),
      old_status TEXT NOT NULL, new_status TEXT NOT NULL, note TEXT NOT NULL,
      created_at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS gift_card_plans_only BEFORE INSERT ON contest_prize_plans
    WHEN NEW.kind!='gift_card'
    BEGIN SELECT RAISE(ABORT,'Only gift-card prizes are supported'); END;
    CREATE TRIGGER IF NOT EXISTS gift_card_awards_only BEFORE INSERT ON contest_prizes
    WHEN NEW.kind!='gift_card'
    BEGIN SELECT RAISE(ABORT,'Only gift-card prizes are supported'); END;
    CREATE TRIGGER IF NOT EXISTS gift_card_plan_kind_only BEFORE UPDATE OF kind ON contest_prize_plans
    WHEN NEW.kind!='gift_card'
    BEGIN SELECT RAISE(ABORT,'Only gift-card prizes are supported'); END;
    CREATE TRIGGER IF NOT EXISTS gift_card_award_kind_only BEFORE UPDATE OF kind ON contest_prizes
    WHEN NEW.kind!='gift_card'
    BEGIN SELECT RAISE(ABORT,'Only gift-card prizes are supported'); END;
    CREATE TABLE IF NOT EXISTS contest_hour_grants (
      user_id INTEGER NOT NULL REFERENCES users(id),
      starts_at INTEGER NOT NULL CHECK(starts_at>=0 AND starts_at%3600=0),
      source TEXT NOT NULL CHECK(source IN ('presence','play')),
      credits INTEGER NOT NULL DEFAULT 10000 CHECK(credits>0),
      created_at INTEGER NOT NULL,
      PRIMARY KEY(user_id,starts_at));
    CREATE INDEX IF NOT EXISTS contest_hour_grants_starts ON contest_hour_grants(starts_at);
    CREATE TABLE IF NOT EXISTS contest_day_grants (
      user_id INTEGER NOT NULL REFERENCES users(id),
      starts_at INTEGER NOT NULL CHECK(starts_at>=0 AND starts_at%86400=0),
      source TEXT NOT NULL CHECK(source IN ('signup','activity')),
      credits INTEGER NOT NULL DEFAULT 10000 CHECK(credits>0),
      created_at INTEGER NOT NULL,
      PRIMARY KEY(user_id,starts_at));
    CREATE INDEX IF NOT EXISTS contest_day_grants_starts ON contest_day_grants(starts_at);
    CREATE TABLE IF NOT EXISTS contest_day_resets (
      starts_at INTEGER PRIMARY KEY CHECK(starts_at>=0 AND starts_at%86400=0),
      processed_at INTEGER NOT NULL,
      daily_contest_id INTEGER REFERENCES contests(id),
      finalized INTEGER NOT NULL DEFAULT 0 CHECK(finalized IN (0,1)),
      participants INTEGER NOT NULL DEFAULT 0);
    ''')

    # Older installations require daily_id. Preserve their links while allowing
    # nullable daily_id for pre-v5 hourly-only rows; new entries always set both.
    if any(row[1] == 'daily_id' and row[3] for row in conn.execute('PRAGMA table_info(contest_entries)')):
        conn.executescript("""
        BEGIN IMMEDIATE;
        CREATE TABLE contest_entries_migration (
          prediction_id TEXT PRIMARY KEY REFERENCES predictions(id),
          daily_id INTEGER REFERENCES contests(id),
          hourly_id INTEGER NOT NULL REFERENCES contests(id));
        INSERT INTO contest_entries_migration SELECT * FROM contest_entries;
        DROP TABLE contest_entries;
        ALTER TABLE contest_entries_migration RENAME TO contest_entries;
        CREATE INDEX contest_entries_daily ON contest_entries(daily_id);
        CREATE INDEX contest_entries_hourly ON contest_entries(hourly_id);
        COMMIT;
        """)
    # v4 wrote hourly-only rows with daily_id NULL. Attach each to its GMT day so
    # wallet math and daily standings count pre-upgrade spend on the cutover day.
    _backfill_daily_ids(conn)


def _backfill_daily_ids(conn):
    """Link pre-v5 hourly-only contest entries to their GMT-day contest."""
    rows = conn.execute("""
      SELECT e.prediction_id, h.starts_at
      FROM contest_entries e
      JOIN contests h ON h.id=e.hourly_id
      WHERE e.daily_id IS NULL AND h.kind='hourly'
      """).fetchall()
    if not rows:
        return
    for prediction_id, hour_start_at in rows:
        daily = ensure_period(conn, 'daily', day_start(hour_start_at))
        conn.execute('UPDATE contest_entries SET daily_id=? WHERE prediction_id=? AND daily_id IS NULL',
                     (daily['id'], prediction_id))


def ensure_period(conn, kind, starts_at):
    """Create or find an aligned UTC period and return its row."""
    duration = 3600 if kind == 'hourly' else 86400 if kind == 'daily' else 0
    if not duration or starts_at % duration:
        raise ValueError('Choose an aligned GMT hourly or daily start.')
    existing = conn.execute('SELECT * FROM contests WHERE kind=? AND starts_at=?', (kind, starts_at)).fetchone()
    if existing is not None:
        return existing
    conn.execute('INSERT OR IGNORE INTO contests(kind,starts_at,ends_at,rule_version) VALUES(?,?,?,?)',
                 (kind, starts_at, starts_at + duration, RULE_VERSION))
    return conn.execute('SELECT * FROM contests WHERE kind=? AND starts_at=?', (kind, starts_at)).fetchone()


def _day_totals(conn, user_id, day):
    """Sum spent, returned, net, and pending for the caller's GMT-day entries."""
    return conn.execute("""SELECT COALESCE(SUM(p.cost_cents),0) AS spent,
      COALESCE(SUM(s.payout_cents),0) AS returned,
      COALESCE(SUM(CASE WHEN s.prediction_id IS NOT NULL THEN s.payout_cents-p.cost_cents ELSE 0 END),0) AS net,
      COALESCE(SUM(CASE WHEN s.prediction_id IS NULL THEN 1 ELSE 0 END),0) AS pending
      FROM contest_entries e JOIN contests d ON d.id=e.daily_id
      JOIN predictions p ON p.id=e.prediction_id LEFT JOIN settlements s ON s.prediction_id=p.id
      WHERE d.kind='daily' AND d.starts_at=? AND p.user_id=?""", (day, user_id)).fetchone()


def _hour_totals(conn, user_id, hour):
    """Sum spent and returned for one GMT hour's contest entries."""
    return conn.execute("""SELECT COALESCE(SUM(p.cost_cents),0) AS spent,
      COALESCE(SUM(s.payout_cents),0) AS returned
      FROM contest_entries e JOIN contests h ON h.id=e.hourly_id
      JOIN predictions p ON p.id=e.prediction_id LEFT JOIN settlements s ON s.prediction_id=p.id
      WHERE h.kind='hourly' AND h.starts_at=? AND p.user_id=?""", (hour, user_id)).fetchone()


def _hour_had_activity(conn, user_id, hour):
    """True when the user placed at least one contest prediction in the GMT hour."""
    return conn.execute("""SELECT 1 FROM contest_entries e
      JOIN contests h ON h.id=e.hourly_id
      JOIN predictions p ON p.id=e.prediction_id
      WHERE h.kind='hourly' AND h.starts_at=? AND p.user_id=? LIMIT 1""",
                        (hour, user_id)).fetchone() is not None


def _played_hours(conn, user_id, day):
    """Return GMT hours today where the user already placed at least one prediction."""
    rows = conn.execute("""SELECT DISTINCT h.starts_at AS hour
      FROM contest_entries e JOIN contests d ON d.id=e.daily_id
      JOIN contests h ON h.id=e.hourly_id
      JOIN predictions p ON p.id=e.prediction_id
      WHERE d.kind='daily' AND d.starts_at=? AND p.user_id=?""", (day, user_id)).fetchall()
    return {row['hour'] for row in rows}


def _day_had_activity(conn, user_id, day):
    """True when the user placed at least one contest prediction in the GMT day."""
    return conn.execute("""SELECT 1 FROM contest_entries e
      JOIN contests d ON d.id=e.daily_id
      JOIN predictions p ON p.id=e.prediction_id
      WHERE d.kind='daily' AND d.starts_at=? AND p.user_id=? LIMIT 1""",
                        (day, user_id)).fetchone() is not None


def _signup_day(conn, user_id):
    """GMT day that contains the account's created_at timestamp."""
    row = conn.execute('SELECT created_at FROM users WHERE id=?', (user_id,)).fetchone()
    return day_start(row['created_at']) if row is not None else None


def _session_active_in(conn, user_id, start, end=None):
    """True when any session heartbeat falls in ``[start, end)`` (or at/after ``start``)."""
    if end is None:
        return conn.execute(
            'SELECT 1 FROM sessions WHERE user_id=? AND last_seen_at>=? LIMIT 1',
            (user_id, start)).fetchone() is not None
    return conn.execute(
        'SELECT 1 FROM sessions WHERE user_id=? AND last_seen_at>=? AND last_seen_at<? LIMIT 1',
        (user_id, start, end)).fetchone() is not None


def _daily_bonus_eligible(conn, user_id, day):
    """Daily 10k at 00:00 GMT: signup day, or any activity in the prior 24 hours."""
    if _signup_day(conn, user_id) == day:
        return True
    prior = day - 86400
    return _day_had_activity(conn, user_id, prior) or _session_active_in(conn, user_id, prior, day)


def note_day_grant(conn, user_id, day, now=None, source='activity'):
    """Persist the GMT-day 10k grant when eligible; return True when newly awarded."""
    now = int(time.time()) if now is None else int(now)
    if day != day_start(day):
        raise ValueError('Choose an aligned GMT day start.')
    if source not in ('signup', 'activity'):
        raise ValueError('Choose signup or activity for the daily grant source.')
    if not _daily_bonus_eligible(conn, user_id, day):
        return False
    if source == 'activity' and _signup_day(conn, user_id) == day:
        source = 'signup'
    cursor = conn.execute(
        'INSERT OR IGNORE INTO contest_day_grants(user_id,starts_at,source,credits,created_at) VALUES(?,?,?,?,?)',
        (user_id, day, source, DAILY_CREDITS, now))
    return cursor.rowcount > 0


def note_hour_grant(conn, user_id, hour, now=None, source='presence'):
    """Persist this GMT hour's 10k grant; return True when newly awarded."""
    now = int(time.time()) if now is None else int(now)
    if hour != hour_start(hour):
        raise ValueError('Choose an aligned GMT hour start.')
    if source not in ('presence', 'play'):
        raise ValueError('Choose presence or play for the hourly grant source.')
    cursor = conn.execute(
        'INSERT OR IGNORE INTO contest_hour_grants(user_id,starts_at,source,credits,created_at) VALUES(?,?,?,?,?)',
        (user_id, hour, source, HOURLY_CREDITS, now))
    return cursor.rowcount > 0


def _granted_hours(conn, user_id, day, hour):
    """Return persisted hourly grant starts in ``[day, hour]``."""
    rows = conn.execute(
        'SELECT starts_at FROM contest_hour_grants WHERE user_id=? AND starts_at>=? AND starts_at<=?',
        (user_id, day, hour)).fetchall()
    return {row['starts_at'] for row in rows}


def _hour_earns_grant(conn, user_id, cursor, granted):
    """Hourly 10k when presence was recorded or the player kept playing that hour."""
    return cursor in granted or _hour_had_activity(conn, user_id, cursor)


def _day_hour_ledger(conn, user_id, day, hour):
    """Batch per-hour spent/returned/play counts for ``[day, hour]`` in one query."""
    rows = conn.execute("""SELECT h.starts_at AS hour,
      COALESCE(SUM(p.cost_cents),0) AS spent,
      COALESCE(SUM(s.payout_cents),0) AS returned,
      COUNT(p.id) AS plays
      FROM contest_entries e
      JOIN contests h ON h.id=e.hourly_id
      JOIN predictions p ON p.id=e.prediction_id
      LEFT JOIN settlements s ON s.prediction_id=p.id
      WHERE h.kind='hourly' AND h.starts_at>=? AND h.starts_at<=? AND p.user_id=?
      GROUP BY h.starts_at""", (day, hour, user_id)).fetchall()
    return {row['hour']: row for row in rows}


def _wallet_state(conn, user_id, day, hour):
    """Simulate daily 10k + one 10k grant for each active GMT hour through ``hour``.

    Daily 10k applies once when eligible. Each GMT hour adds at most 10k when the
    player was logged-on/active (persisted presence grant) or placed a prediction.
    Keep playing → keep getting free credits; unused credits do not carry past 00:00 GMT.
    """
    daily_eligible = _daily_bonus_eligible(conn, user_id, day)
    daily_cents = DAILY_CREDITS * 100 if daily_eligible else 0
    hourly_cents = HOURLY_CREDITS * 100
    remaining = daily_cents
    grant_cents = daily_cents
    awarded = []
    granted = _granted_hours(conn, user_id, day, hour)
    ledger = _day_hour_ledger(conn, user_id, day, hour)
    cursor = day
    while cursor <= hour:
        row = ledger.get(cursor)
        if cursor in granted or (row is not None and row['plays'] > 0):
            remaining += hourly_cents
            grant_cents += hourly_cents
            awarded.append(cursor)
        spent = row['spent'] if row is not None else 0
        returned = row['returned'] if row is not None else 0
        remaining = remaining - spent + returned
        cursor += 3600
    return {
        'daily_eligible': daily_eligible,
        'daily_cents': daily_cents,
        'grant_cents': grant_cents,
        'remaining_cents': max(0, remaining),
        'awarded_hours': awarded,
        'hour_granted': hour in awarded,
        'hour_bonus_pending': hour not in awarded,
    }


def enter(conn, prediction_id, user_id, coin, starts_at, ends_at, cost_cents, placed_at=None):
    """Reserve credits under daily + active-hour 10k grant rules.

    Daily 10k: signup day, or activity in the prior 24 hours.
    Hourly 10k: logged-on presence at/after the hour, or placing a prediction this hour.
    Multi-hour Interval plays (4h/12h/24h) must stay inside one GMT day and attribute
    spend/grants to the GMT hour when the play is placed (bets open mid-interval).
    """
    if not isinstance(starts_at, int) or not isinstance(ends_at, int) or not starts_at < ends_at:
        raise ValueError('Invalid prediction window.')
    if ends_at - starts_at > 86400:
        raise ValueError('Contest predictions must fit within one GMT day.')
    day = day_start(starts_at)
    if day_start(ends_at - 1) != day:
        raise ValueError('Contest predictions must fit within one GMT day.')
    placed_at = starts_at if placed_at is None else int(placed_at)
    if not starts_at <= placed_at < ends_at:
        raise ValueError('Invalid prediction window.')
    hour = hour_start(placed_at)
    daily = ensure_period(conn, 'daily', day)
    hourly = ensure_period(conn, 'hourly', hour)
    if daily['finalized_at'] is not None or hourly['finalized_at'] is not None:
        raise ValueError('This contest is finalized.')
    # Keep playing: the first prediction this hour earns the hourly 10k before debit.
    note_day_grant(conn, user_id, day, placed_at)
    note_hour_grant(conn, user_id, hour, placed_at, source='play')
    state = _wallet_state(conn, user_id, day, hour)
    if cost_cents > state['remaining_cents']:
        raise ValueError('Contest balance exhausted. Wait for settled winnings, the next hourly bonus while you stay active, or earn tomorrow\'s daily grant by staying active today.')
    conn.execute('INSERT INTO contest_entries VALUES(?,?,?)', (prediction_id, daily['id'], hourly['id']))


def standings(conn, contest):
    """Return ranked settled net scores with pending counts; ties share a rank."""
    if contest['finalized_at'] is not None:
        return [dict(row) for row in conn.execute('SELECT r.user_id,u.name,r.rank,r.score_cents,r.predictions,0 AS pending FROM contest_results r JOIN users u ON u.id=r.user_id WHERE contest_id=? ORDER BY rank,user_id', (contest['id'],))]
    column = 'hourly_id' if contest['kind'] == 'hourly' else 'daily_id'
    rows = [dict(row) for row in conn.execute(f'''SELECT p.user_id,u.name,COUNT(*) AS predictions,
      SUM(CASE WHEN s.prediction_id IS NULL THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN s.prediction_id IS NULL THEN 0 ELSE s.payout_cents-p.cost_cents END) AS score_cents
      FROM contest_entries e JOIN predictions p ON p.id=e.prediction_id
      JOIN users u ON u.id=p.user_id LEFT JOIN settlements s ON s.prediction_id=p.id
      WHERE e.{column}=? GROUP BY p.user_id ORDER BY score_cents DESC,p.user_id''', (contest['id'],))]
    rank, previous = 0, None
    for index, row in enumerate(rows, 1):
        if row['score_cents'] != previous:
            rank = index
        row['rank'] = rank
        previous = row['score_cents']
    return rows


def ready_to_finalize(conn, now=None):
    """Find a closed hourly or daily contest with no pending entries without taking SQLite's writer lock."""
    now = int(time.time()) if now is None else now
    return conn.execute("""SELECT 1 FROM contests c
      WHERE c.kind IN ('hourly','daily') AND c.ends_at<=? AND c.finalized_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM contest_entries e LEFT JOIN settlements s ON s.prediction_id=e.prediction_id
        WHERE ((c.kind='hourly' AND e.hourly_id=c.id) OR (c.kind='daily' AND e.daily_id=c.id))
          AND s.prediction_id IS NULL)
      LIMIT 1""", (now,)).fetchone() is not None


def finalize(conn, now=None):
    """Snapshot closed, fully settled contests and allocate reserved pools once."""
    now = int(time.time()) if now is None else now
    for contest in conn.execute("SELECT * FROM contests WHERE kind IN ('hourly','daily') AND ends_at<=? AND finalized_at IS NULL ORDER BY ends_at,id", (now,)).fetchall():
        rows = standings(conn, contest)
        if any(row['pending'] for row in rows):
            continue  # Missing benchmarks leave rankings provisional, even across restarts.
        for row in rows:
            conn.execute('INSERT INTO contest_results VALUES(?,?,?,?,?)',
                         (contest['id'], row['user_id'], row['rank'], row['score_cents'], row['predictions']))
        winners = [row for row in rows if row['rank'] == 1]
        for plan in conn.execute("SELECT * FROM contest_prize_plans WHERE contest_id=? AND kind='gift_card'", (contest['id'],)).fetchall():
            if not winners:
                continue  # Unawarded pool stays with the operator; never invent a participant.
            share, remainder = divmod(plan['amount'], len(winners))
            for index, winner in enumerate(winners):
                amount = share + int(index < remainder)
                if not amount:
                    continue
                cursor = conn.execute('INSERT INTO contest_prizes(contest_id,user_id,kind,amount,description,updated_at) VALUES(?,?,?,?,?,?)',
                                      (contest['id'], winner['user_id'], plan['kind'], amount, plan['description'], now))
                conn.execute('INSERT INTO contest_prize_events(prize_id,old_status,new_status,note,created_at) VALUES(?,?,?,?,?)',
                             (cursor.lastrowid, '', 'review', 'Allocated from reserved contest pool', now))
        conn.execute('UPDATE contests SET finalized_at=? WHERE id=?', (now, contest['id']))


def end_of_day(conn, now=None):
    """Process the prior GMT day: finalize boards when ready and record the account-day reset.

    Contest balances already recompute for the new GMT day (unused credits do not carry).
    This pass ensures yesterday's daily leaderboard is finalized when settlements allow,
    opens today's periods, and audits the day boundary in ``contest_day_resets``.
    """
    now = int(time.time()) if now is None else int(now)
    today = day_start(now)
    yesterday = today - 86400
    ensure_period(conn, 'daily', yesterday)
    ensure_period(conn, 'daily', today)
    ensure_period(conn, 'hourly', hour_start(now))
    if ready_to_finalize(conn, now):
        finalize(conn, now)
    daily = conn.execute("SELECT * FROM contests WHERE kind='daily' AND starts_at=?", (yesterday,)).fetchone()
    finalized = daily is not None and daily['finalized_at'] is not None
    if daily is None:
        participants = 0
        daily_id = None
    elif finalized:
        participants = conn.execute('SELECT COUNT(*) FROM contest_results WHERE contest_id=?', (daily['id'],)).fetchone()[0]
        daily_id = daily['id']
    else:
        participants = conn.execute(
            'SELECT COUNT(DISTINCT p.user_id) FROM contest_entries e JOIN predictions p ON p.id=e.prediction_id WHERE e.daily_id=?',
            (daily['id'],)).fetchone()[0]
        daily_id = daily['id']
    existing = conn.execute('SELECT finalized,participants FROM contest_day_resets WHERE starts_at=?', (yesterday,)).fetchone()
    if existing is not None and existing['finalized'] == int(finalized) and existing['participants'] == participants:
        return {
            'day_starts_at': yesterday,
            'resets_at': today,
            'processed_at': now,
            'finalized': finalized,
            'participants': participants,
            'accounts_reset': True,
        }
    conn.execute('''INSERT INTO contest_day_resets(starts_at,processed_at,daily_contest_id,finalized,participants)
                    VALUES(?,?,?,?,?)
                    ON CONFLICT(starts_at) DO UPDATE SET
                      processed_at=excluded.processed_at,
                      daily_contest_id=COALESCE(excluded.daily_contest_id,contest_day_resets.daily_contest_id),
                      finalized=CASE WHEN excluded.finalized=1 OR contest_day_resets.finalized=1 THEN 1 ELSE 0 END,
                      participants=excluded.participants''',
                 (yesterday, now, daily_id, int(finalized), participants))
    return {
        'day_starts_at': yesterday,
        'resets_at': today,
        'processed_at': now,
        'finalized': finalized,
        'participants': participants,
        'accounts_reset': True,
    }


def wallet(conn, user_id, now=None, present=False):
    """Return spendable credits under daily + active-hour grant rules.

    Daily 10k at 00:00 GMT requires signup day or activity in the prior 24 hours.
    Hourly 10k is awarded while logged on and active (``present=True`` records it)
    or when the player keeps playing that hour. ``hourBonusSplash`` is true only
    when this call newly awards the current hour's presence bonus.
    """
    now = int(time.time()) if now is None else int(now)
    hour = hour_start(now)
    day = day_start(hour)
    splash = False
    if present and conn.execute('SELECT 1 FROM users WHERE id=?', (user_id,)).fetchone():
        # 00:00 GMT daily grant when active in the prior 24 hours (or signup day).
        note_day_grant(conn, user_id, day, now)
        # Top-of-hour presence: stay logged on and active → free 10k this hour.
        splash = note_hour_grant(conn, user_id, hour, now, source='presence')
    totals = _day_totals(conn, user_id, day)
    played = sorted(_played_hours(conn, user_id, day))
    state = _wallet_state(conn, user_id, day, hour)
    pending = state['hour_bonus_pending']
    points = conn.execute('SELECT historical_points_cents FROM users WHERE id=?', (user_id,)).fetchone()
    return {
        'dailyCredits': DAILY_CREDITS,
        'hourlyCredits': HOURLY_CREDITS,
        'dailyBonusEligible': state['daily_eligible'],
        'dailyBonusCredits': DAILY_CREDITS if state['daily_eligible'] else 0,
        'playedHours': len(played),
        'playedHourStarts': played,
        'hourGranted': state['hour_granted'],
        'hourBonusPending': pending,
        'hourBonusCredits': HOURLY_CREDITS if pending else 0,
        'hourBonusSplash': splash,
        'grant_cents': state['grant_cents'],
        'remaining_cents': state['remaining_cents'],
        'spent_cents': totals['spent'],
        'net_cents': totals['net'],
        'historical_points_cents': int(points['historical_points_cents'] or 0) if points else 0,
        'pending': totals['pending'],
        'starts_at': hour,
        'day_starts_at': day,
        'resets_at': day + 86400,
        'hour_resets_at': hour + 3600,
        'reset_pending': False,
        'awaiting_hour': None,
    }


def last_hour_score(conn, user_id, now=None):
    """Return the caller's previous GMT hour tally without loading the leaderboard."""
    now = int(time.time()) if now is None else now
    start = hour_start(now) - 3600
    period = conn.execute("SELECT id,finalized_at FROM contests WHERE kind='hourly' AND starts_at=?", (start,)).fetchone()
    result = {'starts_at': start, 'ends_at': start + 3600, 'score_cents': 0,
              'predictions': 0, 'pending': 0, 'rank': None, 'state': 'no_entries'}
    if period is None:
        return result
    if period['finalized_at'] is not None:
        row = conn.execute('SELECT score_cents,predictions,rank FROM contest_results WHERE contest_id=? AND user_id=?', (period['id'], user_id)).fetchone()
        if row:
            result.update(dict(row), state='final')
        return result
    row = conn.execute('''SELECT COUNT(*) AS predictions,
      COALESCE(SUM(CASE WHEN s.prediction_id IS NULL THEN 1 ELSE 0 END),0) AS pending,
      COALESCE(SUM(CASE WHEN s.prediction_id IS NULL THEN 0 ELSE s.payout_cents-p.cost_cents END),0) AS score_cents
      FROM contest_entries e JOIN predictions p ON p.id=e.prediction_id
      LEFT JOIN settlements s ON s.prediction_id=p.id WHERE e.hourly_id=? AND p.user_id=?''', (period['id'], user_id)).fetchone()
    if row['predictions']:
        result.update(dict(row), state='awaiting_settlement')
    return result


def last_day_score(conn, user_id, now=None):
    """Return the caller's previous GMT day tally for winner declaration displays."""
    now = int(time.time()) if now is None else now
    start = day_start(now) - 86400
    period = conn.execute("SELECT id,finalized_at FROM contests WHERE kind='daily' AND starts_at=?", (start,)).fetchone()
    result = {'starts_at': start, 'ends_at': start + 86400, 'score_cents': 0,
              'predictions': 0, 'pending': 0, 'rank': None, 'state': 'no_entries'}
    if period is None:
        return result
    if period['finalized_at'] is not None:
        row = conn.execute('SELECT score_cents,predictions,rank FROM contest_results WHERE contest_id=? AND user_id=?', (period['id'], user_id)).fetchone()
        if row:
            result.update(dict(row), state='final')
        return result
    row = conn.execute('''SELECT COUNT(*) AS predictions,
      COALESCE(SUM(CASE WHEN s.prediction_id IS NULL THEN 1 ELSE 0 END),0) AS pending,
      COALESCE(SUM(CASE WHEN s.prediction_id IS NULL THEN 0 ELSE s.payout_cents-p.cost_cents END),0) AS score_cents
      FROM contest_entries e JOIN predictions p ON p.id=e.prediction_id
      LEFT JOIN settlements s ON s.prediction_id=p.id WHERE e.daily_id=? AND p.user_id=?''', (period['id'], user_id)).fetchone()
    if row['predictions']:
        result.update(dict(row), state='awaiting_settlement')
    return result


def dashboard_standings(conn, contest, user_id):
    """Load top-10 leaders and the caller, preserving every tied first-place winner."""
    if contest['finalized_at'] is None:
        rows = standings(conn, contest)
        return {'leaders': rows[:LEADERBOARD_LIMIT], 'winners': [], 'winnerCount': 0,
                'mine': next((row for row in rows if row['user_id'] == user_id), None),
                'participants': len(rows)}
    query = ('SELECT r.user_id,u.name,r.rank,r.score_cents,r.predictions,0 AS pending '
             'FROM contest_results r JOIN users u ON u.id=r.user_id WHERE r.contest_id=?')
    leaders = [dict(row) for row in conn.execute(
        query + ' ORDER BY r.rank,r.user_id LIMIT ?', (contest['id'], LEADERBOARD_LIMIT))]
    totals = conn.execute('SELECT COUNT(*) AS participants,COALESCE(SUM(rank=1),0) AS winners '
                          'FROM contest_results WHERE contest_id=?', (contest['id'],)).fetchone()
    mine = next((row for row in leaders if row['user_id'] == user_id), None)
    if mine is None:
        row = conn.execute(query + ' AND r.user_id=?', (contest['id'], user_id)).fetchone()
        mine = dict(row) if row is not None else None
    winners = [row for row in leaders if row['rank'] == 1]
    if len(winners) < totals['winners']:
        winners = [dict(row) for row in conn.execute(query + ' AND r.rank=1 ORDER BY r.user_id', (contest['id'],))]
    return {'leaders': leaders, 'winners': winners, 'winnerCount': totals['winners'],
            'mine': mine, 'participants': totals['participants']}


def _decorate(conn, period, user_id, now, pools):
    """Attach standings, state, and public prize pools to a contest row."""
    entry = dict(period)
    entry['state'] = 'final' if period['finalized_at'] is not None else 'upcoming' if period['starts_at'] > now else 'open' if period['ends_at'] > now else 'awaiting_settlement'
    entry.update(dashboard_standings(conn, period, user_id))
    entry['prizes'] = pools.get(period['id'], [])
    return entry


def all_time_board(conn, user_id, limit=LEADERBOARD_LIMIT):
    """Top lifetime stake totals. Equal totals share a rank. The caller is reported even outside the top list."""
    rows = conn.execute('''
        SELECT u.id AS user_id, u.name, u.historical_points_cents AS score_cents,
          (SELECT COUNT(*) FROM predictions p WHERE p.user_id=u.id) AS predictions,
          1+(SELECT COUNT(*) FROM users higher WHERE higher.historical_points_cents>u.historical_points_cents) AS rank
        FROM users u
        WHERE u.historical_points_cents>0
        ORDER BY u.historical_points_cents DESC, u.id
        LIMIT ?''', (limit,)).fetchall()
    mine_row = conn.execute('''
        SELECT historical_points_cents AS score_cents,
          CASE WHEN historical_points_cents>0 THEN
            1+(SELECT COUNT(*) FROM users higher WHERE higher.historical_points_cents>users.historical_points_cents)
          END AS rank
        FROM users WHERE id=?''', (user_id,)).fetchone()
    mine = None
    if mine_row is not None and mine_row['score_cents']:
        mine = {'rank': mine_row['rank'], 'score_cents': int(mine_row['score_cents'])}
    return {'leaders': [dict(row) for row in rows], 'mine': mine}


def dashboard(conn, user_id, now=None, before=None, kind='hourly'):
    """Return current/recent contests, the caller's awards, and public prize descriptions."""
    now = int(time.time()) if now is None else now
    if kind not in ('hourly', 'daily'):
        raise ValueError('Choose hourly or daily contests.')
    ensure_period(conn, 'hourly', hour_start(now))
    ensure_period(conn, 'daily', day_start(now))
    step = 3600 if kind == 'hourly' else 86400
    limit = 24 if kind == 'hourly' else 14
    boundary = now + 1 if before is None else min(before, now + 1)
    periods = conn.execute("SELECT * FROM contests WHERE kind=? AND starts_at<? ORDER BY starts_at DESC LIMIT ?",
                           (kind, boundary, limit + 1)).fetchall()
    next_before = periods[limit - 1]['starts_at'] if len(periods) > limit else None
    periods = periods[:limit]
    upcoming = conn.execute("SELECT * FROM contests WHERE kind=? AND starts_at>? AND EXISTS(SELECT 1 FROM contest_prize_plans p WHERE p.contest_id=contests.id AND p.kind='gift_card') ORDER BY starts_at LIMIT 10", (kind, now)).fetchall()
    selected = [*periods, *(upcoming if before is None else [])]
    pools = {}
    if selected:
        placeholders = ','.join('?' for _ in selected)
        for row in conn.execute(f"SELECT contest_id,kind,amount,description FROM contest_prize_plans WHERE kind='gift_card' AND contest_id IN ({placeholders})", [p['id'] for p in selected]):
            pool = dict(row)
            pools.setdefault(pool.pop('contest_id'), []).append(pool)
    result = [_decorate(conn, period, user_id, now, pools) for period in selected]
    prizes = [dict(row) for row in conn.execute("SELECT id,contest_id,kind,amount,description,status,updated_at FROM contest_prizes WHERE user_id=? AND kind='gift_card' ORDER BY id DESC", (user_id,))]
    day = day_start(now)
    daily_period = conn.execute("SELECT * FROM contests WHERE kind='daily' AND starts_at=?", (day,)).fetchone()
    daily_view = _decorate(conn, daily_period, user_id, now, pools) if daily_period is not None else None
    previous_period = conn.execute("SELECT * FROM contests WHERE kind='daily' AND starts_at=?", (day - 86400,)).fetchone()
    if previous_period is not None and previous_period['id'] not in pools:
        for row in conn.execute(
                "SELECT contest_id,kind,amount,description FROM contest_prize_plans WHERE kind='gift_card' AND contest_id=?",
                (previous_period['id'],)):
            pool = dict(row)
            pools.setdefault(pool.pop('contest_id'), []).append(pool)
    previous_daily = _decorate(conn, previous_period, user_id, now, pools) if previous_period is not None else None
    reset = conn.execute('SELECT * FROM contest_day_resets WHERE starts_at=?', (day - 86400,)).fetchone()
    day_reset = dict(reset) if reset is not None else None
    # Keep the contests dashboard read-only; account/settle heartbeats award presence grants.
    return {'contests': result, 'wallet': wallet(conn, user_id, now, present=False), 'prizes': prizes,
            'next_before': next_before, 'kind': kind,
            'daily': daily_view,
            'previousDaily': previous_daily,
            'allTime': all_time_board(conn, user_id),
            'dayReset': day_reset,
            'lastDay': last_day_score(conn, user_id, now),
            'rules': {'version': RULE_VERSION, 'dailyCredits': DAILY_CREDITS, 'hourlyCredits': HOURLY_CREDITS,
                      'timezone': 'GMT', 'dailyClose': '00:00', 'hourlyClose': 'HH:00',
                      'scoring': 'settled net credits', 'ties': 'shared rank', 'leaderboardLimit': LEADERBOARD_LIMIT,
                      'dailyGrant': 'signup day, or active in the prior 24 hours before 00:00 GMT',
                      'hourlyGrant': '10k on the hour while logged on and active; keep playing an hour to earn that hour\'s 10k',
                      'stakeLimit': None}}


def reserve_prize(conn, kind, starts_at, prize_kind, amount, description, reference, now=None):
    """Record an operator-funded pool before entries open; never charge or send money."""
    now = int(time.time()) if now is None else now
    if starts_at <= now or prize_kind != 'gift_card' or type(amount) is not int or amount <= 0:
        raise ValueError('Reserve a positive prize pool for a future contest.')
    if kind not in ('hourly', 'daily'):
        raise ValueError('Choose an hourly or daily contest.')
    if not description.strip() or not reference.strip() or len(description) > 300 or len(reference) > 300:
        raise ValueError('Provide a description and private funding reference, at most 300 characters each.')
    contest = ensure_period(conn, kind, starts_at)
    conn.execute('INSERT INTO contest_prize_plans VALUES(?,?,?,?,?,?)',
                 (contest['id'], prize_kind, amount, description.strip(), reference.strip(), now))
    return contest['id']


def update_prize(conn, prize_id, status, note, now=None):
    """Advance a reviewed prize with an audit event, accepting identical retries only."""
    now = int(time.time()) if now is None else now
    prize = conn.execute('SELECT * FROM contest_prizes WHERE id=?', (prize_id,)).fetchone()
    if prize is not None and prize['kind'] != 'gift_card':
        raise ValueError('Only gift-card prizes are supported.')
    if prize is None or not note.strip() or len(note) > 500:
        raise ValueError('Choose an existing prize and provide an audit/delivery reference (max 500 characters).')
    if prize['status'] == status:
        if prize['delivery_reference'] == note:
            return
        raise ValueError('This status already has a different audit reference.')
    allowed = {'review': {'approved', 'rejected'}, 'approved': {'fulfilled', 'rejected'}}
    if status not in allowed.get(prize['status'], set()):
        raise ValueError('Invalid prize transition. Review, approve, then record fulfillment.')
    conn.execute('UPDATE contest_prizes SET status=?,delivery_reference=?,updated_at=? WHERE id=?', (status, note, now, prize_id))
    conn.execute('INSERT INTO contest_prize_events(prize_id,old_status,new_status,note,created_at) VALUES(?,?,?,?,?)',
                 (prize_id, prize['status'], status, note, now))


def sponsor():
    """Expose only a configured HTTPS sponsor link and plain text, with no tracking code."""
    label = os.environ.get('P60_SPONSOR_NAME', '').strip()[:100]
    url = os.environ.get('P60_SPONSOR_URL', '').strip()
    try:
        parsed = urlsplit(url)
        valid = parsed.scheme == 'https' and parsed.hostname and not parsed.username and not parsed.password
    except ValueError:
        valid = False
    if not label or not valid or any(ord(c) < 32 for c in url):
        return {'enabled': False}
    return {'enabled': True, 'name': label, 'url': url,
            'message': os.environ.get('P60_SPONSOR_MESSAGE', 'Our contest sponsor').strip()[:180]}
