from contextlib import closing
import fcntl
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = (Path(__file__).resolve().parents[2] / 'scripts/database.py')


class MaintenanceTest(unittest.TestCase):
    def test_reset_wrapper_clears_selected_database_and_reports_path(self):
        with tempfile.TemporaryDirectory() as folder:
            db = Path(folder) / 'deployed.sqlite3'
            wrapper = SCRIPT.with_name('reset-database.sh')
            command = ['bash', str(wrapper), '--local', '--db', str(db), '--confirm-reset']
            missing = subprocess.run(command, capture_output=True, text=True)
            self.assertNotEqual(missing.returncode, 0)
            self.assertFalse(db.exists())
            subprocess.run([sys.executable, str(SCRIPT), 'init', '--db', str(db)],
                           check=True, capture_output=True)
            with closing(sqlite3.connect(db)) as conn, conn:
                conn.execute("INSERT INTO users(name,email,password_hash,salt,created_at) VALUES('Test','test@example.com','hash','salt',0)")
            result = subprocess.run(command, cwd='/tmp', capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn(f'Resetting database: {db}', result.stdout)
            self.assertIn('users: 0', result.stdout)
            with closing(sqlite3.connect(db)) as conn, conn:
                self.assertEqual(conn.execute('SELECT count(*) FROM users').fetchone()[0], 0)
            saved, = (db.parent / 'backups').glob('*.sqlite3')
            with closing(sqlite3.connect(saved)) as conn, conn:
                self.assertEqual(conn.execute('SELECT count(*) FROM users').fetchone()[0], 1)

    def test_list_usernames_outputs_names_only_and_requires_existing_database(self):
        with tempfile.TemporaryDirectory() as folder:
            db = Path(folder) / 'users.sqlite3'
            script = SCRIPT.with_name('list-usernames.py')
            command = [sys.executable, str(script), '--local', '--db', str(db)]
            result = subprocess.run(command, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(db.exists())
            subprocess.run([sys.executable, str(SCRIPT), 'init', '--db', str(db)],
                           check=True, capture_output=True)
            with closing(sqlite3.connect(db)) as conn, conn:
                for name in ('Zoe', 'Alice'):
                    conn.execute("INSERT INTO users(name,email,password_hash,salt,created_at) VALUES(?,?,?,?,0)",
                                 (name, name + '@example.com', 'private-hash', 'private-salt'))
            result = subprocess.run(command, cwd='/tmp', capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout, 'Alice\nZoe\n')

    def test_init_backup_reset_and_lock(self):
        with tempfile.TemporaryDirectory() as folder:
            db = Path(folder) / 'test.sqlite3'
            def run(*args):
                return subprocess.run([sys.executable, str(SCRIPT), *args, '--db', str(db)], cwd='/tmp', capture_output=True, text=True)
            self.assertEqual(run('init').returncode, 0)
            with closing(sqlite3.connect(db)) as conn, conn:
                conn.execute("INSERT INTO users(name,email,password_hash,salt,created_at) VALUES('Test','test@example.com','hash','salt',0)")
                conn.execute("UPDATE coins SET name='Edited' WHERE symbol='BTC'")
            self.assertEqual(run('init').returncode, 0)
            with closing(sqlite3.connect(db)) as conn, conn:
                self.assertEqual(conn.execute('SELECT count(*) FROM users').fetchone()[0], 1)
                self.assertEqual(conn.execute("SELECT name FROM coins WHERE symbol='BTC'").fetchone()[0], 'Edited')
            self.assertEqual(run('status').returncode, 0)
            self.assertNotEqual(run('reset').returncode, 0)
            with open(str(db) + '.lock', 'a') as lock:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                self.assertNotEqual(run('reset', '--confirm-reset').returncode, 0)
                self.assertNotEqual(run('init').returncode, 0)
                self.assertEqual(run('backup').returncode, 0)
            self.assertEqual(run('reset', '--confirm-reset').returncode, 0)
            with closing(sqlite3.connect(db)) as conn, conn:
                self.assertEqual(conn.execute('SELECT count(*) FROM users').fetchone()[0], 0)
                self.assertEqual(conn.execute("SELECT name FROM coins WHERE symbol='BTC'").fetchone()[0], 'Bitcoin')
                self.assertEqual(conn.execute("SELECT enabled FROM coins WHERE symbol='SHIB'").fetchone()[0], 1)
                trump = conn.execute("SELECT enabled FROM coins WHERE symbol='TRUMP'").fetchone()
                self.assertTrue(trump is None or trump[0] == 0)
                self.assertEqual(conn.execute('PRAGMA integrity_check').fetchone()[0], 'ok')
            backups = list((Path(folder) / 'backups').glob('*.sqlite3'))
            self.assertEqual(len(backups), 2)
            for saved in backups:
                self.assertEqual(saved.stat().st_mode & 0o777, 0o600)
                with closing(sqlite3.connect(saved)) as conn, conn:
                    self.assertEqual(conn.execute('SELECT count(*) FROM users').fetchone()[0], 1)

    def test_backup_includes_uncheckpointed_wal_pages(self):
        with tempfile.TemporaryDirectory() as folder:
            db = Path(folder) / 'wal.sqlite3'
            subprocess.run([sys.executable, str(SCRIPT), 'init', '--db', str(db)], check=True, capture_output=True)
            writer = sqlite3.connect(db)
            writer.execute('PRAGMA journal_mode=WAL')
            writer.execute('PRAGMA wal_autocheckpoint=0')
            writer.execute("INSERT INTO users(name,email,password_hash,salt,created_at) VALUES('Wal','wal@example.com','hash','salt',1)")
            writer.commit()
            try:
                result = subprocess.run([sys.executable, str(SCRIPT), 'backup', '--db', str(db)],
                                        capture_output=True, text=True)
            finally:
                writer.close()
            self.assertEqual(result.returncode, 0, result.stderr)
            saved = Path(result.stdout.split('Backup saved: ', 1)[1].strip())
            with closing(sqlite3.connect(saved)) as conn:
                self.assertEqual(conn.execute("SELECT name FROM users").fetchone()[0], 'Wal')

    def test_failed_integrity_check_deletes_the_partial_backup(self):
        import importlib.util
        with tempfile.TemporaryDirectory() as folder:
            db = Path(folder) / 'checked.sqlite3'
            subprocess.run([sys.executable, str(SCRIPT), 'init', '--db', str(db)], check=True, capture_output=True)
            spec = importlib.util.spec_from_file_location('p60_database_maintenance', SCRIPT)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            module.integrity_ok = lambda connection: False
            with self.assertRaisesRegex(ValueError, 'Backup integrity check failed'):
                module.backup(db)
            self.assertEqual(list((db.parent / 'backups').glob('*.sqlite3')), [])


if __name__ == '__main__':
    unittest.main()
