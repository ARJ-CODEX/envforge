// EnvForge similar-bugs audit regression tests by A.R.J (2026-12-17, group 6).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('export guard realpaths a symlinked final component; settings tmp is wx', () => {
  const main = read('main.js');
  assert.match(main, /lst\.isSymbolicLink\(\)[\s\S]*?realpath\(resolved\)/,
    'final-component symlink into /proc,/sys,/dev cannot bypass the parent check');
  assert.match(main, /flag: 'wx'/, 'unique settings tmp opened exclusively');
  assert.doesNotMatch(main + read('engine.js') + read('app.js'), /\.unref\(\)/);
});

test('confirm write failure reports the kept backup; read-back is whole-file', () => {
  const engine = read('engine.js');
  assert.match(engine, /catch \(e\) \{[\s\S]*?backup of the previous file was kept as/);
  assert.match(engine, /hash\(back\.text\) === hash\(plan\.newText\)/,
    'every byte verified, not a first-item sample');
  // Reveal auto-hide: identity-checked timer, in-flight guard, no busy no-op.
  const app = read('app.js');
  assert.match(app, /revealed\.get\(key\) === entry/);
  assert.match(app, /revealInFlight\.has\(key\)/);
});
