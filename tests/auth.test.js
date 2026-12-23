import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer } from './helper.js';

test('Auth: login with valid user sets session cookie (no Max-Age/Expires) and allows /me', async () => {
  const srv = await createTestServer();
  try {
    const loginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alex', password: 'Password123!' })
    });
    assert.equal(loginRes.status, 200);

    const setCookie = loginRes.headers.get('set-cookie') || '';
    assert.match(setCookie, /duo_sid=/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Strict/i);
    assert.doesNotMatch(setCookie, /Max-Age|Expires/i);

    const body = await loginRes.json();
    assert.equal(body.user.username, 'alex');
    assert.equal(body.partner.username, 'sam');
    assert.ok(body.sessionToken);
    assert.ok(body.csrfToken);

    const meRes = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${body.sessionToken}` }
    });
    assert.equal(meRes.status, 200);
    const me = await meRes.json();
    assert.equal(me.user.username, 'alex');
  } finally {
    srv.cleanup();
  }
});

test('Auth: beacon-logout invalidates session immediately', async () => {
  const srv = await createTestServer();
  try {
    const loginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'sam', password: 'Password456!' })
    });
    const { sessionToken, csrfToken } = await loginRes.json();

    const beaconRes = await fetch(`${srv.baseUrl}/api/auth/beacon-logout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`
      },
      body: JSON.stringify({ csrfToken })
    });
    assert.equal(beaconRes.status, 204);

    const meAfter = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${sessionToken}` }
    });
    assert.equal(meAfter.status, 401);
  } finally {
    srv.cleanup();
  }
});

test('Auth: rejects unregistered 3rd user and enforces CSRF on state-changing routes', async () => {
  const srv = await createTestServer();
  try {
    const badLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'intruder', password: 'Password123!' })
    });
    assert.equal(badLogin.status, 401);

    const loginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alex', password: 'Password123!' })
    });
    const { sessionToken } = await loginRes.json();

    // Missing CSRF token must fail with 403
    const logoutNoCsrf = await fetch(`${srv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionToken}` }
    });
    assert.equal(logoutNoCsrf.status, 403);
  } finally {
    srv.cleanup();
  }
});

test('Profile: updates bio/status and hides last seen when showLastSeen is false', async () => {
  const srv = await createTestServer();
  try {
    const loginAlex = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alex', password: 'Password123!' })
    });
    const alex = await loginAlex.json();

    const patchRes = await fetch(`${srv.baseUrl}/api/couple/profile`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alex.sessionToken}`,
        'X-CSRF-Token': alex.csrfToken
      },
      body: JSON.stringify({ bioStatus: 'At the gym 💪', showLastSeen: false })
    });
    assert.equal(patchRes.status, 200);

    const loginSam = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'sam', password: 'Password456!' })
    });
    const sam = await loginSam.json();
    assert.equal(sam.partner.bioStatus, 'At the gym 💪');
    assert.equal(sam.partner.showLastSeen, false);
    assert.equal(sam.partner.lastSeenAt, null);
  } finally {
    srv.cleanup();
  }
});
