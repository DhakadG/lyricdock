// extension/dock-bridge.js: an offline paired screen is redialled quickly at first (1, 2, 4, 8 s, then every 10 s)
// and once a minute after 5 minutes offline, so a screen that is off doesn't cost ~15k relay requests a day.
// Runs the real redialDelay line from the file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../extension/dock-bridge.js', import.meta.url), 'utf8');
const m = /const redialDelay = ([\s\S]+?);\n/.exec(src);
assert.ok(m, 'redialDelay not found in dock-bridge.js');
const redialDelay = vm.runInNewContext(m[1]);

test('quick backoff while a screen has just gone offline', () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5, 9].map(f => redialDelay(f, 30e3)),
    [1000, 2000, 4000, 8000, 10000, 10000],
  );
  assert.equal(redialDelay(30, 5 * 60e3), 10000); // exactly 5 minutes: still quick
});

test('once a minute after 5 minutes offline', () => {
  assert.equal(redialDelay(31, 5 * 60e3 + 1), 60e3);
  assert.equal(redialDelay(500, 24 * 3600e3), 60e3);
});

test('the dial loop uses it and resets the offline clock on a link', () => {
  assert.match(src, /d\.next = Date\.now\(\) \+ redialDelay\(d\.fails, Date\.now\(\) - d\.since\)/);
  assert.match(src, /d\.fails = 0;\s*d\.since = 0;/);
});
