// EnvForge MiniMax-pattern regression tests by A.R.J.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const { createEngine } = require('../engine.js');
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e && e.code === 'EPERM'; } };
const waitDead = async pid => { for (let i = 0; i < 50 && alive(pid); i++) await new Promise(r => setTimeout(r, 60)); return !alive(pid); };

test('real spawn: grandchild holding pipes cannot hang or orphan', async () => {
  const engine = createEngine({ homeDir: fs.mkdtempSync(path.join(os.tmpdir(), 'ef-home-')) });
  const started = Date.now();
  const r = await engine._runBounded('/bin/sh', ['-c', 'sleep 30 & echo $!'], 5000);
  assert.ok(Date.now() - started < 4000);
  const gc = Number(String(r.out).trim());
  assert.ok(gc > 1);
  assert.equal(await waitDead(gc), true);
  assert.equal(engine._activeChildCount(), 0);
});

test('real spawn: timeout kills the whole process group', async () => {
  const engine = createEngine({ homeDir: fs.mkdtempSync(path.join(os.tmpdir(), 'ef-home-')) });
  const r = await engine._runBounded('/bin/sh', ['-c', 'sleep 30 & echo $!; wait'], 400);
  assert.equal(r.timedOut, true);
  const gc = Number(String(r.out).trim());
  assert.ok(gc > 1);
  assert.equal(await waitDead(gc), true);
});

test('symlinked config folder is refused and nothing is created outside home', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ef-home-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ef-outside-'));
  fs.symlinkSync(outside, path.join(home, '.config'));
  const engine = createEngine({ homeDir: home });
  const plan = await engine.planEdit({ target: 'environment.d', action: 'add', name: 'EF_TEST_VAR', value: '1' });
  assert.equal(plan.ok, false);
  assert.equal(fs.existsSync(path.join(outside, 'environment.d')), false);
});

test('confirm writes, backs up with a collision-proof name, and read-back verifies', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ef-home-'));
  const dir = path.join(home, '.config', 'environment.d');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '50-envforge.conf'), 'EF_A=old\n');
  const engine = createEngine({ homeDir: home });
  const plan = await engine.planEdit({ target: 'environment.d', action: 'edit', name: 'EF_A', value: 'new' });
  assert.equal(plan.ok, true, JSON.stringify(plan));
  const res = await engine.confirmPlan({ token: plan.token });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.match(res.backup, /\.envforge-backup-\d{8}-\d{6}-\d{3}-[0-9a-f]{6}$/);
  assert.equal(fs.readFileSync(path.join(dir, '50-envforge.conf'), 'utf8'), 'EF_A=new\n');
  const backups = await engine.listBackups();
  assert.ok(backups.some(b => b.backup === res.backup), 'new backup name still listed/restorable');
});

test('traversal file names and system paths are refused', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ef-home-'));
  const engine = createEngine({ homeDir: home });
  for (const file of ['../evil.conf', '../../proc/x.conf', '/proc/x.conf', 'a/b.conf']) {
    const plan = await engine.planEdit({ target: 'environment.d', action: 'add', name: 'EF_X', value: '1', file });
    assert.equal(plan.ok, false, file);
  }
  assert.equal(core.isForbiddenSystemPath('/home/u/../../proc/x'), true);
  assert.equal(core.isForbiddenSystemPath('/home/u/report.json'), false);
});

test('CSP stays strict; only CSSOM display toggling is used', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(html, /style-src 'self'/);
  assert.doesNotMatch(html, /unsafe-inline/);
  assert.doesNotMatch(html + app, /\sstyle\s*=/);
  assert.doesNotMatch(app, /\.style\.(width|transform)/);
});
