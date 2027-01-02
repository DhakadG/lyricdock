// node tests/signout.test.mjs - signing out ends a sign-in everywhere, and a one-time code works once.
import assert from 'node:assert/strict';
import { SSO_PRIVATE_JWK, load, mint, objects } from './keyed.mjs';

const { default: auth, Sessions } = await load('auth/src/index.js'),
  { appUser, session, COOKIE } = await load('auth/sso.js');
const env = { SSO_PRIVATE_JWK, SESSIONS: objects(Sessions) },
  site = 'https://auth.lyricdock.losthusky.qzz.io';
const post = (path, body, headers = {}) =>
  auth.fetch(new Request(`${site}${path}`, { method: 'POST', body: new URLSearchParams(body), headers }), env);
const api = (token, e = env) =>
  appUser(new Request('https://art.x/', { headers: { authorization: `Bearer ${token}` } }), e);
const later = async f => {
  // the other servers ask again after a minute
  const now = Date.now;
  Date.now = () => now() + 61000;
  try {
    return await f();
  } finally {
    Date.now = now;
  }
};

// renewal keeps the sign-in's id, so signing out ends the older tokens of that screen too - and no other screen's
const phone = await mint({ sid: 'phone' }),
  tablet = await mint({ sid: 'tablet' });
const renewed = (await (await post('/token', { token: phone })).json()).token;
assert.equal((await api(phone)).sid, 'phone');
assert.equal((await api(renewed)).sid, 'phone');
assert.equal((await post('/out', { token: renewed })).status, 200);
assert.equal((await post('/token', { token: phone })).status, 401);
assert.equal(await later(() => api(phone)), null);
assert.equal(await later(() => api(renewed)), null);
assert.equal((await later(() => api(tablet))).sid, 'tablet');
// a token from before sign-ins had ids
const old = await mint({ iat: Math.floor(Date.now() / 1000) - 50 });
assert.ok(await api(old));
assert.equal((await post('/out', { token: old })).status, 200);
assert.equal(await later(() => api(old)), null);
// another account notices nothing
const other = await mint({ sub: '2', sid: 'phone' });
assert.ok(await later(() => api(other)));

// everywhere: every token and browser session from before, nothing after
const cookie = `${COOKIE}=${await mint({ aud: 'session', sid: 'browser' })}`;
const web = () => session(new Request('https://app.x/', { headers: { cookie } }), env);
assert.ok(await web());
assert.equal((await post('/out', { token: tablet, all: '1' })).status, 200);
assert.equal(await later(() => api(tablet)), null);
assert.equal(await later(web), null);
assert.equal((await post('/out', { token: tablet, all: '1' })).status, 401);
assert.ok(await later(async () => api(await mint({ sid: 'again', iat: Math.floor(Date.now() / 1000) }))));
// the sign-out page: only from itself, and it ends that browser's session
const c2 = `${COOKIE}=${await mint({ aud: 'session', sub: '3', sid: 'b3' })}`;
assert.equal((await post('/logout', {}, { cookie: c2, origin: 'https://evil.com' })).status, 403);
assert.equal((await post('/token', {}, { cookie: c2 })).status, 200);
assert.equal((await post('/logout', {}, { cookie: c2, origin: site })).status, 303);
assert.equal((await post('/token', {}, { cookie: c2 })).status, 401);

// one-time code: two at once, one wins
const verifier = 'v'.repeat(64),
  ch = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))).toString('base64url');
const code = await mint({ aud: 'code', sub: '4', sid: 'new', ch });
assert.equal((await post('/token', { code, verifier: 'wrong' })).status, 400); // a wrong try doesn't use it up
const both = await Promise.all([post('/token', { code, verifier }), post('/token', { code, verifier })]);
assert.deepEqual(both.map(r => r.status).sort(), [200, 400]);

// the record can't be read: people stay signed in
const log = console.error;
console.error = () => {};
const down = { SESSIONS: { idFromName: n => n, get: () => ({ fetch: () => Promise.reject(new Error('down')) }) } };
assert.ok(await api(await mint({ sub: '5', sid: 'x' }), down));
console.error = log;
console.log('signout ok');
