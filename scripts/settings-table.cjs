// The README's settings reference, made from the schema in assets/settings.js, so the two can't drift apart.
//   node scripts/settings-table.cjs          rewrites it
//   node scripts/settings-table.cjs --check  fails when it is out of date (CI)
const fs = require('fs'),
  path = require('path'),
  vm = require('vm');
const root = path.join(__dirname, '..'),
  readme = path.join(root, 'README.md'),
  START = '<!-- settings:start (node scripts/settings-table.cjs) -->',
  END = '<!-- settings:end -->';

// settings.js expects a page: everything it touches while loading answers with another do-nothing object.
const el = () =>
  new Proxy(function () {}, {
    get: (_, k) => (k === Symbol.toPrimitive ? () => '' : k === 'length' ? 0 : el()),
    set: () => true,
    apply: () => el(),
    construct: () => el(),
  });
const nop = () => {};
const ctx = {
  localStorage: { getItem: () => null, setItem: nop, removeItem: nop },
  document: el(),
  console,
  matchMedia: () => ({ matches: false, addEventListener: nop }),
  navigator: { userAgent: '' },
  location: { search: '', hash: '' },
  setTimeout: nop,
  setInterval: nop,
  addEventListener: nop,
  screen: { width: 800, height: 400 },
  $: () => el(),
};
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(
  fs.readFileSync(path.join(root, 'android/app/src/main/assets/settings.js'), 'utf8') +
    ';globalThis.sections = Settings.outline();',
  ctx,
);

const clean = s =>
  String(s ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
const def = x => {
  if (x.type === 'toggle') return x.def ? 'On' : 'Off';
  const o = x.opts?.find(([v]) => v === x.def);
  if (o) return clean(o[1]);
  if (typeof x.def === 'number') return x.pct ? `${Math.round(x.def * 100)} %` : `${x.def}${x.unit ?? ''}`;
  return typeof x.def === 'string' && x.type !== 'custom' ? clean(x.def) || '(empty)' : '—';
};
const out = [];
for (const s of ctx.sections) {
  out.push(`**${s.group}**`, '', '| Setting | Default | What it does |', '| --- | --- | --- |');
  for (const x of s.rows) {
    const more = x.opts && x.opts.length < 9 ? ` Options: ${x.opts.map(o => clean(o[1])).join(' / ')}.` : '';
    out.push(`| ${clean(x.label)} | ${def(x)} | ${clean(x.help || x.desc || x.hint)}${more} |`);
  }
  out.push('');
}

const old = fs.readFileSync(readme, 'utf8'),
  a = old.indexOf(START),
  b = old.indexOf(END);
if (a < 0 || b < a) throw new Error('README.md has no settings markers');
// Prettier lines the columns up afterwards: compare without the padding.
const flat = s =>
  s
    .replace(/-{3,}/g, '---')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
if (process.argv.includes('--check')) {
  if (flat(old.slice(a + START.length, b)) === flat(out.join('\n'))) console.log('README settings table: up to date');
  else {
    console.error(
      'README settings table is out of date: node scripts/settings-table.cjs && npx prettier --write README.md',
    );
    process.exitCode = 1;
  }
} else fs.writeFileSync(readme, `${old.slice(0, a)}${START}\n\n${out.join('\n')}\n${old.slice(b)}`);
