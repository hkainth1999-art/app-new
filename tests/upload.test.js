import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer } from './helper.js';

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
]);

test('Upload validation: accepts valid PNG with magic bytes and requires auth to fetch', async () => {
  const srv = await createTestServer();
  try {
    const loginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alex', password: 'Password123!' })
    });
    const { sessionToken, csrfToken } = await loginRes.json();

    const form = new FormData();
    form.append('file', new Blob([VALID_PNG], { type: 'image/png' }), 'photo.png');

    const uploadRes = await fetch(`${srv.baseUrl}/api/media/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        'X-CSRF-Token': csrfToken
      },
      body: form
    });
    assert.equal(uploadRes.status, 201);
    const { media } = await uploadRes.json();
    assert.ok(media.id);
    assert.equal(media.mimeType, 'image/png');

    // Unauthenticated access to media must be rejected
    const unauthGet = await fetch(`${srv.baseUrl}${media.url}`);
    assert.equal(unauthGet.status, 401);

    // Authenticated access returns file with nosniff
    const authGet = await fetch(`${srv.baseUrl}${media.url}`, {
      headers: { Authorization: `Bearer ${sessionToken}` }
    });
    assert.equal(authGet.status, 200);
    assert.equal(authGet.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(authGet.headers.get('content-type'), 'image/png');
  } finally {
    srv.cleanup();
  }
});

test('Upload validation: rejects spoofed extension/MIME failing magic-byte check', async () => {
  const srv = await createTestServer();
  try {
    const loginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alex', password: 'Password123!' })
    });
    const { sessionToken, csrfToken } = await loginRes.json();

    const fakePng = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');
    const form = new FormData();
    form.append('file', new Blob([fakePng], { type: 'image/png' }), 'evil.png');

    const uploadRes = await fetch(`${srv.baseUrl}/api/media/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        'X-CSRF-Token': csrfToken
      },
      body: form
    });
    assert.equal(uploadRes.status, 400);
    const body = await uploadRes.json();
    assert.match(body.error, /magic-byte/i);
  } finally {
    srv.cleanup();
  }
});
