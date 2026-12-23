import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer } from './helper.js';

test('Rate limiting: login triggers exponential backoff lockout and 429 limit', async () => {
  const srv = await createTestServer({ loginLimitMax: 5 });
  try {
    // 1st & 2nd failures -> 401
    for (let i = 0; i < 2; i++) {
      const res = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'alex', password: 'wrong' })
      });
      assert.equal(res.status, 401);
    }

    // 3rd failure records backoff lock for subsequent attempts
    const third = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alex', password: 'wrong' })
    });
    assert.equal(third.status, 401);

    // 4th attempt hits exponential backoff lockout (429)
    const fourth = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alex', password: 'Password123!' })
    });
    assert.equal(fourth.status, 429);
    assert.ok(fourth.headers.get('retry-after'));
  } finally {
    srv.cleanup();
  }
});

test('Rate limiting: global limiter returns 429 when exceeded', async () => {
  const srv = await createTestServer({ globalLimitMax: 4 });
  try {
    let lastStatus = 200;
    for (let i = 0; i < 6; i++) {
      const res = await fetch(`${srv.baseUrl}/api/health`);
      lastStatus = res.status;
    }
    assert.equal(lastStatus, 429);
  } finally {
    srv.cleanup();
  }
});
