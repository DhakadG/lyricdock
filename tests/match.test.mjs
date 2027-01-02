// phone.js Match.score: the cautious name -> Spotify track match, offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({
  window: {},
  Api: {},
  Lrclib: {},
  Lyrics: {},
  setTimeout,
  clearTimeout,
  URLSearchParams,
});
vm.runInContext(
  fs.readFileSync(new URL('../android/app/src/main/assets/phone.js', import.meta.url), 'utf8') + ';this.Match=Match',
  ctx,
);
const { score, same, find } = ctx.Match;
const want = { title: 'Stronger', artist: 'Kanye West', dur: 311867 };

test('the same recording matches', () => {
  assert.ok(score(want, { title: 'Stronger', artist: 'Kanye West', dur: 311000 }) >= 0.9);
  assert.ok(
    score(
      { title: 'Kesariya', artist: 'Arijit Singh, Pritam' },
      { title: 'Kesariya (From "Brahmastra")', artist: 'Pritam, Arijit Singh' },
    ) >= 0.7,
  );
});

test('another version, artist or length never does', () => {
  assert.equal(score(want, { title: 'Stronger - Live', artist: 'Kanye West', dur: 311000 }), 0);
  assert.equal(score(want, { title: 'Stronger (A-Trak Remix)', artist: 'Kanye West', dur: 311000 }), 0);
  assert.equal(score(want, { title: 'Stronger', artist: 'Britney Spears', dur: 311000 }), 0);
  assert.equal(score(want, { title: 'Stronger', artist: 'Kanye West', dur: 330000 }), 0);
  // ...but a remix the player names finds that remix
  assert.ok(
    score(
      { ...want, title: 'Stronger (A-Trak Remix)' },
      { title: 'Stronger - A-Trak Remix', artist: 'Kanye West', dur: 311000 },
    ) > 0,
  );
});

test('lyrics found by words alone must be this song by name', () => {
  const t = { title: 'Stay (with Justin Bieber)', artist: 'The Kid LAROI, Justin Bieber' };
  assert.ok(same(t, { title: 'STAY', artist: 'The Kid Laroi & Justin Bieber' }));
  assert.ok(!same(t, { title: 'Stay', artist: 'Rihanna' }));
  assert.ok(!same(t, { title: 'Without You', artist: 'The Kid LAROI' }));
  assert.ok(!same({ title: 'Stay With Me', artist: 'Sam Smith' }, { title: 'Dance With Me', artist: 'Sam Smith' }));
  // "the" in common is no artist in common
  assert.ok(!same({ title: 'Hello', artist: 'The Beatles' }, { title: 'Hello', artist: 'The Doors' }));
  assert.ok(same({ title: 'This Is the Day', artist: 'The The' }, { title: 'This Is the Day', artist: 'The The' }));
});

test('accents, brackets and other scripts do not hide a match', () => {
  assert.ok(same({ title: 'Déjà Vu', artist: 'Beyoncé' }, { title: 'Deja Vu', artist: 'Beyonce' }));
  assert.ok(same({ title: '夜に駆ける', artist: 'YOASOBI' }, { title: 'Yoru ni Kakeru', artist: 'YOASOBI' }));
  assert.ok(same({ title: 'तुम ही हो', artist: 'Arijit Singh' }, { title: 'तुम ही हो', artist: 'Arijit Singh' }));
  assert.ok(!same({ title: 'तुम ही हो', artist: 'Arijit Singh' }, { title: 'केसरिया', artist: 'Arijit Singh' }));
  assert.ok(same({ title: '(Untitled)', artist: 'X' }, { title: '(Untitled)', artist: 'X' }));
});

test('a lookup that got no answer is asked again, a real miss is remembered', async () => {
  let asked = 0,
    answer = null;
  ctx.window.Web = { search: async () => (asked++, answer) };
  const t = { title: 'Stronger', artist: 'Kanye West', dur: 311867 };
  assert.equal(await find(t), null);
  answer = [{ id: 'x', title: 'Stronger', artist: 'Kanye West', dur: 311867 }];
  assert.equal((await find(t))?.id, 'x');
  const n = asked;
  await find(t);
  assert.equal(asked, n);
});
