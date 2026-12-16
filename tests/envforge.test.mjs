// EnvForge unit tests by A.R.J. Pure core logic: redaction, validation,
// parsing/rendering, PATH analysis, comparison, and redacted reports.
// Fake secret values only; never real credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const core = createRequire(import.meta.url)('../core.js');

const FAKE = 'fake-secret-value-12345';

test('secret names are classified by segment and fused forms', () => {
  for (const n of ['API_TOKEN', 'MY_SECRET', 'DB_PASSWORD', 'AWS_SECRET_ACCESS_KEY',
    'PRIVATE_KEY', 'AUTH_HEADER', 'SESSION_ID', 'COOKIE_JAR', 'CLIENT_CREDENTIALS',
    'SIGNING_KEY', 'apiKey', 'accessToken', 'MY_APIKEY', 'PASSPHRASE', 'OTP_CODE',
    'WEBHOOK_URL', 'DATABASE_DSN', 'ENCRYPTION_SALT']) {
    assert.equal(core.isSecretName(n), true, n);
  }
});

test('ordinary names are not secrets (PWD, KEYBOARD, MONKEY, PATH)', () => {
  for (const n of ['PWD', 'OLDPWD', 'KEYBOARD_LAYOUT', 'MONKEY', 'PATH', 'HOME',
    'USER', 'LANG', 'EDITOR', 'TOKENIZER_PATH', 'SECRETARY_NAME'.replace('SECRETARY', 'OFFICE')]) {
    assert.equal(core.isSecretName(n), false, n);
  }
});

test('credential-bearing URLs are secret under innocent names', () => {
  assert.equal(core.isSecret('DATABASE_URL', 'postgres://user:pass@host/db'), true);
  assert.equal(core.isSecret('DATABASE_URL', 'postgres://host/db'), false);
  assert.equal(core.isSecret('SITE', 'https://example.com/path'), false);
  assert.equal(core.redactValue('DATABASE_URL', 'postgres://user:pass@host/db'), core.REDACTED);
});

test('redaction never returns the secret value', () => {
  assert.equal(core.redactValue('API_TOKEN', FAKE), core.REDACTED);
  assert.equal(core.redactValue('EDITOR', 'nano'), 'nano');
  assert.equal(core.redactValue('API_TOKEN', ''), '');
  const shaped = core.shapeVariables({ API_TOKEN: FAKE, EDITOR: 'nano' });
  assert.ok(!JSON.stringify(shaped).includes(FAKE));
  assert.equal(shaped.find(v => v.name === 'API_TOKEN').value, core.REDACTED);
});

test('variable name validation is strict', () => {
  assert.equal(core.validateVarName('MY_VAR1').ok, true);
  assert.equal(core.validateVarName('_PRIVATE').ok, true);
  for (const bad of ['', '1ABC', 'A-B', 'A B', 'A=B', 'A;rm', '$(x)', 'A\nB', 'é', 'A'.repeat(129)]) {
    assert.equal(core.validateVarName(bad).ok, false, JSON.stringify(bad));
  }
});

test('value validation rejects injection vectors', () => {
  assert.equal(core.validateVarValue('hello world', 'profile').ok, true);
  assert.equal(core.validateVarValue('$(rm -rf /)', 'profile').ok, true, 'inert when single-quoted');
  assert.equal(core.validateVarValue('$(rm -rf /)', 'environment.d').ok, false, 'systemd would expand');
  assert.equal(core.validateVarValue('`id`', 'environment.d').ok, false);
  assert.equal(core.validateVarValue('$HOME/bin', 'environment.d').ok, false);
  for (const bad of ['a\nEVIL=1', 'a\rb', 'a\x00b', 'a\x1bb', ' lead', 'trail ', 'x'.repeat(4097)]) {
    assert.equal(core.validateVarValue(bad, 'profile').ok, false, JSON.stringify(bad.slice(0, 20)));
    assert.equal(core.validateVarValue(bad, 'environment.d').ok, false, JSON.stringify(bad.slice(0, 20)));
  }
});

test('edit request validation: targets, files, blocked names, warnings', () => {
  assert.equal(core.validateEditRequest({ target: 'profile', action: 'add', name: 'FOO', value: 'bar' }).ok, true);
  assert.equal(core.validateEditRequest({ target: 'environment.d', action: 'add', name: 'FOO', value: 'bar' }).file, '50-envforge.conf');
  for (const bad of [
    { target: 'etc', action: 'add', name: 'FOO', value: 'bar' },
    { target: 'profile', action: 'overwrite', name: 'FOO', value: 'bar' },
    { target: 'environment.d', action: 'add', name: 'FOO', value: 'bar', file: '../evil.conf' },
    { target: 'environment.d', action: 'add', name: 'FOO', value: 'bar', file: 'x.txt' },
    { target: 'environment.d', action: 'add', name: 'FOO', value: 'bar', file: 'a/b.conf' },
    { target: 'profile', action: 'add', name: 'LD_PRELOAD', value: '/tmp/x.so' },
    { target: 'profile', action: 'add', name: 'NODE_OPTIONS', value: '--require /tmp/x' },
    { target: 'profile', action: 'add', name: 'BASH_ENV', value: '/tmp/x' },
    { target: 'profile', action: 'add', name: 'FOO', value: 'a\nEVIL=1' },
  ]) assert.equal(core.validateEditRequest(bad).ok, false, JSON.stringify(bad));
  assert.equal(core.validateEditRequest({ target: 'profile', action: 'add', name: 'PATH', value: '/x' }).risk, 'warn');
  assert.equal(core.validateEditRequest({ target: 'profile', action: 'add', name: 'API_TOKEN', value: FAKE }).secret, true);
  assert.equal(core.validateEditRequest({ target: 'profile', action: 'remove', name: 'LD_PRELOAD' }).ok, false,
    'blocked names refused even for remove through the GUI');
});

test('environment.d parse preserves comments and quoted values', () => {
  const text = '# comment\nFOO=bar\nQUOTED="a b"\nSINGLE=\'c d\'\nEMPTY=\nnot an assignment\n';
  const { entries } = core.parseEnvConf(text);
  assert.deepEqual(entries.map(e => [e.name, e.value]),
    [['FOO', 'bar'], ['QUOTED', 'a b'], ['SINGLE', 'c d'], ['EMPTY', '']]);
});

test('environment.d add/edit/remove preserves untouched lines exactly', () => {
  const text = '# keep me\nFOO=old\nOTHER=stay\nFOO=duplicate\n';
  const add = core.applyEnvConfEdit(text, { action: 'add', name: 'NEW', value: 'a b' });
  assert.equal(add.text, '# keep me\nFOO=old\nOTHER=stay\nFOO=duplicate\nNEW="a b"\n');
  const edit = core.applyEnvConfEdit(text, { action: 'edit', name: 'FOO', value: 'new' });
  assert.equal(edit.text, '# keep me\nFOO=new\nOTHER=stay\n');
  assert.equal(edit.duplicatesRemoved, 1);
  const remove = core.applyEnvConfEdit(text, { action: 'remove', name: 'FOO' });
  assert.equal(remove.text, '# keep me\nOTHER=stay\n');
  assert.equal(core.applyEnvConfEdit(text, { action: 'add', name: 'FOO', value: 'x' }).ok, false);
  assert.equal(core.applyEnvConfEdit(text, { action: 'edit', name: 'NOPE', value: 'x' }).ok, false);
  assert.equal(core.applyEnvConfEdit('', { action: 'add', name: 'A', value: '1' }).text, 'A=1\n');
});

test('environment.d preview redacts secret lines', () => {
  const r = core.applyEnvConfEdit(`API_TOKEN=${FAKE}\n`,
    { action: 'edit', name: 'API_TOKEN', value: 'another-fake' });
  assert.ok(!r.before.join(' ').includes(FAKE));
  assert.ok(!r.after.join(' ').includes('another-fake'));
  assert.ok(r.text.includes('another-fake'), 'file content carries the value; preview does not');
});

test('profile managed block: create, edit, remove, preserve surroundings', () => {
  const base = '# my profile\nexport EDITOR=nano\n';
  const add = core.applyProfileEdit(base, { action: 'add', name: 'FOO', value: "a'b $HOME `id`" });
  assert.ok(add.text.startsWith(base));
  assert.ok(add.text.includes(core.BLOCK_START));
  assert.ok(add.text.includes(`export FOO='a'\\''b $HOME \`id\`'`));
  const loc = core.locateProfileBlock(add.text);
  assert.equal(loc.block.entries[0].value, "a'b $HOME `id`", 'round-trips exactly');
  const edit = core.applyProfileEdit(add.text, { action: 'edit', name: 'FOO', value: 'bar' });
  assert.ok(edit.text.includes("export FOO='bar'"));
  assert.ok(edit.text.startsWith(base));
  const remove = core.applyProfileEdit(edit.text, { action: 'remove', name: 'FOO' });
  assert.ok(!remove.text.includes('FOO'));
  assert.ok(remove.text.includes(core.BLOCK_START), 'empty block remains, harmless');
  assert.equal(core.applyProfileEdit(base, { action: 'remove', name: 'FOO' }).ok, false);
  assert.equal(core.applyProfileEdit(add.text, { action: 'add', name: 'FOO', value: 'x' }).ok, false);
});

test('profile block fails closed on malformed markers or foreign lines', () => {
  const dup = `${core.BLOCK_START}\n${core.BLOCK_START}\n${core.BLOCK_END}\n`;
  assert.equal(core.applyProfileEdit(dup, { action: 'add', name: 'A', value: '1' }).ok, false);
  const foreign = `${core.BLOCK_START}\nrm -rf /\n${core.BLOCK_END}\n`;
  assert.equal(core.applyProfileEdit(foreign, { action: 'add', name: 'A', value: '1' }).ok, false);
  const unclosed = `${core.BLOCK_START}\nexport A='1'\n`;
  assert.equal(core.applyProfileEdit(unclosed, { action: 'add', name: 'B', value: '2' }).ok, false);
});

test('profile preview redacts secrets', () => {
  const text = `${core.BLOCK_START}\nexport API_TOKEN='${FAKE}'\n${core.BLOCK_END}\n`;
  const r = core.applyProfileEdit(text, { action: 'remove', name: 'API_TOKEN' });
  assert.ok(!r.before.join(' ').includes(FAKE));
});

test('PATH analysis flags duplicates, empty, relative, missing, unsafe', () => {
  const facts = [
    { exists: true, isDir: true, searchable: true, writableByOthers: false, executableCount: 10 },
    { exists: true, isDir: true, searchable: true, writableByOthers: false, executableCount: 10 },
    null,
    { exists: false, isDir: false, searchable: false, writableByOthers: false, executableCount: null },
    { exists: true, isDir: true, searchable: true, writableByOthers: true, executableCount: 3 },
    null,
  ];
  const a = core.analyzePath('/usr/bin:/usr/bin/:relative/bin:/nope:/tmp/shared:', facts);
  assert.equal(a.total, 6);
  assert.equal(a.duplicates, 1, 'trailing-slash duplicate detected');
  assert.equal(a.rows[1].duplicateOf, 0);
  assert.equal(a.missing, 1);
  assert.equal(a.empty, 1);
  assert.equal(a.relative, 1);
  assert.ok(a.rows[4].issues.some(i => i.includes('Writable by everyone')));
  assert.ok(a.rows[5].issues.some(i => i.includes('current directory')));
  assert.equal(core.analyzePath('', []).total, 0);
  assert.equal(core.analyzePath(null, []).total, 0);
});

test('PATH comparison: only-in, order changes, duplicates', () => {
  const r = core.comparePath('/a:/b:/c:/b', '/c:/a:/d');
  assert.deepEqual(r.onlyA, ['/b']);
  assert.deepEqual(r.onlyB, ['/d']);
  assert.deepEqual(r.common.sort(), ['/a', '/c']);
  assert.deepEqual(r.orderChanged.sort(), ['/a', '/c']);
  assert.deepEqual(r.duplicatesA, ['/b']);
  assert.deepEqual(r.duplicatesB, []);
  const same = core.comparePath('/a:/b', '/a:/b/');
  assert.equal(same.onlyA.length + same.onlyB.length + same.orderChanged.length, 0);
});

test('report is always redacted in JSON and text forms', () => {
  const report = core.buildReport({
    env: { API_TOKEN: FAKE, EDITOR: 'nano', PATH: '/usr/bin:/usr/bin' },
    generatedAt: '2026-01-01T00:00:00.000Z',
    pathAnalysis: core.analyzePath('/usr/bin:/usr/bin', [null, null]),
    editorFiles: [{ target: 'profile', file: '.profile', exists: true,
      entries: [{ name: 'MY_SECRET', value: FAKE }, { name: 'FOO', value: 'bar' }] }],
  });
  assert.ok(!JSON.stringify(report).includes(FAKE));
  assert.ok(!core.buildReportText(report).includes(FAKE));
  assert.equal(report.secretCount, 1);
  assert.ok(core.buildReportText(report).includes('EDITOR=nano'));
  assert.ok(core.buildReportText(report).includes('Duplicate of entry 1'));
});

test('settings validation coerces hostile input to safe defaults', () => {
  assert.deepEqual(core.validateSettings(null),
    { reducedMotion: false, revealAutoHide: true, showEmpty: true });
  assert.deepEqual(core.validateSettings({ reducedMotion: 'yes', revealAutoHide: 0, extra: 1 }),
    { reducedMotion: false, revealAutoHide: true, showEmpty: true });
  assert.deepEqual(core.validateSettings({ reducedMotion: true, revealAutoHide: false, showEmpty: false }),
    { reducedMotion: true, revealAutoHide: false, showEmpty: false });
});

test('long values are truncated for display, secrets never partially shown', () => {
  const shaped = core.shapeVariables({ LONG: 'x'.repeat(5000), API_KEY: 'y'.repeat(5000) });
  const long = shaped.find(v => v.name === 'LONG');
  assert.equal(long.value.length, 2000);
  assert.equal(long.truncated, true);
  assert.equal(shaped.find(v => v.name === 'API_KEY').value, core.REDACTED);
});
