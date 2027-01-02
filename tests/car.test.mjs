// node tests/car.test.mjs - the car's own text code (Java, no Android in it): Roman.java says what roman.js says, and
// CarFit.java makes long lines and names fit a row. Needs a JDK (javac, java).
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../android/app/src/main/', import.meta.url));
const js = createRequire(import.meta.url)(join(root, 'assets/roman.js'));
const bin = name => (process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', name) : name);
const dir = mkdtempSync(join(tmpdir(), 'car-'));
writeFileSync(
  join(dir, 'T.java'),
  `package com.you.lyricdock;
import java.util.*;
public class T {
  public static void main(String[] a) throws Exception {
    Scanner in = new Scanner(System.in, "UTF-8").useDelimiter("\\n");
    java.io.PrintStream out = new java.io.PrintStream(System.out, true, "UTF-8");
    while (in.hasNext()) {
      String[] f = in.next().replace("\\r", "").split("\\t", -1);
      double n = f[0].matches("roman|rank") ? 0 : Double.parseDouble(f[1]);
      if (f[0].equals("rank")) out.println(CarRank.of(f[1].split(","), f[2], f[3]));
      else if (f[0].equals("roman")) out.println(Roman.line(f[2], f[1]));
      else if (f[0].equals("split")) out.println(String.join("|", CarFit.split(f[2], n)));
      else if (f[0].equals("both")) out.println(CarFit.both(f[2], f[3], n));
      else if (f[0].equals("artists")) out.println(CarFit.artists(f[2], n));
      else if (f[0].equals("width")) out.println(CarFit.width(f[2]));
      else {
        CarLine l = new CarLine(Long.parseLong(f[2]), Long.parseLong(f[3]), f[4]);
        if (!f[5].isEmpty()) {
          String[] w = f[5].split(",");
          l.w = new long[w.length];
          for (int i = 0; i < w.length; i++) l.w[i] = Long.parseLong(w[i]);
        }
        StringBuilder b = new StringBuilder();
        for (CarLine x : CarFit.parts(Arrays.asList(l), n)) b.append(x.t + "-" + x.e + " " + x.s + "|");
        out.println(b);
      }
    }
  }
}`,
);
const run = rows => {
  const out = execFileSync(bin('java'), ['-cp', dir, 'com.you.lyricdock.T'], {
    input: rows.map(r => r.join('\t')).join('\n') + '\n',
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'ignore'],
  }).split(/\r?\n/);
  out.pop();
  assert.equal(out.length, rows.length);
  return out;
};

try {
  const java = ['Roman', 'CarFit', 'CarLine', 'CarRank'].map(n => join(root, `java/com/you/lyricdock/${n}.java`));
  execFileSync(bin('javac'), ['-encoding', 'UTF-8', '-nowarn', '-d', dir, join(dir, 'T.java'), ...java], {
    stdio: 'pipe',
  });

  // ---- letters: real words, and made-up ones from every script (always the same ones)
  let seed = 7;
  const rnd = n => (seed = (seed * 48271) % 2147483647) % n;
  const texts = [
    'मैं तेरा प्यार, ज़िंदगी',
    'Baby मुझे छोड़ ना tonight',
    'ਮੈਨੂੰ ਪੱਕਾ ਯਾਰ ਜ਼ਿੰਦਗੀ ਅੱਖ',
    'تیرا پیار، میں تینوں۔ بھلا؟',
    'عشق دا رنگ oh yeah',
    'আমি তোমাকে ભાલોબાસિ காதல் ప్రేమ',
    'Plain English (ooh)',
    '',
  ];
  const blocks = [0x0900, 0x0a00, 0x0900, 0x0a00, 0x0600, 0x0600, 0x0980, 0x0a80, 0x0b80, 0x0c00];
  for (let i = 0; i < 4000; i++) {
    const at = blocks[i % blocks.length];
    let s = '';
    for (let k = 2 + rnd(9); k--;) s += rnd(8) ? String.fromCharCode(at + rnd(at === 0x0600 ? 0xff : 0x80)) : ' ';
    texts.push(s.replace(/[\x85\u2028\u2029]/g, ''));
  }
  const want = (s, m) =>
    m === 'deva' || m === 'guru'
      ? js.toScript(s, m)
      : m === 'off' || (m === 'smart' && js.hasDeva(s))
        ? s
        : js.translit(s);
  const rows = texts.flatMap(s => ['smart', 'always', 'off', 'deva', 'guru'].map(m => ['roman', m, s]));
  const got = run(rows);
  rows.forEach(([, m, s], i) => assert.equal(got[i], want(s, m), `${m}: ${s}`));
  // "Always" leaves nothing in a script of India or Pakistan, in mixed lines too
  for (const s of texts.slice(0, 8)) assert.ok(!js.isIndic(got[texts.indexOf(s) * 5 + 1]), s);

  // ---- lyrics sources: the same one wins as in lyrics.js rank()
  const order = 'Apple Music:word,-NetEase:word,Spotify:line,LRCLIB:line,Apple Music:static';
  assert.deepEqual(
    run([
      ['rank', order, 'Apple Music', 'word'],
      ['rank', order, 'NetEase', 'word'],
      ['rank', order, 'LRCLIB', 'line'],
      ['rank', order, 'QQ Music', 'line'],
      ['rank', order, 'Local DB', 'line'],
    ]),
    ['5.0', '0.0', '2.0', '0.0', '2.5'],
  );

  // ---- rows
  const line = 'kyon hai ruthe ruthe mohan kyon',
    long = 'I keep on running through the city lights and never look behind me any more';
  const r = run([
    ['width', 0, line],
    ['split', 30, line],
    ['split', 30, long],
    ['split', 0, long],
    ['split', 10, 'Supercalifragilisticexpialidocious'],
    ['both', 40, 'Bhare Naina', 'Vishal-Shekhar, Nandini Srikar, Panchhi Jalonvi'],
    ['both', 40, 'Bhare Naina (From "Ra.One")', 'Vishal-Shekhar, Nandini Srikar, Panchhi Jalonvi'],
    ['both', 40, 'Hello', 'Adele'],
    ['both', 0, 'Hello', long],
    ['both', 40, 'A very long name of a song that fills the row', 'Somebody'],
    ['artists', 40, 'Vishal-Shekhar, Nandini Srikar, Panchhi Jalonvi'],
    ['parts', 30, 1000, 9000, long, ''],
    ['parts', 30, 0, 1000, 'one two three four five six seven eight nine ten', '0,100,200,300,400,500,600,700,800,900'],
    ['parts', 20, 0, 5000, 'aaaa bbbb cccc dddd eeee ffff', '0,100,200,3000,3100,3200'],
    ['parts', 30, 0, 60000, long, ''],
  ]);
  const [w, short, split, whole, one, both, film, fits, all, title, artists, parts, quick, timed, pause] = r;
  assert.ok(+w <= 30, `a line that fits the card stays whole (${w})`);
  assert.equal(short, line);
  assert.equal(split.replaceAll('|', ' '), long);
  assert.equal(split.split('|').length, 3);
  assert.equal(whole, long);
  assert.equal(one, 'Supercalifragilisticexpialidocious');
  assert.equal(both, 'Bhare Naina · Vishal-Shekhar +2');
  assert.equal(film, 'Bhare Naina · Vishal-Shekhar +2');
  assert.equal(fits, 'Hello · Adele');
  assert.equal(all, `Hello · ${long}`);
  assert.equal(title, 'A very long name of a song that fills the row');
  assert.equal(artists, 'Vishal-Shekhar, Nandini Srikar +1');
  const t = parts
    .split('|')
    .filter(Boolean)
    .map(x =>
      x
        .match(/^(\d+)-(\d+) /)
        .slice(1)
        .map(Number),
    );
  assert.equal(t[0][0], 1000);
  assert.equal(t.at(-1)[1], 9000);
  for (let i = 1; i < t.length; i++) assert.equal(t[i][0], t[i - 1][1]);
  assert.equal(quick.split('|').length - 1, 1, 'too quick to read in parts');
  assert.equal(timed, '0-3000 aaaa bbbb cccc|3000-5000 dddd eeee ffff|');
  assert.ok(
    +pause.split('|').at(-2).match(/^\d+/)[0] < 15000,
    'a long pause after the line does not hold its words back',
  );
  console.log('car: ok');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
