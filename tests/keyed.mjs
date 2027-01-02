// The servers check every sign-in against a public key whose private half never leaves the maintainer's PC. For the tests:
// a copy of auth/ and cloud/ with a key pair made here, so everything behind the sign-in can be tried anywhere (CI too).
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'lyricdock-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
for (const d of ['auth', 'cloud', 'web/src'])
  cpSync(new URL(`../${d}`, import.meta.url), join(dir, d), { recursive: true });
writeFileSync(join(dir, 'package.json'), '{"type":"module"}');

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey);
const sso = join(dir, 'auth/sso.js');
writeFileSync(
  sso,
  readFileSync(sso, 'utf8')
    .replace(/x: '[\w-]{43}'/, `x: '${x}'`)
    .replace(/y: '[\w-]{43}'/, `y: '${y}'`),
);
// pages are text to wrangler; node can't import them
for (const f of readdirSync(join(dir, 'cloud/src')).filter(f => f.endsWith('.js'))) {
  const p = join(dir, 'cloud/src', f);
  writeFileSync(
    p,
    readFileSync(p, 'utf8').replace(/^import (\w+) from '\.\/\w+\.html';$/gm, "const $1 = '<html></html>';"),
  );
}
export const load = f => import(pathToFileURL(join(dir, f)).href);
const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.privateKey)), kid: 'mupbl6zw' };
export const SSO_PRIVATE_JWK = JSON.stringify(jwk);

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
export async function mint(claims) {
  const t = Math.floor(Date.now() / 1000);
  const m = `${b64({ alg: 'ES256', typ: 'JWT', kid: jwk.kid })}.${b64({
    iss: 'https://auth.lyricdock.losthusky.qzz.io',
    aud: 'app',
    sub: '1',
    email: 'me@gmail.com',
    name: 'Me',
    iat: t,
    exp: t + 3600,
    ...claims,
  })}`;
  const s = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, new TextEncoder().encode(m));
  return `${m}.${Buffer.from(s).toString('base64url')}`;
}

// A Durable Object namespace: one object per name, one request at a time, its storage a Map.
export function objects(Class) {
  const all = new Map();
  return {
    all,
    idFromName: n => n,
    get(n) {
      if (!all.has(n)) {
        const m = new Map();
        const storage = {
          get: async k => structuredClone(m.get(k)),
          put: async (k, v) => {
            for (const [a, b] of typeof k === 'object' ? Object.entries(k) : [[k, v]]) m.set(a, structuredClone(b));
          },
        };
        all.set(n, { o: new Class({ storage }), q: Promise.resolve() });
      }
      const e = all.get(n);
      return { fetch: (u, i) => (e.q = e.q.then(() => e.o.fetch(new Request(u, i)))) };
    },
  };
}
