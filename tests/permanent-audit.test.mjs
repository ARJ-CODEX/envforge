// Permanent-test audit regression tests by A.R.J (2026-12-17, group D):
// main-process claim, truncated flags for every cap.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createEngine } = require('../engine.js');
const core = require('../core.js');

function homeWithConf(text = 'EF_A=old\n') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ef-audit-'));
  const dir = path.join(home, '.config', 'environment.d');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '50-envforge.conf'), text);
  return { home, dir };
}

test('concurrent confirms: one wins, busy refusal keeps the other plan', async () => {
  const { home, dir } = homeWithConf();
  const engine = createEngine({ homeDir: home });
  const p1 = await engine.planEdit({ target: 'environment.d', action: 'edit', name: 'EF_A', value: 'one' });
  const p2 = await engine.planEdit({ target: 'environment.d', action: 'add', name: 'EF_B', value: 'two' });
  assert.equal(p1.ok, true, JSON.stringify(p1));
  assert.equal(p2.ok, true, JSON.stringify(p2));
  const [r1, r2] = await Promise.all([
    engine.confirmPlan({ token: p1.token }),
    engine.confirmPlan({ token: p2.token }),
  ]);
  const oks = [r1, r2].filter(r => r.ok);
  const busy = [r1, r2].filter(r => r.busy);
  assert.equal(oks.length, 1, JSON.stringify([r1, r2]));
  assert.equal(busy.length, 1, JSON.stringify([r1, r2]));
  // Kept plan is now stale: honest refusal, never a silent overwrite.
  const loser = r1.ok ? p2.token : p1.token;
  const retry = await engine.confirmPlan({ token: loser });
  assert.equal(retry.ok, false);
  assert.match(retry.error, /changed since the preview/);
  const text = fs.readFileSync(path.join(dir, '50-envforge.conf'), 'utf8');
  assert.ok(text.includes('EF_A=one') !== text.includes('EF_B=two'), text);
});

test('variable/file/backup caps are flagged truncated with totals', async () => {
  const { home, dir } = homeWithConf();
  for (let i = 0; i < 105; i++) {
    fs.writeFileSync(path.join(dir, `f${String(i).padStart(3, '0')}.conf`), 'X=1\n');
  }
  for (let i = 0; i < 205; i++) {
    const stamp = `20260101-000000-${String(i).padStart(3, '0')}`;
    fs.writeFileSync(path.join(dir, `50-envforge.conf.envforge-backup-${stamp}`), 'EF_A=x\n');
  }
  const env = { PATH: '/usr/bin' };
  for (let i = 0; i < core.MAX_VARS + 5; i++) env['V' + i] = 'x';
  const engine = createEngine({ homeDir: home, getEnv: () => env });
  const snap = await engine.snapshot();
  assert.equal(snap.variablesTruncated, true);
  assert.equal(snap.variableTotal, core.MAX_VARS + 6);
  assert.equal(snap.variableCount, core.MAX_VARS);
  const editor = await engine.listEditor();
  assert.equal(editor.filesTruncated, true);
  assert.ok(editor.filesTotal >= 106, String(editor.filesTotal));
  assert.equal(editor.backupsTruncated, true);
  assert.equal(editor.backupsTotal, 205);
  assert.equal(editor.backups.length, 200);
});
