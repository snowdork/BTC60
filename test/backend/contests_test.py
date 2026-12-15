"""Exercise contest isolation, daily/hourly grants, UTC boundaries, finalization, and prize auditing."""
from contextlib import closing
from concurrent.futures import ThreadPoolExecutor
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
import contests
import server
import server_test


class ContestTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.original_db = server.DB
        server.DB = Path(self.temp.name) / 'contest.sqlite3'
        server.initialize()
        self.day = 86400 * 20000
        with server.connect() as conn:
            for uid in (1, 2, 3):
                conn.execute('INSERT INTO users(id,name,email,password_hash,salt,created_at) VALUES(?,?,?,?,?,?)',
                             (uid, f'Player {uid}', f'{uid}@example.com', '', '', self.day))

    def tearDown(self):
        server.DB = self.original_db
        self.temp.cleanup()

    def entry(self, conn, identifier, user=1, start=None, cost=50000, coin='BTC', payout=None):
        start = self.day if start is None else start
        conn.execute('INSERT INTO predictions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
                     (identifier, user, identifier, coin, '60-0', 'up', start, start + 3600, 100, 50, cost / 50, cost, start + 60))
        contests.enter(conn, identifier, user, coin, start, start + 3600, cost)
        if payout is not None:
            conn.execute('INSERT INTO settlements VALUES(?,?,?,?,?,?)', (identifier, 101, 'up', payout, start + 3601, 'test'))

    def test_practice_predictions_are_disabled(self):
        with self.assertRaisesRegex(ValueError, 'Practice mode is no longer available'):
            server.Handler.predict(None, {'user_id': 1}, {'mode': 'practice'})

    def test_signup_day_starts_with_daily_grant_only(self):
        with server.connect() as conn:
            wallet = contests.wallet(conn, 1, self.day)
            self.assertEqual(wallet['remaining_cents'], 1000000)
            self.assertTrue(wallet['dailyBonusEligible'])
            self.assertEqual(wallet['dailyBonusCredits'], 10000)
            self.assertEqual(wallet['playedHours'], 0)
            self.assertTrue(wallet['hourBonusPending'])
            self.assertEqual(wallet['hourBonusCredits'], 10000)
            self.assertFalse(wallet['hourBonusSplash'])
            self.assertEqual(wallet['historical_points_cents'], 0)

    def test_presence_awards_hourly_grant_with_splash(self):
        with server.connect() as conn:
            first = contests.wallet(conn, 1, self.day + 100, present=True)
            self.assertEqual(first['remaining_cents'], 2000000)
            self.assertTrue(first['hourGranted'])
            self.assertTrue(first['hourBonusSplash'])
            self.assertFalse(first['hourBonusPending'])
            hour_grant = conn.execute('SELECT source,credits FROM contest_hour_grants').fetchone()
            self.assertEqual((hour_grant['source'], hour_grant['credits']), ('presence', 10000))
            self.assertEqual(conn.execute('SELECT source FROM contest_day_grants').fetchone()['source'], 'signup')
            again = contests.wallet(conn, 1, self.day + 200, present=True)
            self.assertFalse(again['hourBonusSplash'])
            self.assertEqual(again['remaining_cents'], 2000000)

    def test_first_play_unlocks_hourly_grant(self):
        with server.connect() as conn:
            self.entry(conn, 'first', cost=1500000)
            wallet = contests.wallet(conn, 1, self.day + 100)
            self.assertEqual(wallet['remaining_cents'], 500000)
            self.assertEqual(wallet['playedHours'], 1)
            self.assertEqual(wallet['historical_points_cents'], 1500000)
            self.assertFalse(wallet['hourBonusPending'])
            self.assertEqual(conn.execute("SELECT source FROM contest_hour_grants WHERE starts_at=?", (self.day,)).fetchone()[0], 'play')
            self.assertEqual(conn.execute("SELECT daily_id IS NOT NULL FROM contest_entries WHERE prediction_id='first'").fetchone()[0], 1)

    def test_cannot_spend_beyond_daily_plus_unlocked_hours(self):
        with self.assertRaisesRegex(ValueError, 'Contest balance'):
            with server.connect() as conn:
                self.entry(conn, 'too-big', cost=2000001)

    def test_concurrent_entries_cannot_exceed_aggregate_cap(self):
        def submit(identifier):
            try:
                with server.connect() as conn:
                    conn.execute('BEGIN IMMEDIATE')
                    self.entry(conn, identifier, cost=1500000)
                return True
            except ValueError:
                return False
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(submit, ['race-a', 'race-b'])), [False, True])
        with server.connect() as conn:
            self.assertEqual(conn.execute('SELECT count(*) FROM predictions').fetchone()[0], 1)

    def test_new_hour_play_unlocks_another_grant(self):
        with server.connect() as conn:
            self.entry(conn, 'hour-one', cost=2000000, payout=0)
            self.assertEqual(contests.wallet(conn, 1, self.day + 100)['remaining_cents'], 0)
            self.entry(conn, 'hour-two', start=self.day + 3600, cost=1000000, payout=0)
            wallet = contests.wallet(conn, 1, self.day + 3600 + 100)
            self.assertEqual(wallet['playedHours'], 2)
            self.assertEqual(wallet['remaining_cents'], 0)
            self.assertEqual(wallet['grant_cents'], 3000000)

    def test_skipping_hours_still_unlocks_bonus_on_first_prediction_back(self):
        """Play hour 0, skip idle hours, return later — keep playing still earns that hour's 10k."""
        with server.connect() as conn:
            self.entry(conn, 'hour-zero', cost=50000, payout=0)
            skipped = contests.wallet(conn, 1, self.day + 2 * 3600)
            self.assertEqual(skipped['playedHours'], 1)
            self.assertTrue(skipped['hourBonusPending'])
            self.assertEqual(skipped['remaining_cents'], 1950000)
            # First prediction after a gap earns hour 3's grant (daily 10k + two hourly 10k).
            self.entry(conn, 'hour-three', start=self.day + 3 * 3600, cost=1000000, payout=0)
            back = contests.wallet(conn, 1, self.day + 3 * 3600 + 60)
            self.assertEqual(back['playedHours'], 2)
            self.assertEqual(back['playedHourStarts'], [self.day, self.day + 3 * 3600])
            self.assertEqual(back['grant_cents'], 3000000)
            self.assertEqual(back['remaining_cents'], 1950000)
            self.assertFalse(back['hourBonusPending'])
            idle = contests.wallet(conn, 1, self.day + 4 * 3600)
            self.assertTrue(idle['hourBonusPending'])
            self.assertEqual(idle['remaining_cents'], 1950000)

    def test_prior_day_session_activity_earns_next_daily_grant(self):
        with server.connect() as conn:
            conn.execute(
                "INSERT INTO sessions(token_hash,user_id,csrf,expires_at,last_seen_at) VALUES('seen',1,'csrf',?,?)",
                (self.day + 90000, self.day + 100))
            next_day = contests.wallet(conn, 1, self.day + 86400, present=True)
            self.assertTrue(next_day['dailyBonusEligible'])
            self.assertEqual(next_day['remaining_cents'], 2000000)
            self.assertEqual(conn.execute('SELECT source FROM contest_day_grants WHERE starts_at=?', (self.day + 86400,)).fetchone()[0], 'activity')

    def test_end_of_day_resets_accounts_and_finalizes_daily_top_ten(self):
        with server.connect() as conn:
            for uid in (1, 2, 3):
                self.entry(conn, f'day-{uid}', user=uid, cost=100000, payout=200000 if uid == 1 else (50000 if uid == 2 else 0))
            reset = contests.end_of_day(conn, self.day + 86400 + 30)
            self.assertTrue(reset['accounts_reset'])
            self.assertTrue(reset['finalized'])
            self.assertEqual(reset['participants'], 3)
            self.assertEqual(reset['day_starts_at'], self.day)
            row = conn.execute('SELECT finalized,participants FROM contest_day_resets WHERE starts_at=?', (self.day,)).fetchone()
            self.assertEqual((row['finalized'], row['participants']), (1, 3))
            board = contests.dashboard(conn, 1, self.day + 86400 + 60)
            # Dashboard is read-only: new GMT day shows the daily 10k until a presence heartbeat.
            self.assertEqual(board['wallet']['remaining_cents'], 1000000)
            self.assertEqual(board['previousDaily']['state'], 'final')
            self.assertEqual([row['user_id'] for row in board['previousDaily']['leaders']], [1, 2, 3])
            self.assertEqual(board['previousDaily']['winners'][0]['user_id'], 1)
            self.assertEqual(board['dayReset']['finalized'], 1)
            self.assertLessEqual(len(board['previousDaily']['leaders']), contests.LEADERBOARD_LIMIT)
            self.assertEqual([row['name'] for row in board['allTime']['leaders']], ['Player 1', 'Player 2', 'Player 3'])
            self.assertEqual({row['rank'] for row in board['allTime']['leaders']}, {1})
            self.assertEqual(board['allTime']['mine'], {'rank': 1, 'score_cents': 100000})
            live = contests.wallet(conn, 1, self.day + 86400 + 60, present=True)
            self.assertEqual(live['remaining_cents'], 2000000)

    def test_winnings_can_be_reused_same_day(self):
        with server.connect() as conn:
            self.entry(conn, 'first', cost=60000, payout=120000)
            wallet = contests.wallet(conn, 1, self.day + 100)
            self.assertEqual(wallet['remaining_cents'], 2060000)
            self.entry(conn, 'reinvested', coin='ETH', cost=1000000)
            self.assertEqual(contests.wallet(conn, 1, self.day + 200)['remaining_cents'], 1060000)

    def test_gmt_day_reset_restores_daily_grant_after_prior_day_activity(self):
        with server.connect() as conn:
            self.entry(conn, 'yesterday', cost=50000, payout=0)
            next_day = contests.wallet(conn, 1, self.day + 86400)
            self.assertTrue(next_day['dailyBonusEligible'])
            self.assertEqual(next_day['remaining_cents'], 1000000)
            self.assertEqual(next_day['playedHours'], 0)
            self.assertTrue(next_day['hourBonusPending'])

    def test_skipped_day_forfeits_next_daily_grant_but_hourly_still_unlocks(self):
        with server.connect() as conn:
            self.entry(conn, 'day-zero', cost=50000, payout=0)
            idle = contests.wallet(conn, 1, self.day + 2 * 86400)
            self.assertFalse(idle['dailyBonusEligible'])
            self.assertEqual(idle['dailyBonusCredits'], 0)
            self.assertEqual(idle['remaining_cents'], 0)
            self.assertTrue(idle['hourBonusPending'])
            # First prediction after a skipped day still unlocks that hour's 10k only.
            self.entry(conn, 'return', start=self.day + 2 * 86400, cost=250000, payout=0)
            back = contests.wallet(conn, 1, self.day + 2 * 86400 + 60)
            self.assertFalse(back['dailyBonusEligible'])
            self.assertEqual(back['grant_cents'], 1000000)
            self.assertEqual(back['remaining_cents'], 750000)
            self.assertEqual(back['playedHours'], 1)

    def test_midnight_close_belongs_to_previous_hour(self):
        with server.connect() as conn:
            self.entry(conn, 'midnight', start=self.day + 23 * 3600, payout=100000)
            period = conn.execute('SELECT c.* FROM contests c JOIN contest_entries e ON e.hourly_id=c.id').fetchone()
            self.assertEqual(period['starts_at'], self.day + 23 * 3600)
            contests.finalize(conn, self.day + 86400)
            self.assertEqual(contests.wallet(conn, 1, self.day + 86400)['remaining_cents'], 1000000)

    def test_enter_accepts_hourly_and_long_prediction_windows(self):
        """Contest entry supports 5/15/30/60m and Interval-only 4h/12h/24h plays."""
        cases = (
            (5, 300),
            (15, 900),
            (30, 1800),
            (60, 3600),
            (240, 14400),
            (720, 43200),
            (1440, 86400),
        )
        with server.connect() as conn:
            for minutes, span in cases:
                with self.subTest(minutes=minutes):
                    start = self.day + (3600 if minutes < 240 else 0)
                    end = start + span
                    prediction_id = f'window-{minutes}'
                    conn.execute('INSERT INTO predictions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
                                 (prediction_id, 1, prediction_id, 'BTC', f'{minutes}-0', 'up',
                                  start, end, 100, 50, 100, 5000, start + 60))
                    contests.enter(conn, prediction_id, 1, 'BTC', start, end, 5000)
                    row = conn.execute(
                        'SELECT e.hourly_id,e.daily_id,h.starts_at AS hour_start,d.starts_at AS day_start '
                        'FROM contest_entries e '
                        'JOIN contests h ON h.id=e.hourly_id '
                        'JOIN contests d ON d.id=e.daily_id '
                        'WHERE e.prediction_id=?',
                        (prediction_id,)).fetchone()
                    self.assertEqual(row['hour_start'], contests.hour_start(start))
                    self.assertEqual(row['day_start'], contests.day_start(start))

            with self.assertRaisesRegex(ValueError, 'one GMT day'):
                contests.enter(conn, 'too-long', 1, 'BTC', self.day, self.day + 86401, 100)
            with self.assertRaisesRegex(ValueError, 'one GMT day'):
                contests.enter(conn, 'cross-day', 1, 'BTC', self.day + 86400 - 60, self.day + 86400 + 60, 100)
            with self.assertRaisesRegex(ValueError, 'Invalid prediction window'):
                contests.enter(conn, 'inverted', 1, 'BTC', self.day + 3600, self.day, 100)

    def test_mid_interval_long_play_joins_hour_of_placement(self):
        """A 4h play placed after its start hour is finalized enters the current hourly contest."""
        with server.connect() as conn:
            contests.ensure_period(conn, 'hourly', self.day)
            contests.finalize(conn, self.day + 3600)
            placed = self.day + 5400
            conn.execute('INSERT INTO predictions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
                         ('late-4h', 1, 'late-4h', 'BTC', '240-0', 'down', self.day, self.day + 14400, 100, 98, 10, 1000, placed))
            contests.enter(conn, 'late-4h', 1, 'BTC', self.day, self.day + 14400, 1000, placed_at=placed)
            hour = conn.execute('SELECT h.starts_at FROM contest_entries e JOIN contests h ON h.id=e.hourly_id '
                                "WHERE e.prediction_id='late-4h'").fetchone()[0]
            self.assertEqual(hour, self.day + 3600)
            with self.assertRaisesRegex(ValueError, 'Invalid prediction window'):
                contests.enter(conn, 'after-end', 1, 'BTC', self.day, self.day + 3600, 100, placed_at=self.day + 3600)

    def test_hourly_reset_is_independent_of_delayed_results_for_all_players(self):
        with server.connect() as conn:
            self.entry(conn, 'pending', user=1)
            contests.finalize(conn, self.day + 3601)
            for user in (1, 2, 3):
                wallet = contests.wallet(conn, user, self.day + 3600)
                if user == 1:
                    self.assertEqual(wallet['remaining_cents'], 1950000)
                    self.assertEqual(wallet['playedHours'], 1)
                else:
                    self.assertEqual(wallet['remaining_cents'], 1000000)
                    self.assertEqual(wallet['playedHours'], 0)
            self.assertEqual(contests.last_hour_score(conn, 1, self.day + 3601)['state'], 'awaiting_settlement')
            self.entry(conn, 'new-hour', user=1, start=self.day + 3600, cost=25000)
            conn.execute('INSERT INTO settlements VALUES(?,?,?,?,?,?)', ('pending', 101, 'up', 150000, self.day + 3602, 'test'))
            contests.finalize(conn, self.day + 3602)
            result = contests.last_hour_score(conn, 1, self.day + 3602)
            self.assertEqual((result['state'], result['rank'], result['score_cents']), ('final', 1, 100000))
            # Late payouts return to the shared daily pool and can be reused the same GMT day.
            self.assertEqual(contests.wallet(conn, 1, self.day + 3602)['remaining_cents'], 3075000)

    def test_last_hour_hud_distinguishes_empty_provisional_and_final_scores(self):
        now = self.day + 3601
        with server.connect() as conn:
            self.assertEqual(contests.last_hour_score(conn, 1, now)['state'], 'no_entries')
            self.entry(conn, 'hud-loss', payout=0)
            self.entry(conn, 'hud-pending', user=2)
            score = contests.last_hour_score(conn, 1, now)
            self.assertEqual(score['state'], 'awaiting_settlement')
            self.assertEqual(score['score_cents'], -50000)
            self.assertEqual(score['pending'], 0)
            self.assertIsNone(score['rank'])
            self.assertEqual(contests.last_hour_score(conn, 2, now)['pending'], 1)
            conn.execute('INSERT INTO settlements VALUES(?,?,?,?,?,?)', ('hud-pending', 101, 'up', 100000, now, 'test'))
            contests.finalize(conn, now)
            score = contests.last_hour_score(conn, 1, now)
            self.assertEqual((score['state'], score['rank'], score['score_cents']), ('final', 2, -50000))
            self.assertEqual(contests.last_hour_score(conn, 2, now)['rank'], 1)
            self.assertEqual(contests.last_hour_score(conn, 3, now)['state'], 'no_entries')
            self.assertEqual(contests.last_hour_score(conn, 1, now + 3600)['state'], 'no_entries')

    def test_daily_winners_finalize_after_day_settles(self):
        with server.connect() as conn:
            self.entry(conn, 'a', user=1, cost=100000, payout=200000)
            self.entry(conn, 'b', user=2, cost=100000, payout=0)
            contests.finalize(conn, self.day + 86400)
            daily = conn.execute("SELECT * FROM contests WHERE kind='daily'").fetchone()
            self.assertIsNotNone(daily['finalized_at'])
            ranks = {row['user_id']: row['rank'] for row in conn.execute('SELECT user_id,rank FROM contest_results WHERE contest_id=?', (daily['id'],))}
            self.assertEqual(ranks[1], 1)
            self.assertEqual(ranks[2], 2)
            previous = contests.last_day_score(conn, 1, self.day + 86400 + 10)
            self.assertEqual((previous['state'], previous['rank'], previous['score_cents']), ('final', 1, 100000))

    def test_hourly_history_pages_and_exact_hour_lookup(self):
        with server.connect() as conn:
            for number in range(55):
                contests.ensure_period(conn, 'hourly', self.day + number * 3600)
            now = self.day + 54 * 3600
            first = contests.dashboard(conn, 1, now)
            second = contests.dashboard(conn, 1, now, before=first['next_before'])
            third = contests.dashboard(conn, 1, now, before=second['next_before'])
            ids = [p['id'] for page in (first, second, third) for p in page['contests']]
            self.assertEqual(len(ids), 55)
            self.assertEqual(len(set(ids)), 55)
            self.assertIsNone(third['next_before'])
            exact = contests.dashboard(conn, 1, now, before=self.day + 3601)
            self.assertEqual(exact['contests'][0]['starts_at'], self.day + 3600)
            contests.ensure_period(conn, 'daily', self.day)

    def test_old_daily_links_survive_schema_migration_and_restart(self):
        with server.connect() as conn:
            conn.executescript("""
              DROP TABLE contest_entries;
              CREATE TABLE contest_entries (
                prediction_id TEXT PRIMARY KEY REFERENCES predictions(id),
                daily_id INTEGER NOT NULL REFERENCES contests(id),
                hourly_id INTEGER NOT NULL REFERENCES contests(id));
            """)
            conn.execute("INSERT INTO contests VALUES(1,'daily',?,?, 'utc-net-credits-v1',NULL)", (self.day, self.day + 86400))
            conn.execute("INSERT INTO contests VALUES(2,'hourly',?,?, 'utc-net-credits-v1',NULL)", (self.day, self.day + 3600))
            conn.execute('INSERT INTO predictions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', ('old',1,'old','BTC','60-0','up',self.day,self.day+3600,100,50,1000,50000,self.day))
            conn.execute('INSERT INTO contest_entries VALUES(?,?,?)', ('old',1,2))
        server.initialize()
        server.initialize()
        with server.connect() as conn:
            self.assertEqual(conn.execute('SELECT daily_id FROM contest_entries').fetchone()[0], 1)
            self.entry(conn, 'new', cost=50000)
            self.assertIsNotNone(conn.execute("SELECT daily_id FROM contest_entries WHERE prediction_id='new'").fetchone()[0])
            self.assertEqual(conn.execute('PRAGMA foreign_key_check').fetchall(), [])

    def test_v4_null_daily_ids_backfill_into_wallet_and_daily_board(self):
        """Pre-v5 hourly-only rows must count toward the cutover GMT day's balance."""
        with server.connect() as conn:
            hourly = contests.ensure_period(conn, 'hourly', self.day)
            conn.execute('INSERT INTO predictions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
                         ('v4-spend', 1, 'v4-spend', 'BTC', '60-0', 'up', self.day, self.day + 3600,
                          100, 50, 1000, 250000, self.day + 60))
            conn.execute('INSERT INTO settlements VALUES(?,?,?,?,?,?)',
                         ('v4-spend', 101, 'up', 0, self.day + 3601, 'test'))
            # Match v4 enter(): daily_id left NULL.
            conn.execute('INSERT INTO contest_entries VALUES(?,?,?)', ('v4-spend', None, hourly['id']))
            broken = contests.wallet(conn, 1, self.day + 100)
            self.assertEqual(broken['spent_cents'], 0)
            self.assertEqual(broken['playedHours'], 0)
        server.initialize()
        server.initialize()
        with server.connect() as conn:
            linked = conn.execute("SELECT daily_id FROM contest_entries WHERE prediction_id='v4-spend'").fetchone()[0]
            self.assertIsNotNone(linked)
            wallet = contests.wallet(conn, 1, self.day + 100)
            self.assertEqual(wallet['playedHours'], 1)
            self.assertEqual(wallet['spent_cents'], 250000)
            self.assertEqual(wallet['remaining_cents'], 1750000)
            board = contests.dashboard(conn, 1, self.day + 100, kind='daily')
            self.assertEqual(board['daily']['participants'], 1)
            self.assertEqual(board['daily']['mine']['predictions'], 1)
            self.assertEqual(conn.execute('PRAGMA foreign_key_check').fetchall(), [])

    def test_pending_results_delay_winners_and_finalization_is_idempotent(self):
        with server.connect() as conn:
            self.entry(conn, 'settled', user=1, payout=100000)
            self.entry(conn, 'pending', user=2)
            contests.finalize(conn, self.day + 90000)
            self.assertEqual(conn.execute('SELECT count(*) FROM contest_results').fetchone()[0], 0)
            conn.execute('INSERT INTO settlements VALUES(?,?,?,?,?,?)', ('pending', 101, 'up', 100000, self.day + 90001, 'test'))
            contests.finalize(conn, self.day + 90002)
            contests.finalize(conn, self.day + 90003)
            results = conn.execute('SELECT * FROM contest_results').fetchall()
            # Hourly and daily contests both finalize once entries settle.
            self.assertEqual(len(results), 4)
            self.assertTrue(all(row['rank'] == 1 and row['score_cents'] == 50000 for row in results))

    def test_reserved_pools_split_once_and_private_references_stay_private(self):
        with server.connect() as conn:
            contests.reserve_prize(conn, 'hourly', self.day, 'gift_card', 501, 'Test award', 'PRIVATE-RESERVE', now=self.day - 1)
            self.entry(conn, 'tie-1', user=1, payout=100000)
            self.entry(conn, 'tie-2', user=2, payout=100000)
            contests.finalize(conn, self.day + 3601)
            contests.finalize(conn, self.day + 3602)
            gifts = conn.execute("SELECT * FROM contest_prizes WHERE kind='gift_card' ORDER BY user_id").fetchall()
            self.assertEqual([p['amount'] for p in gifts], [251, 250])
            self.assertEqual(conn.execute('SELECT count(*) FROM contest_prizes').fetchone()[0], 2)
            prize_id = gifts[0]['id']
            with self.assertRaises(ValueError):
                contests.update_prize(conn, prize_id, 'fulfilled', 'too-soon')
            contests.update_prize(conn, prize_id, 'approved', 'Verified eligibility')
            contests.update_prize(conn, prize_id, 'fulfilled', 'PRIVATE-DELIVERY')
            contests.update_prize(conn, prize_id, 'fulfilled', 'PRIVATE-DELIVERY')
            self.assertEqual(conn.execute('SELECT count(*) FROM contest_prize_events WHERE prize_id=?', (prize_id,)).fetchone()[0], 3)
            view = contests.dashboard(conn, 1, self.day + 3602)
            self.assertNotIn('PRIVATE', str(view))
            self.assertEqual(len(view['prizes']), 1)
            self.assertNotIn('user_id', view['prizes'][0])

    def test_prizes_cannot_be_added_after_open_and_no_entries_means_no_winner(self):
        with server.connect() as conn:
            with self.assertRaises(ValueError):
                contests.reserve_prize(conn, 'hourly', self.day, 'gift_card', 500, 'Prize', 'Funds', now=self.day)
            contests.reserve_prize(conn, 'hourly', self.day, 'gift_card', 500, 'Prize', 'Funds', now=self.day - 1)
            with self.assertRaises(sqlite3.IntegrityError):
                contests.reserve_prize(conn, 'hourly', self.day, 'gift_card', 999, 'Changed', 'Funds', now=self.day - 1)
            contests.finalize(conn, self.day + 3601)
            self.assertEqual(conn.execute('SELECT count(*) FROM contest_results').fetchone()[0], 0)
            self.assertEqual(conn.execute('SELECT count(*) FROM contest_prizes').fetchone()[0], 0)

    def test_non_gift_card_prizes_are_rejected(self):
        with server.connect() as conn:
            with self.assertRaises(ValueError):
                contests.reserve_prize(conn, 'hourly', self.day, 'ai_credit', 100, 'Unsupported', 'Funds', now=self.day - 1)

    def test_existing_schema_keeps_old_records_but_rejects_new_non_gift_prizes(self):
        with closing(sqlite3.connect(':memory:')) as conn, conn:
            conn.execute("CREATE TABLE contest_prize_plans (contest_id INTEGER, kind TEXT, amount INTEGER, description TEXT, funding_reference TEXT, created_at INTEGER, PRIMARY KEY(contest_id,kind))")
            conn.execute("INSERT INTO contest_prize_plans VALUES(1,'ai_credit',100,'Old record','old',0)")
            contests.initialize(conn)
            self.assertEqual(conn.execute('SELECT count(*) FROM contest_prize_plans').fetchone()[0], 1)
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("INSERT INTO contest_prize_plans VALUES(2,'ai_credit',100,'Unsupported','new',0)")
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("UPDATE contest_prize_plans SET kind='other' WHERE contest_id=1")

    def test_sponsor_configuration_rejects_non_https_or_credentials(self):
        with patch.dict(contests.os.environ, {}, clear=True):
            self.assertEqual(contests.sponsor(), {'enabled': False})
        for url in ['javascript:alert(1)', 'https://user:secret@example.com', 'http://example.com', 'https://[bad']:
            with patch.dict(contests.os.environ, {'P60_SPONSOR_NAME': 'Sponsor', 'P60_SPONSOR_URL': url}, clear=True):
                self.assertFalse(contests.sponsor()['enabled'])
        with patch.dict(contests.os.environ, {'P60_SPONSOR_NAME': 'Sponsor', 'P60_SPONSOR_URL': 'https://example.com'}, clear=True):
            self.assertTrue(contests.sponsor()['enabled'])


class ContestHTTPTest(unittest.TestCase):
    request = server_test.AccountsTest.request

    def setUp(self):
        signup_environment = patch.dict(server.os.environ, {'P60_SIGNUP_CODE': '777'})
        signup_environment.start()
        self.addCleanup(signup_environment.stop)
        self.original_db = server.DB
        self.temp = tempfile.TemporaryDirectory()
        server.DB = Path(self.temp.name) / 'api.sqlite3'
        server.initialize()
        server.AUTH_ATTEMPTS.clear()
        self.http = server.Predict60HTTPServer(('127.0.0.1', 0), server.Handler)
        threading.Thread(target=self.http.serve_forever, daemon=True).start()

    def tearDown(self):
        self.http.shutdown()
        self.http.server_close()
        server.DB = self.original_db
        self.temp.cleanup()

    def test_contest_predictions_settle_without_affecting_practice_balance(self):
        self.assertEqual(self.request('GET', '/api/contests')[0], 401)
        _, initial, cookie = self.request('POST', '/api/signup', {'confirmPassword': 'pass-123', 'signupCode': '777', 'name': 'Player', 'email': 'contest@example.com', 'password': 'pass-123'})
        initial = self.request('GET', '/api/account', cookie=cookie)[1]
        self.assertEqual(initial['contestWallet']['remaining_cents'], 2000000)
        self.assertTrue(initial['contestWallet']['hourGranted'])
        self.assertFalse(initial['contestWallet']['hourBonusPending'])
        csrf = initial['csrf']
        now = int(server.time.time()) // 3600 * 3600 + 120
        start = now // 3600 * 3600
        order = {'mode': 'contest', 'coin': 'BTC', 'marketId': '60-0', 'side': 'up', 'budget': 600, 'requestId': 'contest-http-request-01', 'startsAt': start * 1000}
        with patch('server.time.time', return_value=now), patch('server.candle_close', return_value=100), patch('server.fresh_spot', return_value=101), patch('server.market_up', return_value=50):
            self.assertEqual(self.request('POST', '/api/predictions', order, cookie)[0], 403)
            status, accepted, _ = self.request('POST', '/api/predictions', order, cookie, csrf)
            self.assertEqual(status, 201, accepted)
            self.assertEqual(accepted['user']['balance_cents'], initial['user']['balance_cents'])
            # Daily 10k + hourly-on-play 10k - 600 spent.
            self.assertEqual(accepted['contestWallet']['remaining_cents'], 1940000)
            self.assertEqual(accepted['predictions'][0]['mode'], 'contest')
            self.assertEqual(self.request('POST', '/api/predictions', order, cookie, csrf)[0], 200)
            rejected = dict(order, requestId='contest-http-request-02', side='down', budget=19401)
            self.assertEqual(self.request('POST', '/api/predictions', rejected, cookie, csrf)[0], 400)
            big = dict(order, requestId='contest-http-request-03', side='down', budget=5000)
            status, accepted_big, _ = self.request('POST', '/api/predictions', big, cookie, csrf)
            self.assertEqual(status, 201, accepted_big)
            self.assertEqual(accepted_big['contestWallet']['remaining_cents'], 1440000)
        with patch('server.time.time', return_value=start + 3605), patch('server.candle_close', return_value=101):
            server.settle_due()
            server.settle_due()
            account = self.request('GET', '/api/account', cookie=cookie)[1]
            self.assertEqual(account['user']['balance_cents'], initial['user']['balance_cents'])
            board = self.request('GET', '/api/contests', cookie=cookie)[1]
            completed = next(c for c in board['contests'] if c['kind'] == 'hourly' and c['starts_at'] == start)
            self.assertEqual(completed['state'], 'final')
            self.assertEqual(completed['mine']['rank'], 1)
