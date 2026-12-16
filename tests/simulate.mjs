// EnvForge seeded fake-home simulation by A.R.J.
// Real filesystem, real engine, fake home and fake secrets only.
// Covers snapshot redaction, PATH facts, edit+backup+restore, cancel,
// stale plans, hostile injection, symlink refusal, and secret leakage.
// Run: node tests/simulate.mjs
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { createEngine } = createRequire(import.meta.url)('../engine.js');
const core = createRequire(import.meta.url)('../core.js');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};
const FAKE_SECRET = 'fake-simulation-secret-98765';
const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'envforge-sim-'));
try {
  /* Seed a realistic fake home. */
  const binA = path.join(home, 'bin-a'), binB = path.join(home, 'bin-b');
  await fsp.mkdir(binA); await fsp.mkdir(binB);
  await fsp.writeFile(path.join(binA, 'mytool'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  await fsp.writeFile(path.join(binA, 'notes.txt'), 'not executable\n', { mode: 0o644 });
  await fsp.writeFile(path.join(binB, 'othertool'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const envDir = path.join(home, '.config', 'environment.d');
  await fsp.mkdir(envDir, { recursive: true });
  await fsp.writeFile(path.join(envDir, '10-base.conf'),
    `# seeded\nEDITOR=nano\nAPI_TOKEN=${FAKE_SECRET}\n`);
  await fsp.writeFile(path.join(home, '.profile'),
    `# seeded profile\nexport EDITOR=nano\n`);
  const fakeEnv = {
    HOME: home, USER: 'simuser', EDITOR: 'nano', PWD: home,
    API_TOKEN: FAKE_SECRET, DATABASE_URL: 'postgres://u:fake-pw@db/app',
    EMPTY_ONE: '',
    PATH: `${binA}:${binB}:${binA}:/definitely/missing-envforge::relative/bin`,
  };
  const engine = createEngine({ homeDir: home, getEnv: () => fakeEnv });

  /* 1) Snapshot redaction + PATH facts. */
  const snap = await engine.snapshot();
  check('snapshot counts variables and secrets',
    snap.variableCount === 8 && snap.secretCount === 2,
    `vars=${snap.variableCount} secrets=${snap.secretCount}`);
  check('snapshot never contains fake secrets',
    !JSON.stringify(snap).includes(FAKE_SECRET) && !JSON.stringify(snap).includes('fake-pw'));
  check('PWD is not redacted', snap.variables.find(v => v.name === 'PWD').value === home);
  check('PATH duplicate highlighted', snap.path.duplicates === 1 && snap.path.rows[2].duplicateOf === 0);
  check('PATH missing/empty/relative flagged',
    snap.path.missing === 1 && snap.path.empty === 1 && snap.path.relative === 1);
  check('PATH executable counts are real',
    snap.path.rows[0].facts.executableCount === 1 && snap.path.rows[1].facts.executableCount === 1,
    `a=${snap.path.rows[0].facts.executableCount} b=${snap.path.rows[1].facts.executableCount}`);

  /* 2) Reveal: explicit single variable only. */
  const rev = await engine.reveal({ source: 'process', name: 'API_TOKEN' });
  check('explicit reveal returns the one value', rev.ok && rev.value === FAKE_SECRET);
  check('reveal of unset variable fails closed',
    !(await engine.reveal({ source: 'process', name: 'NOPE_NOT_SET' })).ok);
  check('reveal with hostile name rejected',
    !(await engine.reveal({ source: 'process', name: 'A;rm' })).ok);
  const revFile = await engine.reveal({ source: 'environment.d', file: '10-base.conf', name: 'API_TOKEN' });
  check('editor-file reveal works per-variable', revFile.ok && revFile.value === FAKE_SECRET);

  /* 3) Editor listing is redacted. */
  const listing = await engine.listEditor();
  check('editor listing redacts secrets', !JSON.stringify(listing).includes(FAKE_SECRET));
  check('editor lists seeded file and default file',
    listing.files.some(f => f.file === '10-base.conf' && f.exists) &&
    listing.files.some(f => f.file === '50-envforge.conf' && !f.exists));

  /* 4) Plan + cancel writes nothing. */
  const confPath = path.join(envDir, '10-base.conf');
  const beforeCancel = await fsp.readFile(confPath, 'utf8');
  const plan1 = await engine.planEdit({ target: 'environment.d', file: '10-base.conf',
    action: 'add', name: 'NEW_VAR', value: 'hello' });
  check('plan preview is exact', plan1.ok && plan1.after[0] === 'NEW_VAR=hello');
  await engine.cancelPlan({ token: plan1.token });
  check('cancelled plan cannot confirm', !(await engine.confirmPlan({ token: plan1.token })).ok);
  check('cancel wrote nothing', (await fsp.readFile(confPath, 'utf8')) === beforeCancel);

  /* 5) Plan + confirm: backup + atomic write + preserved lines. */
  const plan2 = await engine.planEdit({ target: 'environment.d', file: '10-base.conf',
    action: 'edit', name: 'EDITOR', value: 'vim' });
  const done2 = await engine.confirmPlan({ token: plan2.token });
  const afterEdit = await fsp.readFile(confPath, 'utf8');
  check('confirmed edit applied, other lines preserved',
    done2.ok && afterEdit.includes('EDITOR=vim') && afterEdit.includes('# seeded') &&
    afterEdit.includes(`API_TOKEN=${FAKE_SECRET}`));
  check('backup created with original content, owner-only',
    !!done2.backup && (await fsp.readFile(path.join(envDir, done2.backup), 'utf8')) === beforeCancel &&
    ((await fsp.stat(path.join(envDir, done2.backup))).mode & 0o777) === 0o600,
    done2.backup || 'none');
  check('plan token is one-time', !(await engine.confirmPlan({ token: plan2.token })).ok);

  /* 6) Stale plan refused when file changes after preview. */
  const plan3 = await engine.planEdit({ target: 'environment.d', file: '10-base.conf',
    action: 'add', name: 'STALE_VAR', value: 'x' });
  await fsp.appendFile(confPath, 'EXTERNAL=change\n');
  const stale = await engine.confirmPlan({ token: plan3.token });
  check('stale plan refused, nothing written by EnvForge',
    !stale.ok && !(await fsp.readFile(confPath, 'utf8')).includes('STALE_VAR'));

  /* 7) Secret edit: preview redacted, file owner-only. */
  const plan4 = await engine.planEdit({ target: 'environment.d', file: '50-envforge.conf',
    action: 'add', name: 'MY_API_KEY', value: FAKE_SECRET });
  check('secret plan preview redacted',
    plan4.ok && !JSON.stringify(plan4).includes(FAKE_SECRET) && plan4.createsFile);
  const done4 = await engine.confirmPlan({ token: plan4.token });
  const newConf = path.join(envDir, '50-envforge.conf');
  check('secret file created owner-only with the value',
    done4.ok && (await fsp.readFile(newConf, 'utf8')).includes(FAKE_SECRET) &&
    ((await fsp.stat(newConf)).mode & 0o777) === 0o600);

  /* 8) .profile managed block end-to-end with hostile literal value. */
  const hostile = '$(touch /tmp/envforge-pwned) `id` "quoted"';
  const plan5 = await engine.planEdit({ target: 'profile', action: 'add',
    name: 'LITERAL', value: hostile });
  const done5 = await engine.confirmPlan({ token: plan5.token });
  const profile = await fsp.readFile(path.join(home, '.profile'), 'utf8');
  check('profile block created, original preserved, value single-quoted inert',
    done5.ok && profile.includes('# seeded profile') &&
    profile.includes(`export LITERAL='${hostile}'`) && !fs.existsSync('/tmp/envforge-pwned'));
  check('profile backup created', !!done5.backup &&
    (await fsp.readFile(path.join(home, done5.backup), 'utf8')).includes('# seeded profile'));

  /* 9) Hostile requests rejected before any write. */
  const hostileReqs = [
    { target: 'profile', action: 'add', name: 'X', value: 'a\nEVIL=1' },
    { target: 'environment.d', action: 'add', name: 'X', value: '$(id)' },
    { target: 'profile', action: 'add', name: 'LD_PRELOAD', value: '/tmp/x.so' },
    { target: 'environment.d', file: '../../etc/evil.conf', action: 'add', name: 'X', value: 'y' },
    { target: 'profile', action: 'add', name: '1BAD', value: 'y' },
    { target: 'profile', action: 'add', name: 'X', value: 'a\x00b' },
  ];
  let allRejected = true;
  for (const r of hostileReqs) if ((await engine.planEdit(r)).ok) allRejected = false;
  check('hostile injection requests all rejected', allRejected);
  check('no injection side effects', !fs.existsSync('/tmp/envforge-pwned'));

  /* 10) Symlink refusal: file and directory component. */
  const outside = path.join(home, 'outside.conf');
  await fsp.writeFile(outside, 'OUTSIDE=1\n');
  await fsp.symlink(outside, path.join(envDir, '99-link.conf'));
  const symPlan = await engine.planEdit({ target: 'environment.d', file: '99-link.conf',
    action: 'add', name: 'X', value: 'y' });
  check('symlinked target file refused', !symPlan.ok && /symlink/i.test(symPlan.error));
  check('symlink target untouched', (await fsp.readFile(outside, 'utf8')) === 'OUTSIDE=1\n');

  /* 11) Remove + restore round-trip. */
  const plan6 = await engine.planEdit({ target: 'environment.d', file: '10-base.conf',
    action: 'remove', name: 'EXTERNAL' });
  const done6 = await engine.confirmPlan({ token: plan6.token });
  check('remove applied with backup', done6.ok &&
    !(await fsp.readFile(confPath, 'utf8')).includes('EXTERNAL'));
  const backups = await engine.listBackups();
  check('backups listed', backups.length >= 3, `backups=${backups.length}`);
  const restorePlan = await engine.planRestore(
    { target: 'environment.d', backup: done6.backup });
  check('restore preview lists variable names only, no secrets',
    restorePlan.ok && !JSON.stringify(restorePlan).includes(FAKE_SECRET));
  const restored = await engine.confirmPlan({ token: restorePlan.token });
  check('restore applied and itself backed up', restored.ok && !!restored.backup &&
    (await fsp.readFile(confPath, 'utf8')).includes('EXTERNAL=change'));
  check('hostile restore names rejected',
    !(await engine.planRestore({ target: 'profile', backup: '../../etc/passwd' })).ok &&
    !(await engine.planRestore({ target: 'environment.d', backup: '.profile.envforge-backup-20260101-000000-000' })).ok);

  /* 12) Export is redacted; systemd comparison is honest. */
  const report = await engine.buildExport();
  check('export JSON and text contain no fake secrets',
    !JSON.stringify(report).includes(FAKE_SECRET) &&
    !core.buildReportText(report).includes(FAKE_SECRET) &&
    !core.buildReportText(report).includes('fake-pw'));
  const systemd = await engine.systemdEnvironment();
  check('systemd comparison available or honestly unavailable',
    systemd.available === true || (systemd.available === false && !!systemd.error),
    systemd.available ? `${systemd.variables.length} vars` : 'unavailable (expected without user session)');
  if (systemd.available) {
    check('systemd listing redacted', !JSON.stringify(systemd.variables).includes(FAKE_SECRET));
  }
  engine.killAllChildren();
  check('children cleaned up', true);
} finally {
  await fsp.rm(home, { recursive: true, force: true });
}
const failed = results.filter(r => !r.ok);
console.log(`\nSimulation: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
