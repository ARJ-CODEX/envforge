// EnvForge self bug-hunt regression tests — A.R.J (2026-12-25):
// deep paths verified against pre-fix source with probes before fixing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createEngine } = require('../engine.js');
const core = require('../core.js');
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

function tmpHome() { return fs.mkdtempSync(path.join(os.tmpdir(), 'ef-hunt-')); }
function confHome(text, mode) {
  const home = tmpHome();
  const dir = path.join(home, '.config', 'environment.d');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, '50-envforge.conf');
  fs.writeFileSync(file, text);
  if (mode) fs.chmodSync(file, mode);
  return { home, dir, file };
}

test('non-UTF8 profile/conf file is refused, never silently corrupted', async () => {
  const { home, file } = confHome('A=1\n');
  const raw = Buffer.concat([Buffer.from('# caf'), Buffer.from([0xe9]),
    Buffer.from('\nA=1\n')]);
  fs.writeFileSync(file, raw);
  const engine = createEngine({ homeDir: home, getEnv: () => ({}) });
  const plan = await engine.planEdit({ target: 'environment.d',
    action: 'edit', name: 'A', value: '2' });
  assert.equal(plan.ok, false);
  assert.match(plan.error, /not valid UTF-8/);
  assert.deepEqual(fs.readFileSync(file), raw, 'bytes untouched');
});

test('spawn output: UTF-8 split across chunks decodes intact, env cleaned', async () => {
  const engine = createEngine({ homeDir: tmpHome(), getEnv: () => ({}) });
  const prev = process.env.LD_PRELOAD;
  process.env.LD_PRELOAD = '/tmp/evil.so';
  try {
    const r = await engine._runBounded(process.execPath, ['-e',
      "process.stdout.write(Buffer.from([0xc3]));" +
      "setTimeout(()=>{process.stdout.write(Buffer.from([0xa9]));" +
      "process.stdout.write('|' + (process.env.LD_PRELOAD || 'no-ld') +" +
      "'|' + process.env.PATH);},60);"], 5000);
    assert.equal(r.code, 0);
    assert.ok(r.out.startsWith('é|no-ld|/usr/local/sbin:'), r.out);
    assert.equal(r.truncated, false);
  } finally {
    if (prev === undefined) delete process.env.LD_PRELOAD;
    else process.env.LD_PRELOAD = prev;
  }
});

test('secret classification: PASS/PWD/AUTHORIZATION names and token values', () => {
  assert.equal(core.isSecretName('MY_PASS'), true);
  assert.equal(core.isSecretName('DB_PWD'), true);
  assert.equal(core.isSecretName('AUTHORIZATION'), true);
  assert.equal(core.isSecretName('PWD'), false);
  assert.equal(core.isSecretName('OLDPWD'), false);
  for (const v of ['ghp_1234567890abcdefghij', 'AKIAIOSFODNN7EXAMPLE',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature',
    'https://example.com/?token=abc123', 'Bearer abcdefghijklmnop',
    '-----BEGIN PRIVATE KEY-----']) {
    assert.equal(core.isSecret('MY_CONFIG', v), true, v.slice(0, 24));
    assert.equal(core.redactValue('MY_CONFIG', v), core.REDACTED);
  }
});

test('code-loading and login-identity names blocked or warned', () => {
  for (const n of ['LD_LIBRARY_PATH', 'OPENSSL_CONF', 'LESSOPEN',
    'SSH_ASKPASS', 'GLIBC_TUNABLES']) {
    assert.equal(core.nameRisk(n), 'blocked', n);
    assert.equal(core.validateEditRequest({ target: 'profile',
      action: 'add', name: n, value: 'x' }).ok, false, n);
  }
  for (const n of ['HOME', 'SHELL', 'USER', 'EDITOR', 'XDG_CONFIG_HOME']) {
    assert.equal(core.nameRisk(n), 'warn', n);
  }
  assert.equal(core.validateVarValue('a\u202eb', 'profile').ok, false,
    'bidi override rejected');
  assert.equal(core.validateVarValue('a\u200bb', 'environment.d').ok, false);
});

test('cross-file and outside-block overrides warn in the preview', async () => {
  const { home, dir } = confHome('A=1\n');
  fs.writeFileSync(path.join(dir, '90-later.conf'), 'FOO=later\n');
  let engine = createEngine({ homeDir: home, getEnv: () => ({}) });
  let plan = await engine.planEdit({ target: 'environment.d',
    action: 'add', name: 'FOO', value: 'mine' });
  assert.equal(plan.ok, true, JSON.stringify(plan));
  assert.ok(plan.warnings.some(w => /90-later\.conf.*override/.test(w)),
    JSON.stringify(plan.warnings));

  const home2 = tmpHome();
  fs.writeFileSync(path.join(home2, '.profile'),
    '# >>> EnvForge managed environment >>>\nexport FOO=\'block\'\n' +
    '# <<< EnvForge managed environment <<<\nexport FOO=outside\n');
  engine = createEngine({ homeDir: home2, getEnv: () => ({}) });
  plan = await engine.planEdit({ target: 'profile', action: 'edit',
    name: 'FOO', value: 'new' });
  assert.equal(plan.ok, true, JSON.stringify(plan));
  assert.ok(plan.warnings.some(w => /outside the EnvForge block later/.test(w)),
    JSON.stringify(plan.warnings));
});

test('editing a file that already holds a secret tightens it to owner-only', async () => {
  const { home, file } = confHome('MY_TOKEN=abc\nA=1\n', 0o644);
  const engine = createEngine({ homeDir: home, getEnv: () => ({}) });
  const plan = await engine.planEdit({ target: 'environment.d',
    action: 'edit', name: 'A', value: '2' });
  assert.equal((await engine.confirmPlan({ token: plan.token })).ok, true);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('plan store is capped; oldest preview expires instead of growing', async () => {
  const engine = createEngine({ homeDir: tmpHome(), getEnv: () => ({}) });
  const tokens = [];
  for (let i = 0; i < 25; i++) {
    const p = await engine.planEdit({ target: 'profile', action: 'add',
      name: 'V' + i, value: 'x' });
    assert.equal(p.ok, true);
    tokens.push(p.token);
  }
  const first = await engine.confirmPlan({ token: tokens[0] });
  assert.equal(first.ok, false);
  assert.match(first.error, /expired or was cancelled/);
});

test('report text cannot forge lines; caps disclosed; values truncated', () => {
  const report = core.buildReport({
    env: { A: 'x\nFAKE=1', PATH: '/bin\n=evil' }, generatedAt: 't',
    pathAnalysis: core.analyzePath('/bin\n=evil', null),
    editorFiles: [{ target: 'profile', file: '.profile', exists: true,
      entries: [{ name: 'LONG', value: 'y'.repeat(5000) }] }],
  });
  const text = core.buildReportText(report);
  assert.ok(!text.split('\n').some(l => l === 'FAKE=1' || l === '=evil'), text);
  assert.equal(report.editorFiles[0].variables[0].truncated, true);
  assert.ok(report.editorFiles[0].variables[0].value.length <= 2000);
  const many = {};
  for (let i = 0; i < core.MAX_VARS + 3; i++) many['V' + i] = 'x';
  const capped = core.buildReport({ env: many, generatedAt: 't', editorFiles: [] });
  assert.equal(capped.variablesTruncated, true);
  assert.match(core.buildReportText(capped), /truncated/);
});

test('truncation is code-point safe; PATH rows capped with flag', () => {
  const shaped = core.shapeVariables({ A: 'x'.repeat(1999) + '😀y' })[0];
  assert.ok(!/[\ud800-\udbff]$/.test(shaped.value), 'no lone surrogate');
  const analysis = core.analyzePath(Array(600).fill('/bin').join(':'), null);
  assert.equal(analysis.rows.length, core.MAX_PATH_ROWS);
  assert.equal(analysis.total, 600);
  assert.equal(analysis.truncated, true);
});

test('environment.d rendering quotes backslash/semicolon values', () => {
  for (const v of ['a\\b', 'a;b', 'C:\\path']) {
    const line = core.renderEnvConfLine('X', v);
    assert.ok(line.startsWith('X="'), line);
    assert.equal(core.parseEnvConfLine(line).value, v);
  }
});

test('editor listing caps entries and truncates long values with flags', async () => {
  const lines = [];
  for (let i = 0; i < 600; i++) lines.push(`V${i}=x`);
  lines.push('LONG=' + 'z'.repeat(5000));
  const { home } = confHome(lines.join('\n') + '\n');
  const engine = createEngine({ homeDir: home, getEnv: () => ({}) });
  const editor = await engine.listEditor();
  const f = editor.files.find(x => x.file === '50-envforge.conf');
  assert.equal(f.entries.length, 512);
  assert.equal(f.entriesTruncated, true);
  assert.equal(f.entriesTotal, 601);
});

test('IPC sender guard, permission denial, CSP, renderer race guards', () => {
  const main = read('main.js');
  assert.match(main, /event\.sender !== win\.webContents/);
  assert.match(main, /senderFrame/);
  assert.match(main, /setPermissionRequestHandler/);
  assert.match(main, /will-attach-webview/);
  assert.match(main, /settings = validated; \/\/ commit only after verified write/);
  assert.match(main, /Refusing to export through a symlinked file/);
  const html = read('index.html');
  for (const d of ["object-src 'none'", "base-uri 'none'",
    "form-action 'none'", "frame-src 'none'"]) assert.ok(html.includes(d), d);
  const app = read('app.js');
  assert.match(app, /revealGeneration/);
  assert.match(app, /refreshSeq/);
  assert.match(app, /modalBusy/);
  assert.match(app, /planBusy/);
  assert.doesNotMatch(app, /settings = await api\.settingsSet/);
});

test('docs parity: SHA256SUMS name, no public untested warnings', () => {
  for (const f of ['GUIDE.md', 'guide.js', 'README.md']) {
    assert.ok(!read(f).includes('SHA256SUMS.txt'), f);
  }
  assert.ok(!/untested/i.test(read('RELEASE_NOTES.md')));
  assert.ok(read('.gitignore').includes('release/'));
  assert.ok(fs.existsSync(new URL('../.github/workflows/test.yml', import.meta.url)));
  assert.ok(fs.existsSync(new URL('../package-lock.json', import.meta.url)));
});
