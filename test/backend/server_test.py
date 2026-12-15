import http.client
import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
import server


class AccountsTest(unittest.TestCase):
    def setUp(self):
        # Settlement tests advance time and finalize contests; isolate each scenario.
        server.DB = Path(self.temp.name) / f'{self._testMethodName}.sqlite3'
        server.initialize()
        server.AUTH_ATTEMPTS.clear()
        # Never let a developer's saved organizer code influence account tests.
        local_config = patch.object(server, 'ROOT', Path(self.temp.name) / 'checkout')
        local_config.start()
        self.addCleanup(local_config.stop)
        self.signup_environment = patch.dict(server.os.environ, {'P60_SIGNUP_CODE': '777'})
        self.signup_environment.start()
        self.addCleanup(self.signup_environment.stop)

    @classmethod
    def setUpClass(cls):
        cls.signup_policy=patch.object(server.CONST, 'SIGNUP_CODE_REQUIRED', True)
        cls.signup_policy.start()
        cls.oil_config=patch('oilprice_api.configured',return_value=False)
        cls.oil_config.start()
        cls.temp = tempfile.TemporaryDirectory()
        cls.original_db = server.DB
        server.DB = Path(cls.temp.name) / 'test.sqlite3'
        server.initialize()
        cls.http = server.Predict60HTTPServer(('127.0.0.1', 0), server.Handler)
        threading.Thread(target=cls.http.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.signup_policy.stop()
        cls.http.shutdown()
        cls.http.server_close()
        cls.temp.cleanup()
        server.DB = cls.original_db
        cls.oil_config.stop()

    def request(self, method, path, data=None, cookie='', csrf='', extra_headers=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.http.server_port)
        headers = {'Content-Type': 'application/json', 'Cookie': cookie, 'X-CSRF-Token': csrf}
        headers.update(extra_headers or {})
        conn.request(method, path, json.dumps(data) if data is not None else None, headers)
        response = conn.getresponse()
        raw = response.read()
        self.last_headers = dict(response.getheaders())
        payload = json.loads(raw) if response.getheader('Content-Type', '').startswith('application/json') else raw
        result = response.status, payload, response.getheader('Set-Cookie', '').split(';')[0]
        conn.close()
        return result

    def test_google_state_cookie_does_not_hide_predict60_session(self):
        status, _, cookie = self.request('POST', '/api/signup', {
            'name': 'Cookie test', 'email': 'cookie@example.com', 'password': 'test-password',
            'confirmPassword': 'test-password', 'signupCode': '777'})
        self.assertEqual(status, 200)
        combined = 'g_state={"i_l":0,"i_ll":123}; ' + cookie
        self.assertEqual(self.request('GET', '/api/account', cookie=combined)[0], 200)
        self.assertEqual(self.request('GET', '/categories.html', cookie=combined)[0], 200)
        status, _, replacement = self.request('POST', '/api/login', {
            'email': 'cookie@example.com', 'password': 'test-password'}, cookie=combined)
        self.assertEqual(status, 200)
        self.assertEqual(self.request('GET', '/api/account', cookie=cookie)[0], 401)
        self.assertEqual(self.request('GET', '/api/account', cookie=replacement)[0], 200)

    def test_signup_code_fields_follow_server_policy_and_cache_revalidates(self):
        self.assertEqual(self.request('GET', '/signup.html')[0], 200)
        etag = self.last_headers['ETag']
        with patch.object(server.CONST, 'SIGNUP_CODE_REQUIRED', False):
            for encoding in ('identity', 'gzip'):
                status, body, _ = self.request('GET', '/signup.html', extra_headers={
                    'Accept-Encoding': encoding, 'If-None-Match': etag})
                self.assertEqual(status, 200)
                if encoding == 'gzip':
                    body = server.gzip.decompress(body)
                self.assertNotIn(b'id="signup-code"', body)
                self.assertNotIn(b'id="google-signup-code"', body)
                self.assertIn(b'name="website"', body)
        status, body, _ = self.request('GET', '/signup.html')
        self.assertEqual(status, 200)
        self.assertIn(b'id="signup-code"', body)

    def test_password_storage_uses_unique_salted_scrypt_hashes(self):
        password = 'same-password'
        for index in range(2):
            response = self.request('POST', '/api/signup', {
                'name': f'Hash {index}', 'email': f'hash-{index}@example.com',
                'password': password, 'confirmPassword': password, 'signupCode': '777'})
            self.assertEqual(response[0], 200)
        with server.connect() as conn:
            rows = conn.execute('SELECT password_hash,salt FROM users ORDER BY id').fetchall()
        self.assertEqual(len(rows), 2)
        self.assertNotEqual(rows[0]['salt'], rows[1]['salt'])
        self.assertNotEqual(rows[0]['password_hash'], rows[1]['password_hash'])
        for row in rows:
            self.assertNotEqual(row['password_hash'], password)
            self.assertEqual(len(bytes.fromhex(row['salt'])), 16)
            expected = server.hashlib.scrypt(password.encode(), salt=bytes.fromhex(row['salt']),
                                             n=16384, r=8, p=1).hex()
            self.assertEqual(row['password_hash'], expected)

    def test_prediction_budget_uses_available_balance_without_per_order_cap(self):
        _, _, cookie = self.request('POST', '/api/signup', {'confirmPassword': 'pass-cap', 'signupCode': '777',
            'name': 'Cap', 'email': 'cap@example.com', 'password': 'pass-cap',
        })
        before = self.request('GET', '/api/account', cookie=cookie)[1]
        csrf = before['csrf']
        now = int(server.time.time()) // 3600 * 3600 + 300
        start = now // 3600 * 3600
        order = {'coin': 'BTC', 'marketId': '60-0', 'side': 'up',
                 'startsAt': start * 1000, 'requestId': 'credit-cap-request-0001'}
        with patch('server.time.time', return_value=now), patch('server.candle_close', return_value=100), patch('server.fresh_spot', return_value=101), patch('server.market_up', return_value=68):
            for budget in (0, 0.5, -1):
                status, error, _ = self.request('POST', '/api/predictions', dict(order, budget=budget), cookie, csrf)
                self.assertEqual(status, 400)
                self.assertIn('at least 1 credit', error['error'])
            over = self.request('POST', '/api/predictions', dict(order, budget=20001, requestId='credit-cap-request-over'), cookie, csrf)
            self.assertEqual(over[0], 400)
            unchanged = self.request('GET', '/api/account', cookie=cookie)[1]
            self.assertEqual(unchanged['user']['balance_cents'], before['user']['balance_cents'])
            self.assertEqual(unchanged['predictions'], [])
            self.assertEqual(unchanged['contestWallet']['spent_cents'], 0)
            status, accepted, _ = self.request('POST', '/api/predictions', dict(order, budget=5000), cookie, csrf)
            self.assertEqual(status, 201, accepted)
            self.assertEqual(accepted['user']['balance_cents'], before['user']['balance_cents'])
            self.assertEqual(accepted['contestWallet']['remaining_cents'], 1500000)
            self.assertEqual(accepted['contestWallet']['spent_cents'], 500000)

    def test_signup_requires_exact_secret_code_and_creates_nothing_on_failure(self):
        server.AUTH_ATTEMPTS.clear()
        payload = {'confirmPassword': 'pass-invite', 'name': 'Invited', 'email': 'invite-code@example.com', 'password': 'pass-invite'}
        with server.connect() as conn:
            users_before = conn.execute('SELECT count(*) FROM users').fetchone()[0]
            sessions_before = conn.execute('SELECT count(*) FROM sessions').fetchone()[0]
        for value in (None, '', 'wrong', '777 ', '７７７', 777, True, ['777']):
            data = dict(payload)
            if value is not None:
                data['signupCode'] = value
            status, response, cookie = self.request('POST', '/api/signup', data)
            self.assertEqual(status, 403, response)
            self.assertEqual(response, {'error': 'Invalid signup code.'})
            self.assertEqual(cookie, '')
        with server.connect() as conn:
            self.assertEqual(conn.execute('SELECT count(*) FROM users').fetchone()[0], users_before)
            self.assertEqual(conn.execute('SELECT count(*) FROM sessions').fetchone()[0], sessions_before)
        status, _, cookie = self.request('POST', '/api/signup', dict(payload, signupCode='777'))
        self.assertEqual(status, 200)
        self.assertTrue(cookie)
        self.assertEqual(self.request('POST', '/api/login', {'email': payload['email'], 'password': payload['password']})[0], 200)
        server.AUTH_ATTEMPTS.clear()

    def test_signup_password_length_and_confirmation(self):
        server.AUTH_ATTEMPTS.clear()
        base = {'name': 'Password rules', 'email': 'password-rules@example.com', 'signupCode': '777'}
        for password, confirmation in [('short77', 'short77'), ('x' * 17, 'x' * 17), ('valid888', None), ('valid888', 'mismatch'), ('valid888', 123)]:
            payload = dict(base, password=password)
            if confirmation is not None:
                payload['confirmPassword'] = confirmation
            status, _, cookie = self.request('POST', '/api/signup', payload)
            self.assertEqual(status, 400)
            self.assertEqual(cookie, '')
        with server.connect() as conn:
            self.assertIsNone(conn.execute('SELECT id FROM users WHERE email=?', (base['email'],)).fetchone())
        for length in (8, 16):
            password = 'p' * length
            payload = dict(base, email=f'password-{length}@example.com', password=password, confirmPassword=password)
            status, _, _ = self.request('POST', '/api/signup', payload)
            self.assertEqual(status, 200)
            self.assertEqual(self.request('POST', '/api/login', {'email': payload['email'], 'password': password})[0], 200)
        # Existing accounts with longer passwords must remain able to sign in.
        legacy = 'existing-long-password'
        with server.connect() as conn:
            salt = conn.execute('SELECT salt FROM users WHERE email=?', ('password-16@example.com',)).fetchone()[0]
            digest = server.hashlib.scrypt(legacy.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()
            conn.execute('UPDATE users SET password_hash=? WHERE email=?', (digest, 'password-16@example.com'))
        self.assertEqual(self.request('POST', '/api/login', {'email': 'password-16@example.com', 'password': legacy})[0], 200)
        server.AUTH_ATTEMPTS.clear()

    def test_signup_uses_environment_and_unconfigured_signup_does_not_block_login(self):
        server.AUTH_ATTEMPTS.clear()
        payload = {'name': 'Configured', 'email': 'env-code@example.com', 'password': 'pass-env', 'confirmPassword': 'pass-env', 'signupCode': '777'}
        with patch.dict(server.os.environ, {'P60_SIGNUP_CODE': 'different-code'}):
            self.assertEqual(self.request('POST', '/api/signup', payload)[0], 403)
            status, _, _ = self.request('POST', '/api/signup', dict(payload, signupCode='different-code'))
            self.assertEqual(status, 200)
        for settings in ({}, {'P60_SIGNUP_CODE': ''}):
            with patch.dict(server.os.environ, settings, clear=True):
                status, response, cookie = self.request('POST', '/api/signup', dict(payload, email='blocked@example.com', signupCode=''))
                self.assertEqual(status, 503)
                self.assertEqual(response, {'error': 'Signup is currently unavailable.'})
                self.assertEqual(cookie, '')
                self.assertEqual(self.request('POST', '/api/login', {'email': payload['email'], 'password': payload['password']})[0], 200)
        with server.connect() as conn:
            self.assertIsNone(conn.execute('SELECT id FROM users WHERE email=?', ('blocked@example.com',)).fetchone())
        server.AUTH_ATTEMPTS.clear()

    def test_change_password_validation_and_session_revocation(self):
        server.AUTH_ATTEMPTS.clear()
        credentials = {'email': 'change-password@example.com', 'password': 'old-password'}
        self.assertEqual(self.request('POST', '/api/signup', dict(credentials, name='Password', signupCode='777', confirmPassword='old-password'))[0], 200)
        _, _, cookie = self.request('POST', '/api/login', credentials)
        _, _, other = self.request('POST', '/api/login', credentials)
        csrf = self.request('GET', '/api/account', cookie=cookie)[1]['csrf']
        payload = {'currentPassword': 'old-password', 'newPassword': 'new-password', 'confirmPassword': 'new-password'}
        self.assertEqual(self.request('POST', '/api/change-password', payload)[0], 401)
        self.assertEqual(self.request('POST', '/api/change-password', payload, cookie)[0], 403)
        for changes, expected in [({'currentPassword': 'wrong-password'}, 403), ({'newPassword': 'short'}, 400), ({'newPassword': 'x' * 17}, 400), ({'confirmPassword': 'different'}, 400), ({'currentPassword': None}, 400)]:
            self.assertEqual(self.request('POST', '/api/change-password', dict(payload, **changes), cookie, csrf)[0], expected)
        self.assertEqual(self.request('GET', '/api/account', cookie=other)[0], 200)
        self.assertEqual(self.request('POST', '/api/change-password', payload, cookie, csrf)[0], 200)
        self.assertEqual(self.request('GET', '/api/account', cookie=cookie)[0], 200)
        self.assertEqual(self.request('GET', '/api/account', cookie=other)[0], 401)
        self.assertEqual(self.request('POST', '/api/login', credentials)[0], 401)
        self.assertEqual(self.request('POST', '/api/login', dict(credentials, password='new-password'))[0], 200)
        with patch.dict(server.AUTH_ATTEMPTS, {'127.0.0.1': [server.time.time()] * 20}, clear=True):
            self.assertEqual(self.request('POST', '/api/change-password', payload, cookie, csrf)[0], 429)
        server.AUTH_ATTEMPTS.clear()

    def test_password_hashing_allows_other_database_writers(self):
        server.AUTH_ATTEMPTS.clear()
        credentials = {'email': 'hash-lock@example.com', 'password': 'old-password'}
        status, _, cookie = self.request('POST', '/api/signup', dict(credentials, name='Hash lock', signupCode='777', confirmPassword='old-password'))
        self.assertEqual(status, 200)
        account = self.request('GET', '/api/account', cookie=cookie)[1]
        original = server.hashlib.scrypt

        def hashing(*args, **kwargs):
            with server.connect() as conn:
                conn.execute('PRAGMA busy_timeout=10')
                conn.execute('BEGIN IMMEDIATE')
            return original(*args, **kwargs)

        payload = {'currentPassword': 'old-password', 'newPassword': 'new-password', 'confirmPassword': 'new-password'}
        with patch('server.hashlib.scrypt', side_effect=hashing) as hashed:
            self.assertEqual(self.request('POST', '/api/change-password', payload, cookie, account['csrf'])[0], 200)
            self.assertEqual(hashed.call_count, 2)

    def test_password_change_rejects_concurrent_credentials_or_session_change(self):
        original = server.hashlib.scrypt
        for revoke in (False, True):
            with self.subTest(revoke=revoke):
                server.AUTH_ATTEMPTS.clear()
                credentials = {'email': f'hash-race-{revoke}@example.com', 'password': 'old-password'}
                status, _, cookie = self.request('POST', '/api/signup', dict(credentials, name='Hash race', signupCode='777', confirmPassword='old-password'))
                self.assertEqual(status, 200)
                account = self.request('GET', '/api/account', cookie=cookie)[1]
                calls = 0

                def hashing(*args, **kwargs):
                    nonlocal calls
                    calls += 1
                    if calls == 2:
                        with server.connect() as conn:
                            if revoke:
                                conn.execute('DELETE FROM sessions WHERE user_id=?', (account['user']['id'],))
                            else:
                                conn.execute("UPDATE users SET password_hash='concurrent-change' WHERE id=?", (account['user']['id'],))
                    return original(*args, **kwargs)

                payload = {'currentPassword': 'old-password', 'newPassword': 'new-password', 'confirmPassword': 'new-password'}
                with patch('server.hashlib.scrypt', side_effect=hashing):
                    self.assertEqual(self.request('POST', '/api/change-password', payload, cookie, account['csrf'])[0], 409)
                self.assertEqual(self.request('POST', '/api/login', dict(credentials, password='new-password'))[0], 401)

    def test_health_check_verifies_database(self):
        status, payload, _ = self.request('GET', '/healthz')
        self.assertEqual((status, payload), (200, {'ok': True}))
        self.assertEqual(self.last_headers['Cache-Control'], 'no-store')
        with tempfile.TemporaryDirectory() as directory, patch('server.DB', Path(directory) / 'empty.sqlite3'):
            self.assertEqual(self.request('GET', '/healthz')[0], 503)

    def test_https_origin_sets_matching_secure_login_and_logout_cookies(self):
        with patch.dict(server.os.environ, {'P60_HOST': 'https://predict60.com', 'P60_SIGNUP_CODE': '777'}, clear=True):
            status, _, cookie = self.request('POST', '/api/signup', {'confirmPassword': 'pass-secure', 'signupCode': '777',
                'name': 'Secure', 'email': 'secure@example.com', 'password': 'pass-secure',
            })
            self.assertEqual(status, 200)
            login_cookie = self.last_headers['Set-Cookie']
            for attribute in ('HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=604800', 'Secure'):
                self.assertIn(attribute, login_cookie)
            self.assertEqual(self.last_headers['Strict-Transport-Security'],
                             'max-age=31536000')
            csrf = self.request('GET', '/api/account', cookie=cookie)[1]['csrf']
            self.assertEqual(self.request('POST', '/api/logout', {}, cookie, csrf)[0], 200)
            logout_cookie = self.last_headers['Set-Cookie']
            for attribute in ('HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=0', 'Secure'):
                self.assertIn(attribute, logout_cookie)

    def test_local_http_cookie_is_not_forced_secure(self):
        with patch.dict(server.os.environ, {}, clear=True):
            self.assertNotIn('Secure', server.session_cookie('token', 60))
        with patch.dict(server.os.environ, {'P60_SECURE_COOKIES': 'true'}, clear=True):
            self.assertIn('Secure', server.session_cookie('token', 60))

    def test_deployment_environment_validation(self):
        valid = {
            'P60_HOST': 'https://predict60.com',
            'P60_TRUSTED_PROXIES': '127.0.0.1,::1',
            'P60_SECURE_COOKIES': 'true',
        }
        with patch.dict(server.os.environ, valid, clear=True):
            server.validate_environment()
        for variable, value in (
            ('P60_HOST', 'https://predict60.com/path'),
            ('P60_HOST', 'https://predict60.com/'),
            ('P60_HOST', 'ftp://predict60.com'),
            ('P60_TRUSTED_PROXIES', 'not-an-ip'),
            ('P60_SECURE_COOKIES', 'sometimes'),
        ):
            with self.subTest(variable=variable, value=value), patch.dict(
                    server.os.environ, {variable: value}, clear=True):
                with self.assertRaises(ValueError):
                    server.validate_environment()

    def test_forwarded_client_is_used_only_from_a_trusted_proxy(self):
        server.AUTH_ATTEMPTS.clear()
        headers = {'X-Forwarded-For': '203.0.113.25'}
        with patch.dict(server.os.environ, {'P60_TRUSTED_PROXIES': '127.0.0.1'}, clear=True):
            self.request('POST', '/api/login', {
                'email': 'missing@example.com', 'password': 'wrong-password',
            }, extra_headers=headers)
        self.assertIn('203.0.113.25', server.AUTH_ATTEMPTS)
        self.assertNotIn('127.0.0.1', server.AUTH_ATTEMPTS)
        server.AUTH_ATTEMPTS.clear()
        with patch.dict(server.os.environ, {}, clear=True):
            self.request('POST', '/api/login', {
                'email': 'missing@example.com', 'password': 'wrong-password',
            }, extra_headers=headers)
        self.assertIn('127.0.0.1', server.AUTH_ATTEMPTS)

    def test_public_origin_override_accepts_https_and_rejects_other_origins(self):
        with patch.dict('os.environ', {'P60_HOST': 'https://predict60.com'}):
            for path in ('/api/signup', '/api/login', '/api/logout', '/api/predictions'):
                for origin, expected in (
                    ('https://predict60.com', 415),
                    ('http://predict60.com', 403),
                    ('https://predict60.com.evil.example', 403),
                    ('https://evil.example', 403),
                    ('null', 403),
                    (f'http://127.0.0.1:{self.http.server_port}', 403),
                ):
                    with self.subTest(path=path, origin=origin):
                        # Unsupported content type proves accepted origins reach the next validation.
                        status, _, _ = self.request('POST', path, {}, extra_headers={
                            'Origin': origin, 'Content-Type': 'text/plain',
                        })
                        self.assertEqual(status, expected)

    def test_additional_public_origin_accepts_alias_and_rejects_lookalikes(self):
        with patch.dict('os.environ', {
            'P60_HOST': 'https://predict60.com',
            'P60_ADDITIONAL_ORIGINS': 'https://predict60.free-vibe.com,http://localhost:8085',
        }):
            for origin, expected in (
                ('https://predict60.com', 415),
                ('https://predict60.free-vibe.com', 415),
                ('http://localhost:8085', 415),
                ('http://localhost:8086', 403),
                ('http://localhost.evil.example:8085', 403),
                ('http://predict60.free-vibe.com', 403),
                ('https://predict60.free-vibe.com.evil.example', 403),
            ):
                with self.subTest(origin=origin):
                    status, _, _ = self.request('POST', '/api/login', {}, extra_headers={
                        'Origin': origin, 'Content-Type': 'text/plain',
                    })
                    self.assertEqual(status, expected)
            with patch.dict('os.environ', {'P60_ADDITIONAL_ORIGINS': 'https://alias.example/path'}):
                with self.assertRaises(ValueError):
                    server.validate_environment()

    def test_origin_default_and_absent_origin_preserve_existing_behavior(self):
        for configuration in (None, ''):
            with patch.dict('os.environ'):
                if configuration is None:
                    server.os.environ.pop('P60_HOST', None)
                else:
                    server.os.environ['P60_HOST'] = configuration
                for origin, expected in (
                    (f'http://127.0.0.1:{self.http.server_port}', 415),
                    ('https://predict60.com', 403),
                    (None, 415),
                ):
                    with self.subTest(configuration=configuration, origin=origin):
                        headers = {'Content-Type': 'text/plain'}
                        if origin is not None:
                            headers['Origin'] = origin
                        self.assertEqual(self.request('POST', '/api/login', {}, extra_headers=headers)[0], expected)
        with patch.dict('os.environ', {'P60_HOST': 'https://predict60.com'}):
            self.assertEqual(self.request('POST', '/api/login', {}, extra_headers={'Content-Type': 'text/plain'})[0], 415)

    def test_five_minute_predictions_accept_all_twelve_intervals_and_settle(self):
        _, _, cookie = self.request('POST', '/api/signup', {
            'name': 'Five minute', 'email': 'five@example.com', 'password': 'pass-five',
            'confirmPassword': 'pass-five', 'signupCode': '777'})
        account = self.request('GET', '/api/account', cookie=cookie)[1]
        csrf = account['csrf']
        hour = int(server.time.time()) // 3600 * 3600
        for index in range(12):
            start = hour + index * 300
            order = {'coin': 'BTC', 'marketId': f'5-{index}', 'side': 'up', 'budget': 1,
                     'requestId': f'five-minute-request-{index:04}', 'startsAt': start * 1000}
            with patch('server.time.time', return_value=start + 20), patch('server.candle_close', return_value=100), patch('server.fresh_spot', return_value=100), patch('server.market_up', return_value=50):
                status, saved, _ = self.request('POST', '/api/predictions', order, cookie, csrf)
                self.assertEqual(status, 201, saved)
                prediction = next(p for p in saved['predictions'] if p['market_id'] == f'5-{index}')
                self.assertEqual(prediction['starts_at'], start)
                self.assertEqual(prediction['ends_at'], start + 300)
            with patch('server.time.time', return_value=start + 295):
                status, error, _ = self.request('POST', '/api/predictions',
                    dict(order, requestId=f'five-minute-locked-{index:04}'), cookie, csrf)
                self.assertEqual(status, 400)
                self.assertIn('Betting closed', error['error'])
        with patch('server.time.time', return_value=hour + 3606), patch('server.candle_close', return_value=100):
            server.settle_due()
            settled = self.request('GET', '/api/account', cookie=cookie)[1]['predictions']
        self.assertEqual(len(settled), 12)
        self.assertTrue(all(p['outcome'] == 'up' and p['payout_cents'] == 200 for p in settled))
        catalog = self.request('GET', '/api/coins', cookie=cookie)[1]
        for index in range(12):
            self.assertEqual(catalog['marketConfig']['quotes'][f'5-{index}'], 50)
        for market in ('5-12', '5--1', '1-60'):
            rejected = self.request('POST', '/api/predictions', dict(order, marketId=market), cookie, csrf)
            self.assertEqual(rejected[0], 400)

    def test_one_minute_crypto_predictions_are_not_offered_or_accepted(self):
        _, _, cookie = self.request('POST', '/api/signup', {
            'name': 'Removed duration', 'email': 'minute@example.com', 'password': 'pass-minute',
            'confirmPassword': 'pass-minute', 'signupCode': '777'})
        account = self.request('GET', '/api/account', cookie=cookie)[1]
        hour = int(server.time.time()) // 3600 * 3600
        for index in range(60):
            order = {'coin': 'BTC', 'marketId': f'1-{index}', 'side': 'up', 'budget': 1,
                     'requestId': f'removed-minute-{index:04}', 'startsAt': (hour+index*60)*1000}
            self.assertEqual(self.request('POST', '/api/predictions', order, cookie, account['csrf'])[0], 400)
        quotes = self.request('GET', '/api/coins', cookie=cookie)[1]['marketConfig']['quotes']
        self.assertFalse(any(key.startswith('1-') for key in quotes))
        # Hourly playfield (19) plus Interval-only long plays: 6×4h + 2×12h + 1×24h.
        self.assertEqual(len(quotes), 28)
        self.assertEqual(self.request('GET', '/api/account', cookie=cookie)[1]['predictions'], [])

    def test_supported_prediction_durations_accept_current_slots(self):
        """Users can predict 24h, 12h, 4h, 60m, 30m, 15m, and 5m windows."""
        _, _, cookie = self.request('POST', '/api/signup', {
            'name': 'All durations', 'email': 'durations@example.com', 'password': 'pass-durations',
            'confirmPassword': 'pass-durations', 'signupCode': '777'})
        account = self.request('GET', '/api/account', cookie=cookie)[1]
        csrf = account['csrf']
        quotes = self.request('GET', '/api/coins', cookie=cookie)[1]['marketConfig']['quotes']
        cases = (
            (5, 300, 'hour'),
            (15, 900, 'hour'),
            (30, 1800, 'hour'),
            (60, 3600, 'hour'),
            (240, 14400, 'day'),
            (720, 43200, 'day'),
            (1440, 86400, 'day'),
        )
        for minutes, span, period in cases:
            with self.subTest(minutes=minutes):
                slots = 1440 // minutes if period == 'day' else 60 // minutes
                for index in range(slots):
                    self.assertIn(f'{minutes}-{index}', quotes)
                self.assertNotIn(f'{minutes}-{slots}', quotes)

                # Stay near wall-clock so the signup session cookie remains valid under time patches.
                wall = int(server.time.time())
                if period == 'day':
                    day = wall // 86400 * 86400
                    index = min((wall - day) // span, slots - 1)
                    start = day + index * span
                else:
                    hour = wall // 3600 * 3600
                    index = min((wall - hour) // span, slots - 1)
                    start = hour + index * span
                now = start + min(60, max(1, span // 4))
                if now >= start + span - 5:
                    now = start + 1
                market_id = f'{minutes}-{index}'
                order = {
                    'coin': 'BTC', 'marketId': market_id, 'side': 'up', 'budget': 1,
                    'requestId': f'duration-{minutes:04}-slot-{index:02}',
                    'startsAt': start * 1000,
                }
                with patch('server.time.time', return_value=now), patch('server.candle_close', return_value=100), \
                     patch('server.fresh_spot', return_value=101), patch('server.market_up', return_value=50):
                    status, saved, _ = self.request('POST', '/api/predictions', order, cookie, csrf)
                    self.assertEqual(status, 201, saved)
                    prediction = next(p for p in saved['predictions'] if p['market_id'] == market_id)
                    self.assertEqual(prediction['starts_at'], start)
                    self.assertEqual(prediction['ends_at'], start + span)
                    self.assertEqual(prediction['mode'], 'contest')

                locked = dict(order, requestId=f'duration-{minutes:04}-locked-{index:02}')
                with patch('server.time.time', return_value=start + span - 3), patch('server.candle_close', return_value=100), \
                     patch('server.fresh_spot', return_value=101), patch('server.market_up', return_value=50):
                    status, error, _ = self.request('POST', '/api/predictions', locked, cookie, csrf)
                    self.assertEqual(status, 400)
                    self.assertIn('Betting closed', error['error'])

        predictions = self.request('GET', '/api/account', cookie=cookie)[1]['predictions']
        self.assertEqual(len(predictions), len(cases))
        self.assertEqual({p['market_id'].split('-')[0] for p in predictions},
                         {str(minutes) for minutes, _, _ in cases})

    def test_legacy_one_minute_predictions_still_settle_and_remain_in_history(self):
        _, _, cookie = self.request('POST', '/api/signup', {
            'name': 'Legacy duration', 'email': 'legacy-minute@example.com', 'password': 'pass-minute',
            'confirmPassword': 'pass-minute', 'signupCode': '777'})
        account = self.request('GET', '/api/account', cookie=cookie)[1]
        hour = int(server.time.time()) // 3600 * 3600
        with server.connect() as conn:
            conn.execute('INSERT INTO predictions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
                         ('legacy-minute',account['user']['id'],'legacy-minute-request','BTC','1-0',
                          'up',hour,hour+60,100,50,2,100,hour))
        with patch('server.time.time', return_value=hour+66), patch('server.candle_close', return_value=101):
            server.settle_due()
            predictions = self.request('GET', '/api/account', cookie=cookie)[1]['predictions']
        self.assertEqual(len(predictions), 1)
        self.assertEqual(predictions[0]['market_id'], '1-0')
        self.assertEqual(predictions[0]['outcome'], 'up')
        self.assertEqual(predictions[0]['payout_cents'], 200)

    def test_account_prediction_settlement_lifecycle(self):
        status, _, cookie = self.request('POST', '/api/signup', {'confirmPassword': 'pass-123', 'signupCode': '777', 'name': '<Test>', 'email': 'one@example.com', 'password': 'pass-123'})
        self.assertEqual(status, 200)
        self.assertEqual(self.request('GET', '/api/account')[0], 401)
        status, account, _ = self.request('GET', '/api/account', cookie=cookie)
        self.assertEqual(account['user']['balance_cents'], 1000000)
        csrf = account['csrf']
        self.assertEqual(self.request('POST', '/api/predictions', {}, cookie)[0], 403)
        self.assertEqual(self.request('POST', '/api/login', {'email': 'one@example.com', 'password': 'wrong-password'})[0], 401)
        self.assertEqual(self.request('POST', '/api/signup', {'confirmPassword': 'pass-123', 'signupCode': '777', 'name': 'Again', 'email': 'ONE@example.com', 'password': 'pass-123'})[0], 409)
        self.assertEqual(self.request('POST', '/api/login', {'email': 'one@example.com', 'password': 'pass-123'})[0], 200)
        now = int(server.time.time()) // 3600 * 3600 + 300
        start = now // 3600 * 3600
        order = {'coin': 'BTC', 'marketId': '60-0', 'side': 'up', 'budget': 50, 'requestId': 'test-request-00000001', 'startsAt': start * 1000, 'strike': 100, 'cents': 68}
        with patch('server.time.time', return_value=now), patch('server.candle_close', return_value=100), patch('server.fresh_spot', side_effect=ValueError('Price feed stale')):
            self.assertEqual(self.request('POST', '/api/predictions', order, cookie, csrf)[0], 400)
            unchanged = self.request('GET', '/api/account', cookie=cookie)[1]
            self.assertEqual(unchanged['user']['balance_cents'], 1000000)
            self.assertEqual(unchanged['predictions'], [])
        with patch('server.time.time', return_value=now), patch('server.candle_close', return_value=100), patch('server.fresh_spot',return_value=101), patch('server.market_up',return_value=68):
            status, account, _ = self.request('POST', '/api/predictions', order, cookie, csrf)
            self.assertEqual(status, 201, account)
            self.assertEqual(account['user']['balance_cents'], 1000000)
            # Daily 10k + first-hour 10k unlock − 50 credits spent.
            self.assertEqual(account['contestWallet']['remaining_cents'], 1995000)
            self.assertFalse(account['contestWallet']['hourBonusPending'])
            self.assertEqual(len(account['predictions']), 1)
            self.assertEqual(account['user']['historical_points_cents'], 5000)
            status, replay, _ = self.request('POST', '/api/predictions', order, cookie, csrf)
            self.assertEqual(replay['user']['balance_cents'], account['user']['balance_cents'])
            self.assertEqual(replay['contestWallet'], account['contestWallet'])
            self.assertEqual(replay['user']['historical_points_cents'], 5000)
            self.assertEqual(len(replay['predictions']), 1)
            bad = dict(order, requestId='test-request-00000002', budget=0)
            self.assertEqual(self.request('POST', '/api/predictions', bad, cookie, csrf)[0], 400)
            bad = dict(order, requestId='test-request-00000003', startsAt=0)
            self.assertEqual(self.request('POST', '/api/predictions', bad, cookie, csrf)[0], 400)
        with patch('server.time.time', return_value=start + 3606), patch('server.candle_close', side_effect=ValueError('offline')):
            server.settle_due()
        with server.connect() as conn:
            self.assertEqual(conn.execute('SELECT count(*) FROM settlements').fetchone()[0], 0)
        with patch('server.time.time', return_value=start + 3606), patch('server.candle_close', return_value=100), patch('server.fresh_spot',return_value=101), patch('server.market_up',return_value=68):
            server.settle_due()
            server.settle_due()
        _, settled, _ = self.request('GET', '/api/account', cookie=cookie)
        self.assertEqual(settled['user']['balance_cents'], 1000000)
        self.assertEqual(settled['user']['historical_points_cents'], 5000)
        self.assertEqual(settled['predictions'][0]['payout_cents'], 7353)
        self.assertEqual(settled['predictions'][0]['mode'], 'contest')
        self.assertEqual(settled['predictions'][0]['outcome'], 'up')
        status, _, other_cookie = self.request('POST', '/api/signup', {'confirmPassword': 'pass-456', 'signupCode': '777', 'name': 'Other', 'email': 'other@example.com', 'password': 'pass-456'})
        self.assertEqual(status, 200)
        other = self.request('GET', '/api/account', cookie=other_cookie)[1]
        self.assertEqual(other['predictions'], [])
        self.assertEqual(other['user']['historical_points_cents'], 0)
        with server.connect() as conn:
            saved = conn.execute('SELECT password_hash FROM users LIMIT 1').fetchone()[0]
            self.assertNotEqual(saved, 'pass-123')
        self.assertEqual(self.request('POST', '/api/logout', {}, cookie, csrf)[0], 200)
        self.assertEqual(self.request('GET', '/api/account', cookie=cookie)[0], 401)

    def test_historical_points_backfill_on_restart_then_grow_only_when_a_prediction_is_saved(self):
        with server.connect() as conn:
            conn.execute('DROP TRIGGER IF EXISTS historical_points_insert')
            conn.execute('DELETE FROM catalog_migrations WHERE version=10')
            user_id = conn.execute("INSERT INTO users(name,email,password_hash,salt,created_at) VALUES('Hist','hist@example.com','','salt',1)").lastrowid
            conn.execute('INSERT INTO predictions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', ('hist-1', user_id, 'hist-request-00000001', 'BTC', '60-0', 'up', 0, 3600, 100, 50, 10, 2500, 1))
            conn.execute('UPDATE users SET historical_points_cents=0 WHERE id=?', (user_id,))
        server.initialize()
        with server.connect() as conn:
            self.assertEqual(conn.execute('SELECT historical_points_cents FROM users WHERE id=?', (user_id,)).fetchone()[0], 2500)
            conn.execute('INSERT INTO predictions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', ('hist-2', user_id, 'hist-request-00000002', 'BTC', '60-0', 'down', 0, 3600, 100, 40, 10, 1000, 2))
            self.assertEqual(conn.execute('SELECT historical_points_cents FROM users WHERE id=?', (user_id,)).fetchone()[0], 3500)
        server.initialize()
        with server.connect() as conn:
            self.assertEqual(conn.execute('SELECT historical_points_cents FROM users WHERE id=?', (user_id,)).fetchone()[0], 3500)
            self.assertEqual(conn.execute('SELECT count(*) FROM catalog_migrations WHERE version=10').fetchone()[0], 1)

    def test_live_execution_accepts_updated_benchmark_and_quote_until_cutoff(self):
        _, _, cookie = self.request('POST', '/api/signup', {'confirmPassword': 'pass-123', 'signupCode': '777', 'name': 'Live', 'email': 'live@example.com', 'password': 'pass-123'})
        csrf = self.request('GET', '/api/account', cookie=cookie)[1]['csrf']
        start = int(server.time.time()) // 3600 * 3600
        order = {'coin': 'BTC', 'marketId': '60-0', 'side': 'up', 'budget': 50, 'requestId': 'live-request-00000001', 'startsAt': start * 1000, 'strike': 99, 'cents': 10}
        with patch('server.time.time', return_value=start + 3594), patch('server.candle_close', return_value=100), patch('server.fresh_spot', return_value=101), patch('server.market_up', return_value=70):
            status, account, _ = self.request('POST', '/api/predictions', order, cookie, csrf)
            self.assertEqual(status, 201, account)
            with server.connect() as conn:
                saved = conn.execute('SELECT * FROM predictions WHERE request_id=?', (order['requestId'],)).fetchone()
                self.assertEqual(saved['strike'], 100)
                self.assertEqual(saved['cents'], 70)
                self.assertAlmostEqual(saved['contracts'], 5000/70)
                self.assertEqual(saved['cost_cents'], 5000)
            balance = account['user']['balance_cents']
        with patch('server.time.time', return_value=start + 3595):
            order['requestId'] = 'live-request-00000002'
            status, _, _ = self.request('POST', '/api/predictions', order, cookie, csrf)
            self.assertEqual(status, 400)
            self.assertEqual(self.request('GET', '/api/account', cookie=cookie)[1]['user']['balance_cents'], balance)

    def test_same_interval_bets_ignore_poisoned_strikes_and_share_one_outcome(self):
        """Every Down bet on a Down window must win, even if cached opens diverged."""
        _, _, cookie = self.request('POST', '/api/signup', {
            'confirmPassword': 'pass-123', 'signupCode': '777', 'name': 'Shared open',
            'email': 'shared-open@example.com', 'password': 'pass-123'})
        csrf = self.request('GET', '/api/account', cookie=cookie)[1]['csrf']
        start = int(server.time.time()) // 3600 * 3600 + 25 * 60
        end = start + 300
        def benchmark(coin, boundary, source=None, fresh=False):
            if boundary == start:
                return 100
            if boundary == end:
                return 99
            raise AssertionError(f'unexpected boundary {boundary}')
        with patch('server.time.time', return_value=start + 30), patch('server.candle_close', side_effect=benchmark), \
                patch('server.fresh_spot', return_value=98), patch('server.market_up', return_value=40):
            for index in range(3):
                order = {'coin': 'BTC', 'marketId': '5-5', 'side': 'down', 'budget': 100 if index else 1,
                         'requestId': f'shared-open-{index:04}', 'startsAt': start * 1000}
                status, account, _ = self.request('POST', '/api/predictions', order, cookie, csrf)
                self.assertEqual(status, 201, account)
        with server.connect() as conn:
            ids = [row['id'] for row in conn.execute(
                'SELECT id FROM predictions WHERE request_id LIKE ? ORDER BY created_at',
                ('shared-open-%',))]
            self.assertEqual(len(ids), 3)
            # Simulate the cache-poisoned opens that previously flipped only some Down bets.
            conn.execute('UPDATE predictions SET strike=? WHERE id=?', (90, ids[1]))
            conn.execute('UPDATE predictions SET strike=? WHERE id=?', (90, ids[2]))
        with patch('server.time.time', return_value=end + 6), patch('server.candle_close', side_effect=benchmark):
            server.settle_due()
        settled = self.request('GET', '/api/account', cookie=cookie)[1]['predictions']
        downs = [p for p in settled if p['request_id'].startswith('shared-open-')]
        self.assertEqual(len(downs), 3)
        self.assertTrue(all(p['outcome'] == 'down' for p in downs))
        self.assertTrue(all(p['side'] == 'down' and p['payout_cents'] > 0 for p in downs))
        self.assertTrue(all(p['strike'] == 100 for p in downs))
        self.assertTrue(all(p['close_price'] == 99 for p in downs))

    def test_settle_repairs_same_interval_outcomes_that_already_disagreed(self):
        _, _, cookie = self.request('POST', '/api/signup', {
            'confirmPassword': 'pass-123', 'signupCode': '777', 'name': 'Repair open',
            'email': 'repair-open@example.com', 'password': 'pass-123'})
        account = self.request('GET', '/api/account', cookie=cookie)[1]
        user_id, csrf = account['user']['id'], account['csrf']
        start = int(server.time.time()) // 3600 * 3600 + 10 * 60
        end = start + 300
        def benchmark(coin, boundary, source=None, fresh=False):
            if boundary == start:
                return 47835.5
            if boundary == end:
                return 47833.56
            raise AssertionError(boundary)
        with patch('server.time.time', return_value=start + 20), patch('server.candle_close', side_effect=benchmark), \
                patch('server.fresh_spot', return_value=47830), patch('server.market_up', return_value=45):
            for index, budget in enumerate((100, 250, 400)):
                order = {'coin': 'BTC', 'marketId': '5-2', 'side': 'down', 'budget': budget,
                         'requestId': f'repair-open-{index:04}', 'startsAt': start * 1000}
                status, body, _ = self.request('POST', '/api/predictions', order, cookie, csrf)
                self.assertEqual(status, 201, body)
        with server.connect() as conn:
            rows = list(conn.execute(
                'SELECT id,cents,cost_cents FROM predictions WHERE user_id=? ORDER BY created_at', (user_id,)))
            now = end + 10
            # Persist the buggy state: one Down won against the real open, two lost against a low open.
            conn.execute('UPDATE predictions SET strike=? WHERE id=?', (47835.5, rows[0]['id']))
            conn.execute('UPDATE predictions SET strike=? WHERE id IN (?,?)', (47820.0, rows[1]['id'], rows[2]['id']))
            conn.execute(
                'INSERT INTO settlements VALUES(?,?,?,?,?,?)',
                (rows[0]['id'], 47833.56, 'down', (rows[0]['cost_cents'] * 100 + rows[0]['cents'] - 1) // rows[0]['cents'], now, 'Coinbase minute-close proxy'))
            for row in rows[1:]:
                conn.execute(
                    'INSERT INTO settlements VALUES(?,?,?,?,?,?)',
                    (row['id'], 47833.56, 'up', 0, now, 'Coinbase minute-close proxy'))
        with patch('server.time.time', return_value=end + 20), patch('server.candle_close', side_effect=benchmark):
            server.settle_due(user_id)
        repaired = self.request('GET', '/api/account', cookie=cookie)[1]['predictions']
        downs = [p for p in repaired if p['request_id'].startswith('repair-open-')]
        self.assertEqual(len(downs), 3)
        self.assertTrue(all(p['outcome'] == 'down' and p['strike'] == 47835.5 and p['payout_cents'] > 0 for p in downs))

    def test_oil_is_coming_soon_while_feed_diagnostics_remain_available(self):
        categories = self.request('GET', '/api/categories')[1]['categories']
        self.assertEqual({c['id'] for c in categories}, {'crypto', 'oil', 'weather'})
        oil_category = next(c for c in categories if c['id'] == 'oil')
        self.assertEqual(oil_category['instrumentCount'], 5)
        self.assertEqual(oil_category['availability'], 'coming_soon')
        self.assertFalse(oil_category['tradable'])
        oil = [c for c in self.request('GET', '/api/coins')[1]['coins'] if c['category'] == 'oil']
        self.assertEqual({c['symbol'] for c in oil}, {'WTI', 'BRENT', 'DUBAI', 'OMAN', 'BONNY'})
        self.assertTrue(all(c['feed'] == 'twelvedata' and c['unit'] == 'USD/barrel' for c in oil))
        now = int(server.time.time()) // 3600 * 3600 + 600
        start = now // 3600 * 3600
        def history(product,start,end):
            return server.simulated_prices.candles('WTI',72,start,end)
        def quote(product):
            return {'price':server.simulated_prices.price('WTI',72,now),'time':now*1000,'source':'Twelve Data'}
        with patch('server.time.time', return_value=now), patch('pricing.live_oil.quote',side_effect=quote), patch('pricing.live_oil.candles',side_effect=history), patch('pricing.urllib.request.urlopen', side_effect=AssertionError('Oil must not use Coinbase')):
            spot = self.request('GET', '/api/spot?coin=WTI')[1]
            self.assertEqual(spot['price'], server.fresh_spot('WTI'))
            self.assertEqual(spot['source'], 'Twelve Data')
            candles = self.request('GET', f'/api/candles?coin=WTI&start={start-60}&end={now}')[1]
            self.assertEqual(candles[0][4], server.candle_close('WTI', start))
            self.assertTrue(all(c[1] <= min(c[3], c[4]) <= max(c[3], c[4]) <= c[2] for c in candles))
            self.assertEqual(self.request('GET', '/api/spot?coin=BTC')[0], 400)
            self.assertEqual(self.request('GET', f'/api/candles?coin=WTI&start=0&end={now}')[0], 400)
            _, _, cookie = self.request('POST', '/api/signup', {'confirmPassword': 'pass-oil', 'signupCode': '777', 'name':'Oil player', 'email':'oil@example.com', 'password':'pass-oil'})
            account = self.request('GET', '/api/account', cookie=cookie)[1]
            csrf = account['csrf']
            order = {'coin':'WTI', 'marketId':'60-0', 'side':'up', 'budget':50, 'requestId':'oil-test-request-0001', 'startsAt':start*1000}
            status, error, _ = self.request('POST', '/api/predictions', order, cookie, csrf)
            self.assertEqual(status, 400)
            self.assertEqual(error['error'], 'Oil predictions are coming soon.')
            account = self.request('GET', '/api/account', cookie=cookie)[1]
            self.assertEqual(account['user']['balance_cents'], 1000000)
            self.assertEqual(account['predictions'], [])

    def test_live_oil_missing_key_and_unavailable_grades_do_not_return_fake_prices(self):
        with patch.dict(server.os.environ,{},clear=True),patch('pricing.urllib.request.urlopen') as network:
            status,data,_=self.request('GET','/api/spot?coin=WTI')
            self.assertEqual(status,503)
            self.assertIn('API key',data['error'])
            self.assertNotIn('price',data)
            status,data,_=self.request('GET','/api/spot?coin=DUBAI')
            self.assertEqual(status,503)
            self.assertIn('no verified',data['error'])
            network.assert_not_called()

    def test_database_coin_catalog(self):
        with server.connect() as conn:
            self.assertEqual(conn.execute('SELECT count(*) FROM coins WHERE enabled=1 AND category="crypto"').fetchone()[0], 14)
            self.assertEqual(conn.execute("SELECT enabled FROM coins WHERE symbol='SHIB'").fetchone()[0], 1)
            trump = conn.execute("SELECT enabled FROM coins WHERE symbol='TRUMP'").fetchone()
            self.assertTrue(trump is None or trump[0] == 0)
            wlfi = conn.execute("SELECT enabled FROM coins WHERE symbol='WLFI'").fetchone()
            self.assertTrue(wlfi is None or wlfi[0] == 0)
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("INSERT INTO coins(symbol,name,product,precision,demo_base,icon,enabled,sort_order,category) VALUES('EXTRA','Extra','EXTRA-USD',4,1.5,'',1,99,'crypto')")
            conn.execute("UPDATE coins SET enabled=0 WHERE symbol='AVAX'")
            conn.execute("INSERT INTO coins(symbol,name,product,precision,demo_base,icon,enabled,sort_order) VALUES('TEST','Test coin','CUSTOM-USD',4,1.5,'',1,99)")
        status, catalog, _ = self.request('GET', '/api/coins')
        self.assertEqual(status, 200)
        added = next(c for c in catalog['coins'] if c['symbol'] == 'TEST')
        self.assertEqual(added['product'], 'CUSTOM-USD')
        self.assertEqual(added['precision'], 4)
        self.assertEqual(added['demoBase'], 1.5)
        with server.connect() as conn:
            conn.execute("UPDATE coins SET enabled=0,name='Renamed coin' WHERE symbol='TEST'")
        server.initialize()  # Restart does not overwrite administrator edits.
        catalog = self.request('GET', '/api/coins')[1]
        added = next(c for c in catalog['coins'] if c['symbol'] == 'TEST')
        self.assertEqual(added['enabled'], 0)
        self.assertEqual(added['name'], 'Renamed coin')
        status, _, cookie = self.request('POST', '/api/signup', {'confirmPassword': 'pass-789', 'signupCode': '777', 'name':'Catalog user','email':'catalog@example.com','password':'pass-789'})
        self.assertEqual(status, 200)
        csrf = self.request('GET', '/api/account', cookie=cookie)[1]['csrf']
        self.assertEqual(self.request('POST', '/api/predictions', {'coin':'TEST','marketId':'60-0','side':'up'}, cookie, csrf)[0], 400)
        class Candles:
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self): return b'[[60,0,0,0,1.5]]'
        with patch('pricing.urllib.request.urlopen', return_value=Candles()) as request:
            self.assertEqual(server.candle_close('TEST', 120), 1.5)
            self.assertIn('/products/CUSTOM-USD/candles?', request.call_args.args[0].full_url)

    def test_benchmark_reconnects_after_missing_candle_or_network_failure(self):
        from io import BytesIO
        source = {'feed': 'coinbase', 'product': 'BTC-USD'}
        failures = (BytesIO(b'[]'), server.urllib.error.URLError('connection lost'))
        for failure in failures:
            with self.subTest(failure=failure), patch('pricing.time.sleep') as sleep, patch(
                    'pricing.urllib.request.urlopen',
                    side_effect=[failure, BytesIO(b'[[60,0,0,0,101]]')]) as network:
                self.assertEqual(server.candle_close('BTC', 120, source), 101)
                self.assertEqual(network.call_count, 2)
                sleep.assert_called_once_with(0.5)

    def test_benchmark_reuses_exact_cached_product_minute(self):
        cached = {('BTC-USD', 3660): [[3540, 0, 0, 0, 100], [2640, 0, 0, 0, 99]],
                  ('ETH-USD', 3660): [[3540, 0, 0, 0, 200]]}
        with patch.dict(server.HISTORY_CACHE, cached, clear=True), patch('pricing.urllib.request.urlopen') as network:
            self.assertEqual(server.candle_close('BTC', 3600, {'feed': 'coinbase', 'product': 'BTC-USD'}), 100)
            self.assertEqual(server.candle_close('BTC', 2700, {'feed': 'coinbase', 'product': 'BTC-USD'}), 99)
            network.assert_not_called()

    def test_settlement_close_ignores_poisoned_history_cache(self):
        from io import BytesIO
        cached = {('BTC-USD', 3660): [[3540, 0, 0, 0, 999]]}
        source = {'feed': 'coinbase', 'product': 'BTC-USD'}
        with patch.dict(server.HISTORY_CACHE, cached, clear=True), patch('pricing.time.sleep'), patch(
                'pricing.urllib.request.urlopen', return_value=BytesIO(b'[[3540,0,0,0,101]]')) as network:
            self.assertEqual(server.candle_close('BTC', 3600, source), 999)
            self.assertEqual(server.settlement_close('BTC', 3600, source), 101)
            network.assert_called()

    def test_benchmark_retry_changes_window_preserving_target(self):
        from io import BytesIO
        with patch.dict(server.HISTORY_CACHE, {}, clear=True), patch('pricing.time.sleep'), patch(
                'pricing.urllib.request.urlopen', side_effect=[BytesIO(b'[]'), BytesIO(b'[[840,0,0,0,101]]')]) as network:
            self.assertEqual(server.candle_close('BTC', 900, {'feed': 'coinbase', 'product': 'BTC-USD'}), 101)
            queries = [server.urllib.parse.parse_qs(server.urllib.parse.urlsplit(call.args[0].full_url).query)
                       for call in network.call_args_list]
            self.assertNotEqual(queries[0]['start'], queries[1]['start'])
            self.assertEqual(queries[0]['end'], queries[1]['end'])

    def test_benchmark_recovers_from_malformed_or_truncated_provider_data(self):
        from io import BytesIO
        bad_responses = [b'{', b'{"message":"unavailable"}', b'[null, [], [60], [60,0,0,0,"bad"], [60,0,0,0,true]]']
        for payload in bad_responses:
            with self.subTest(payload=payload), patch.dict(server.HISTORY_CACHE, {}, clear=True), patch('pricing.time.sleep'), patch(
                    'pricing.urllib.request.urlopen', side_effect=[BytesIO(payload), BytesIO(b'[[60,0,0,0,101]]')]) as network:
                self.assertEqual(server.candle_close('BTC', 120, {'feed': 'coinbase', 'product': 'BTC-USD'}), 101)
                self.assertEqual(network.call_count, 2)

    def test_benchmark_does_not_retry_permanent_provider_rejection(self):
        from io import BytesIO
        body = BytesIO(b'Not found')
        error = server.urllib.error.HTTPError('https://example.invalid', 404, 'Not found', {}, body)
        with patch.dict(server.HISTORY_CACHE, {}, clear=True), patch('pricing.time.sleep') as sleep, patch(
                'pricing.urllib.request.urlopen', side_effect=error) as network:
            with self.assertRaises(server.urllib.error.HTTPError):
                server.candle_close('BTC', 120, {'feed': 'coinbase', 'product': 'BTC-USD'})
            self.assertEqual(network.call_count, 1)
            sleep.assert_not_called()
        self.assertTrue(body.closed)

    def test_benchmark_closes_http_responses_before_retrying(self):
        from io import BytesIO
        bodies = [BytesIO(b'Try later') for _ in range(2)]
        errors = [server.urllib.error.HTTPError('https://example.invalid', code, 'Try later', {}, body)
                  for code, body in zip((429, 503), bodies)]
        with patch.dict(server.HISTORY_CACHE, {}, clear=True), patch('pricing.time.sleep'), patch(
                'pricing.urllib.request.urlopen', side_effect=[*errors, BytesIO(b'[[60,0,0,0,101]]')]) as network:
            self.assertEqual(server.candle_close('BTC', 120, {'feed': 'coinbase', 'product': 'BTC-USD'}), 101)
            self.assertEqual(network.call_count, 3)
        self.assertTrue(all(body.closed for body in bodies))

    def test_benchmark_retry_is_bounded_and_never_uses_another_minute(self):
        from io import BytesIO
        with patch('pricing.time.sleep'), patch('pricing.urllib.request.urlopen',
                side_effect=[BytesIO(b'[[0,0,0,0,101]]') for _ in range(3)]) as network:
            with self.assertRaisesRegex(ValueError, 'Benchmark history is unavailable'):
                server.candle_close('BTC', 120, {'feed': 'coinbase', 'product': 'BTC-USD'})
            self.assertEqual(network.call_count, 3)

    def test_win_loss_settlement_credits_once_and_is_user_scoped(self):
        status, _, cookie = self.request('POST','/api/signup',{'confirmPassword': 'pass-999', 'signupCode': '777', 'name':'Settlement user','email':'settle@example.com','password':'pass-999'})
        self.assertEqual(status,200)
        _, account, _ = self.request('GET','/api/account',cookie=cookie)
        user_id=account['user']['id'];csrf=account['csrf']
        now=int(server.time.time())//3600*3600+300;start=now//3600*3600
        with patch('server.time.time', return_value=now),patch('server.candle_close',return_value=100),patch('server.fresh_spot',return_value=101), patch('server.market_up',return_value=68):
            for side,cents in [('up',68),('down',32)]:
                order={'coin':'BTC','marketId':'60-0','side':side,'budget':50,'requestId':'settlement-request-'+side,'startsAt':start*1000,'strike':100,'cents':cents}
                status, account, _ = self.request('POST','/api/predictions',order,cookie,csrf)
                self.assertEqual(status,201,account)
        cost=sum(p['cost_cents'] for p in account['predictions'])
        with patch('server.time.time',return_value=start+3606),patch('server.candle_close',return_value=100),patch('server.fresh_spot',return_value=101), patch('server.market_up',return_value=68):
            server.settle_due(user_id+1000)
            self.assertTrue(all(p['settled_at'] is None for p in self.request('GET','/api/account',cookie=cookie)[1]['predictions']))
            for _ in range(2):
                self.assertEqual(self.request('POST','/api/settle',{},cookie,csrf)[0],200)
        _, settled, _ = self.request('GET','/api/account',cookie=cookie)
        up=next(p for p in settled['predictions'] if p['side']=='up')
        down=next(p for p in settled['predictions'] if p['side']=='down')
        self.assertEqual(up['payout_cents'],(up['cost_cents']*100+up['cents']-1)//up['cents'])
        self.assertEqual(down['payout_cents'],0)
        self.assertIsNotNone(down['settled_at'])
        self.assertEqual(settled['user']['balance_cents'],1000000)
        with patch('server.time.time', return_value=now):
            wallet = self.request('GET','/api/account',cookie=cookie)[1]['contestWallet']
        # Both predictions share one hourly unlock: daily 10k + hourly 10k − spent + win payout.
        self.assertEqual(wallet['remaining_cents'], 2000000 - cost + up['payout_cents'])
        self.assertEqual(wallet['playedHours'], 1)
        with server.connect() as conn:
            self.assertEqual(conn.execute('SELECT count(*) FROM settlements s JOIN predictions p ON p.id=s.prediction_id WHERE p.user_id=?',(user_id,)).fetchone()[0],2)

    def test_percentage_pricing(self):
        self.assertEqual(server.estimated_up(100,100,1000,1000,1900,.001),50)
        self.assertEqual(server.estimated_up(100,100,1060,1000,1900,.001),50)
        self.assertGreater(server.estimated_up(100,100.1,1060,1000,1900,.001),50)
        self.assertLess(server.estimated_up(100,99.9,1060,1000,1900,.001),50)
        self.assertEqual(server.estimated_up(100,200,1060,1000,1900,.001),99)

    def test_fresh_spot_rejects_stale_and_invalid_prices(self):
        from datetime import datetime, timezone
        now=int(server.time.time())
        class Ticker:
            def __init__(self,price,timestamp):
                self.body=json.dumps({'price':price,'time':datetime.fromtimestamp(timestamp,timezone.utc).isoformat()}).encode()
            def __enter__(self): return self
            def __exit__(self,*args): pass
            def read(self): return self.body
        with patch('pricing.urllib.request.urlopen',return_value=Ticker('101',now)):
            self.assertEqual(server.fresh_spot('BTC'),101)
        for price,timestamp in [('101',now-16),('101',now+10),('NaN',now),('0',now)]:
            with patch('pricing.urllib.request.urlopen',return_value=Ticker(price,timestamp)):
                with self.assertRaises(ValueError):server.fresh_spot('BTC')

    def test_static_compression_revalidation_and_head(self):
        import gzip
        conn=http.client.HTTPConnection('127.0.0.1',self.http.server_port)
        conn.request('GET','/styles.css',headers={'Accept-Encoding':'gzip'})
        response=conn.getresponse();body=response.read();etag=response.getheader('ETag')
        self.assertEqual(response.status,200)
        self.assertEqual(response.getheader('Content-Encoding'),'gzip')
        self.assertEqual(gzip.decompress(body),(server.FRONTEND/'styles.css').read_bytes())
        self.assertLess(len(body),len(gzip.decompress(body)))
        conn.request('GET','/styles.css',headers={'Accept-Encoding':'gzip','If-None-Match':etag})
        response=conn.getresponse();self.assertEqual(response.status,304);self.assertEqual(response.read(),b'')
        for path in ('/responsive.css', '/hud.css'):
            with self.subTest(path=path):
                conn.request('HEAD', path)
                response=conn.getresponse();self.assertEqual(response.status,200);self.assertEqual(response.read(),b'')
                self.assertGreater(int(response.getheader('Content-Length')),0)
        conn.close()

    def test_weather_is_coming_soon(self):
        categories = self.request('GET', '/api/categories')[1]['categories']
        weather = next(c for c in categories if c['id'] == 'weather')
        self.assertEqual(weather['availability'], 'coming_soon')
        self.assertEqual(weather['instrumentCount'], 20)
        self.assertEqual(len(weather['cities']), 10)
        self.assertFalse(weather['tradable'])
        self.assertEqual(self.request('GET', '/index.html?category=weather')[0], 302)
        coins = self.request('GET', '/api/coins')[1]['coins']
        self.assertFalse(any(c['category'] == 'weather' and c['enabled'] for c in coins))

    def test_markets_require_login(self):
        self.assertEqual(self.request('GET', '/index.html?category=oil')[0], 302)
        self.assertEqual(self.request('GET', '/categories.html')[0], 302)
        _, account, cookie = self.request('POST', '/api/signup', {'confirmPassword': 'pass-123', 'signupCode': '777',
            'name': 'Market access', 'email': 'market-access@example.com',
            'password': 'pass-123'})
        self.assertEqual(self.request('GET', '/index.html?category=oil', cookie=cookie)[0], 302)
        self.assertEqual(self.request('GET', '/categories.html', cookie=cookie)[0], 200)
        for path in ['/', '/welcome.html']:
            conn = http.client.HTTPConnection('127.0.0.1', self.http.server_port)
            conn.request('GET', path, headers={'Cookie': cookie})
            response = conn.getresponse()
            response.read()
            self.assertEqual(response.status, 302)
            self.assertEqual(response.getheader('Location'), '/categories.html')
            self.assertEqual(response.getheader('Cache-Control'), 'no-store')
            conn.close()
        _, account, _ = self.request('GET', '/api/account', cookie=cookie)
        self.assertEqual(self.request('POST', '/api/logout', {}, cookie, account['csrf'])[0], 200)
        self.assertEqual(self.request('GET', '/index.html', cookie=cookie)[0], 302)
        self.assertEqual(self.request('GET', '/welcome.html', cookie=cookie)[0], 200)

    def test_community_counts_track_unique_recent_sessions(self):
        before = self.request('GET', '/api/community')[1]
        _, _, cookie = self.request('POST', '/api/signup', {'confirmPassword': 'pass-123', 'signupCode': '777',
            'name': 'Community member', 'email': 'community@example.com',
            'password': 'pass-123'})
        counts = self.request('GET', '/api/community', cookie=cookie)[1]
        self.assertEqual(counts['users'], before['users'] + 1)
        self.assertEqual(counts['activeUsers'], before['activeUsers'] + 1)
        with server.connect() as conn:
            user_id = conn.execute("SELECT id FROM users WHERE email='community@example.com'").fetchone()[0]
            conn.execute("INSERT INTO sessions(token_hash,user_id,csrf,expires_at,last_seen_at) VALUES('second-community-session',?,'csrf',?,?)", (user_id, int(server.time.time())+600, int(server.time.time())))
        self.assertEqual(self.request('GET', '/api/community')[1]['activeUsers'], counts['activeUsers'])
        with server.connect() as conn:
            conn.execute('UPDATE sessions SET last_seen_at=? WHERE user_id=?', (int(server.time.time())-301, user_id))
        self.assertEqual(self.request('GET', '/api/community')[1]['activeUsers'], before['activeUsers'])
        self.assertEqual(self.request('GET', '/api/community', cookie=cookie)[1]['activeUsers'], counts['activeUsers'])
        _, account, _ = self.request('GET', '/api/account', cookie=cookie)
        self.request('POST', '/api/logout', {}, cookie, account['csrf'])
        self.assertEqual(self.request('GET', '/api/community')[1]['activeUsers'], before['activeUsers'])

    def test_private_files_not_served(self):
        for path in ['/data/p60.sqlite3', '/server.py', '/.git/config', '/%2e%2e/server.py']:
            self.assertEqual(self.request('GET', path)[0], 404)
        for path in ['/', '/login.html', '/signup.html', '/portfolio.html', '/portfolio.js', '/portfolio.css']:
            self.assertEqual(self.request('GET', path)[0], 200)


if __name__ == '__main__':
    unittest.main()
