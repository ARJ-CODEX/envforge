// EnvForge final-batch regression tests — A.R.J (2026-12-27):
// paid-feature additions (bulk import, cross-file audit, PATH cleanup,
// copy formats) plus parser-context, secret-masking, and preview-truth
// bug hunts. Bash oracle tests run real bash; no fake secrets are real.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createEngine } = require('../engine.js');
const core = require('../core.js');
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const FAKE = 'fake-secret-value-1234567890';

function tmpHome() { return fs.mkdtempSync(path.join(os.tmpdir(), 'ef-final-')); }

test('secret masking: empty-user URLs, PAT names, token shapes, references', () => {
  assert.equal(core.isSecret('REDIS_URL', 'redis://:hunter2@host:6379'), true);
  assert.equal(core.isSecretName('GITHUB_PAT'), true);
  assert.equal(core.isSecretName('PAT'), true);
  for (const v of [
    'sk-proj-abcdefghijklmnopqrstuvwxyz123456',
    'AIzaSyA1234567890abcdefghijklmnopqrstu',
    'glpat-1234567890abcdefghij',
    'Server=db;User Id=u;Password=hunter2;',
    'Authorization: Bearer abcdefgh12345678',
    '$MY_TOKEN', '${API_SECRET}',
    'https://example.com/cb#access_token=abcdef123456',
  ]) assert.equal(core.isSecret('MY_CONFIG', v), true, v.slice(0, 28));
  for (const n of ['KEYBOARD_LAYOUT', 'MONKEY', 'TOKENIZER', 'PASSAGE', 'PWD', 'OLDPWD']) {
    assert.equal(core.isSecretName(n), false, n);
  }
  assert.equal(core.isSecret('HOME', '/home/user'), false);
  assert.equal(core.isSecret('FOO', '$HOME/bin'), false);
});

test('environment.d parser contexts: spaces, escapes, expansion, quotes', () => {
  const text = [
    'SPACED = value',
    'ESCAPED=a\\ b\\#c',
    'DOLLAR=$$HOME',
    'REF=$HOME/bin',
    'BRACED=${HOME}/bin',
    'SINGLE=\'$HOME literal-ish\'',
    'DOUBLE="a \\"b\\" c"',
    'WIN=C:\\\\tools',
    '',
  ].join('\n');
  const { entries } = core.parseEnvConf(text);
  const byName = Object.fromEntries(entries.map(e => [e.name, e]));
  assert.equal(byName.SPACED.value, 'value');
  assert.equal(byName.ESCAPED.value, 'a b#c');
  assert.equal(byName.DOLLAR.value, '$HOME');
  assert.equal(byName.DOLLAR.expands, false);
  assert.equal(byName.REF.expands, true);
  assert.equal(byName.BRACED.expands, true);
  assert.equal(byName.SINGLE.expands, true, 'single quotes do not stop systemd expansion');
  assert.equal(byName.DOUBLE.value, 'a "b" c');
  assert.equal(byName.WIN.value, 'C:\\tools');
});

test('environment.d multiline/continued records are one assignment', () => {
  const text = 'FOO="line1\nFAKE=evil\nline2"\nBAR=foo\\\nbar\nNEXT=1\n';
  const { entries } = core.parseEnvConf(text);
  assert.deepEqual(entries.map(e => e.name), ['FOO', 'BAR', 'NEXT'],
    'fake assignment inside a quoted value is not listed');
  assert.equal(entries[0].value, 'line1\nFAKE=evil\nline2');
  assert.equal(entries[1].value, 'foobar');
  const edit = core.applyEnvConfEdit(text, { action: 'edit', name: 'BAR', value: 'new' });
  assert.equal(edit.text, 'FOO="line1\nFAKE=evil\nline2"\nBAR=new\nNEXT=1\n',
    'continuation tail is replaced with the record, not orphaned');
  const remove = core.applyEnvConfEdit(text, { action: 'remove', name: 'FOO' });
  assert.equal(remove.text, 'BAR=foo\\\nbar\nNEXT=1\n');
  const addFake = core.applyEnvConfEdit(text, { action: 'add', name: 'FAKE', value: 'x' });
  assert.equal(addFake.ok, true, 'FAKE inside quotes does not block a real add');
  assert.ok(addFake.text.endsWith('FAKE=x\n'));
});

test('environment.d unterminated quote/continuation refuses add, allows earlier edit', () => {
  const unterm = 'FOO=1\nBAR="never closed\n';
  assert.equal(core.parseEnvConf(unterm).unterminated, true);
  assert.equal(core.applyEnvConfEdit(unterm, { action: 'add', name: 'NEW', value: 'x' }).ok, false);
  assert.equal(core.applyEnvConfEdit(unterm, { action: 'edit', name: 'FOO', value: '2' }).ok, true);
  const cont = 'FOO=1\nBAR=foo\\';
  assert.equal(core.applyEnvConfEdit(cont, { action: 'add', name: 'NEW', value: 'x' }).ok, false);
});

test('environment.d CRLF and missing trailing newline are preserved', () => {
  const crlf = '# c\r\nFOO=old\r\nOTHER=stay\r\n';
  const edit = core.applyEnvConfEdit(crlf, { action: 'edit', name: 'FOO', value: 'new' });
  assert.equal(edit.text, '# c\r\nFOO=new\r\nOTHER=stay\r\n');
  assert.deepEqual(edit.before, ['FOO=old']);
  assert.deepEqual(edit.after, ['FOO=new']);
  const noNl = core.applyEnvConfEdit('FOO=old', { action: 'edit', name: 'FOO', value: 'new' });
  assert.equal(noNl.text, 'FOO=new');
  const addNoNl = core.applyEnvConfEdit('FOO=1', { action: 'add', name: 'BAR', value: '2' });
  assert.equal(addNoNl.text, 'FOO=1\nBAR=2');
});

test('preview truth: empty secret previews empty, real secret never leaks', () => {
  const add = core.applyEnvConfEdit('', { action: 'add', name: 'API_TOKEN', value: '' });
  assert.deepEqual(add.after, ['API_TOKEN=']);
  assert.equal(add.text, 'API_TOKEN=\n');
  const prof = core.applyProfileEdit('', { action: 'add', name: 'API_TOKEN', value: '' });
  assert.ok(prof.after.includes("export API_TOKEN=''"));
  const secret = core.applyEnvConfEdit(`API_TOKEN=${FAKE}\n`,
    { action: 'edit', name: 'API_TOKEN', value: '' });
  assert.ok(!secret.before.join(' ').includes(FAKE));
  assert.deepEqual(secret.after, ['API_TOKEN=']);
});

test('environment.d render round-trips a value matrix', () => {
  const values = ['plain', 'a b', 'a#b', 'a;b', "a'b", 'a"b', 'a\\b', 'a=b',
    '/usr/bin:/bin', 'a:b', 'x,y', '(a)', '[a]', 'a|b', 'a&b', 'a<b>', ''];
  for (const v of values) {
    const line = core.renderEnvConfLine('FOO', v);
    assert.equal(core.parseEnvConfLine(line).value, v, line);
  }
});

test('profile markers inside heredoc/string/backtick are not the block', () => {
  const heredoc = "cat <<'EOF'\n" + core.BLOCK_START +
    "\nexport X='1'\n" + core.BLOCK_END + "\nEOF\nexport EDITOR=nano\n";
  const loc = core.locateProfileBlock(heredoc);
  assert.equal(loc.ok, true);
  assert.equal(loc.block, null);
  const add = core.applyProfileEdit(heredoc, { action: 'add', name: 'FOO', value: 'bar' });
  assert.equal(add.ok, true);
  assert.ok(add.text.startsWith(heredoc), 'heredoc body untouched');
  assert.ok(add.text.includes("export FOO='bar'"));
  const stringy = 'MSG="start\n' + core.BLOCK_START + '\nend"\n';
  assert.equal(core.locateProfileBlock(stringy).block, null);
  const backtick = 'MSG=`echo hi\n' + core.BLOCK_START + '\n`\n';
  assert.equal(core.locateProfileBlock(backtick).block, null);
  const cont = 'echo foo\\\n' + core.BLOCK_START + '\n';
  assert.equal(core.locateProfileBlock(cont).block, null,
    'marker on a continuation line is an argument, not a marker');
  const unterm = "cat <<'EOF'\nnever closed\n";
  assert.equal(core.applyProfileEdit(unterm, { action: 'add', name: 'A', value: '1' }).ok, false,
    'appending inside an unterminated heredoc is refused');
});

test('profile shell-word parsing agrees with bash forms', () => {
  const cases = [
    ["export X='a' # comment", 'a', false],
    ['export X=\'a\'"b"c', 'abc', false],
    ['export X="a \\"b\\" \\$HOME"', 'a "b" $HOME', false],
    ['export X=a\\ b', 'a b', false],
    ['export X="$HOME/bin"', '$HOME/bin', true],
    ['export X=$HOME/bin', '$HOME/bin', true],
    ["export X='a'\\''b'", "a'b", false],
    ['export X=', '', false],
  ];
  for (const [line, value, expands] of cases) {
    const p = core.parseProfileLine(line);
    assert.ok(p, line);
    assert.equal(p.value, value, line);
    assert.equal(p.expands, expands, line);
  }
  for (const bad of [
    'export X=(a b)', 'export X=$(id)', 'export X=`id`',
    'export X=1 Y=2', 'export X=1; rm -rf /', 'export X+=y',
    'export X="unclosed', "export X='unclosed", 'export -n X=1',
  ]) assert.equal(core.parseProfileLine(bad), null, bad);
});

test('profile comment lines inside the block are preserved', () => {
  const text = core.BLOCK_START + "\n# my note\nexport FOO='1'\n\n" + core.BLOCK_END + '\n';
  const edit = core.applyProfileEdit(text, { action: 'edit', name: 'FOO', value: '2' });
  assert.equal(edit.ok, true);
  assert.ok(edit.text.includes('# my note'));
  assert.ok(edit.text.includes("export FOO='2'"));
});

test('bash oracle: rendered profile lines set exactly the value, execute nothing', () => {
  const dir = tmpHome();
  const marker = path.join(dir, 'pwned');
  const values = ['plain', "a'b", 'a"b', '$HOME', '`id`', `$(touch ${marker})`,
    'a;b', 'a|b', 'a b', 'a\\b', '*', '~', 'a#b', '', "x'y\"z $a `b` $(c)"];
  for (const v of values) {
    const file = path.join(dir, 'profile.sh');
    fs.writeFileSync(file, core.renderProfileLine('FOO', v) + '\n');
    const out = execFileSync('bash', ['-c',
      'source "$1"; printf %s "$FOO"', 'bash', file], { encoding: 'utf8' });
    assert.equal(out, v, JSON.stringify(v));
    assert.equal(core.parseProfileLine(core.renderProfileLine('FOO', v)).value, v);
  }
  assert.equal(fs.existsSync(marker), false, 'command substitution stayed literal');
});

test('bash oracle: heredoc profile with fake markers still sources cleanly after add', () => {
  const dir = tmpHome();
  const base = "cat <<'EOF' >/dev/null\n" + core.BLOCK_START +
    "\nexport X='fake'\n" + core.BLOCK_END + "\nEOF\n";
  const add = core.applyProfileEdit(base, { action: 'add', name: 'FOO', value: 'real' });
  const file = path.join(dir, 'profile.sh');
  fs.writeFileSync(file, add.text);
  const out = execFileSync('bash', ['-c',
    'source "$1"; printf "%s|%s" "$FOO" "${X-unset}"', 'bash', file],
    { encoding: 'utf8' });
  assert.equal(out, 'real|unset');
});

test('bulk import parsing: forms, duplicates, blocked, caps, secrets', () => {
  const ok = core.parseImportText(
    '# comment\nexport A=1\nB="two words" # note\nC=\'three\'\nD=plain # inline\nE=\n',
    'profile');
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.vars.map(v => [v.name, v.value]),
    [['A', '1'], ['B', 'two words'], ['C', 'three'], ['D', 'plain'], ['E', '']]);
  assert.equal(core.parseImportText('A=1\nA=2\n', 'profile').ok, false);
  assert.match(core.parseImportText('A=1\nA=2\n', 'profile').error, /twice/);
  assert.equal(core.parseImportText('LD_PRELOAD=/x\n', 'profile').ok, false);
  assert.equal(core.parseImportText('not an assignment\n', 'profile').ok, false);
  assert.equal(core.parseImportText('A="unclosed\n', 'profile').ok, false);
  assert.equal(core.parseImportText('A="line1\nline2"\n', 'profile').ok, false,
    'decoded newline value is refused, not written');
  assert.equal(core.parseImportText('A=$HOME\n', 'environment.d').ok, false);
  assert.equal(core.parseImportText('A=$HOME\n', 'profile').ok, true);
  const many = Array.from({ length: 201 }, (_, i) => `V${i}=x`).join('\n');
  assert.equal(core.parseImportText(many, 'profile').ok, false);
  const secret = core.parseImportText(`API_TOKEN=${FAKE}\n`, 'profile');
  assert.equal(secret.vars[0].secret, true);
});

test('bulk import applies atomically with redacted preview', () => {
  const conf = 'A=old\nA=dup\nKEEP=stay\n';
  const parsed = core.parseImportText(`A=new\nAPI_TOKEN=${FAKE}\n`, 'environment.d');
  const applied = core.applyBulkEdit(conf, 'environment.d', parsed.vars);
  assert.equal(applied.ok, true);
  assert.equal(applied.added, 1);
  assert.equal(applied.updated, 1);
  assert.equal(applied.duplicatesRemoved, 1);
  assert.ok(applied.text.includes('KEEP=stay'));
  assert.ok(applied.text.includes(FAKE), 'written file carries the value');
  assert.ok(!applied.before.join(' ').includes(FAKE));
  assert.ok(!applied.after.join(' ').includes(FAKE), 'preview never leaks the secret');
  const prof = core.applyBulkEdit('# mine\n', 'profile',
    core.parseImportText('A=1\nB=2\n', 'profile').vars);
  assert.equal(prof.ok, true);
  assert.equal((prof.text.match(/EnvForge managed environment >>>/g) || []).length, 1,
    'exactly one managed block is created');
  assert.ok(prof.text.startsWith('# mine\n'));
});

test('engine import plan/confirm writes once with backup; cancel writes nothing', async () => {
  const home = tmpHome();
  const engine = createEngine({ homeDir: home, getEnv: () => ({}) });
  const plan = await engine.planImport({ target: 'profile',
    text: `A=1\nAPI_TOKEN=${FAKE}\n` });
  assert.equal(plan.ok, true);
  assert.ok(!plan.after.join(' ').includes(FAKE));
  const done = await engine.confirmPlan({ token: plan.token });
  assert.equal(done.ok, true);
  assert.equal(done.action, 'import');
  const profile = fs.readFileSync(path.join(home, '.profile'), 'utf8');
  assert.ok(profile.includes("export A='1'"));
  assert.ok(profile.includes(FAKE));
  assert.equal(fs.statSync(path.join(home, '.profile')).mode & 0o777, 0o600,
    'secret import tightens permissions');
  const plan2 = await engine.planImport({ target: 'profile', text: 'B=2\n' });
  assert.equal(plan2.ok, true);
  engine.cancelPlan({ token: plan2.token });
  assert.ok(!fs.readFileSync(path.join(home, '.profile'), 'utf8').includes("export B='2'"));
  const bad = await engine.planImport({ target: 'profile', text: 'LD_PRELOAD=/x\n' });
  assert.equal(bad.ok, false);
});

test('PATH cleanup and normalization duplicates', () => {
  const facts = [null, null, null, null, null, { exists: false }];
  const cleaned = core.cleanPath('/usr/bin:/usr//bin:/usr/./bin::relative/bin:/nope',
    facts, {});
  assert.equal(cleaned.value, '/usr/bin:relative/bin:/nope');
  assert.equal(cleaned.removed.length, 3);
  const strict = core.cleanPath('/usr/bin:relative/bin:/nope',
    [null, null, { exists: false }], { dropRelative: true, dropMissing: true });
  assert.equal(strict.value, '/usr/bin');
  assert.equal(core.normalizePathEntry('/usr/bin/../lib/'), '/usr/lib');
  assert.equal(core.normalizePathEntry('/'), '/');
  assert.equal(core.normalizePathEntry('../bin'), '../bin');
  const analysis = core.analyzePath('/usr//bin:/usr/bin', [null, null]);
  assert.equal(analysis.duplicates, 1);
});

test('PATH analysis redacts secret-looking entries and flags unreadable dirs', () => {
  const analysis = core.analyzePath(`/usr/bin:/tmp/ghp_${'a'.repeat(24)}`,
    [null, null]);
  assert.ok(!JSON.stringify(analysis).includes('ghp_'));
  assert.equal(analysis.rows[1].entryRedacted, true);
  const unreadable = core.analyzePath('/x', [{ exists: true, isDir: true,
    searchable: true, readable: false, writableByOthers: false,
    executableCount: null, truncated: false }]);
  assert.ok(unreadable.rows[0].issues.some(i => /Not readable/.test(i)));
});

test('cross-file audit: duplicates, winner, conflicts, blocked, counts', () => {
  const audit = core.auditEditorFiles([
    { target: 'environment.d', file: '10-a.conf', exists: true, entries: [
      { name: 'FOO', value: '1', secret: false },
      { name: 'FOO', value: '2', secret: false },
      { name: 'LD_PRELOAD', value: '/x', secret: false },
    ] },
    { target: 'environment.d', file: '90-b.conf', exists: true, entries: [
      { name: 'FOO', value: '3', secret: false },
      { name: 'API_TOKEN', value: core.REDACTED, secret: true },
      { name: 'EMPTY', value: '', secret: false },
      { name: 'REF', value: '$HOME', secret: false, expands: true },
    ] },
    { target: 'profile', file: '.profile', exists: true, entries: [
      { name: 'FOO', value: '4', secret: false },
    ] },
  ]);
  const text = audit.issues.join('\n');
  assert.match(text, /FOO is assigned 2 times/);
  assert.match(text, /90-b\.conf is read last and wins/);
  assert.match(text, /both in environment\.d and in the ~\/\.profile/);
  assert.match(text, /LD_PRELOAD .* loads code/);
  assert.equal(audit.secretCount, 1);
  assert.equal(audit.emptyCount, 1);
  assert.equal(audit.expandsCount, 1);
});

test('comparePath stays linear on large inputs', () => {
  const a = Array.from({ length: 10000 }, (_, i) => `/d${i}`).join(':');
  const b = Array.from({ length: 10000 }, (_, i) => `/d${9999 - i}`).join(':');
  const started = Date.now();
  const r = core.comparePath(a, b);
  assert.ok(Date.now() - started < 2000, 'no quadratic blow-up');
  assert.equal(r.countA, 10000);
  assert.equal(r.truncated, true);
});

test('snapshot: PATH unset vs empty vs secret-looking; refresh is fresh', async () => {
  const home = tmpHome();
  const missing = path.join(home, 'later-bin');
  let env = {};
  const engine = createEngine({ homeDir: home, getEnv: () => env });
  let snap = await engine.snapshot();
  assert.equal(snap.pathSet, false);
  assert.equal(snap.path.total, 0);
  env = { PATH: '' };
  snap = await engine.snapshot();
  assert.equal(snap.pathSet, true);
  assert.equal(snap.path.total, 0);
  env = { PATH: `/usr/bin:/tmp/ghp_${'b'.repeat(24)}` };
  snap = await engine.snapshot();
  assert.equal(snap.pathValueRedacted, true);
  assert.ok(!snap.pathValue.includes('ghp_'));
  env = { PATH: missing };
  snap = await engine.snapshot();
  assert.equal(snap.path.missing, 1);
  fs.mkdirSync(missing);
  snap = await engine.snapshot();
  assert.equal(snap.path.missing, 0, 'refresh re-checks directories, no stale cache');
});

test('static UI: A.R.J links twice, fixed footer, no By A.R.J, import wired', () => {
  const html = read('index.html');
  assert.equal((html.match(/class="arj-links"/g) || []).length, 2,
    'menu set plus bottom-bar set');
  assert.match(html, /class="arj-footer"/);
  assert.equal((html.match(/© A\.R\.J/g) || []).length, 2);
  assert.ok(!/© A\.R\.J \d{4}/.test(html), 'no year');
  for (const f of ['index.html', 'app.js', 'package.json', 'README.md']) {
    assert.ok(!/by A\.R\.J/i.test(read(f)), f);
  }
  for (const id of ['importText', 'importBtn', 'auditBody', 'cleanPathBtn']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  assert.match(read('main.js'), /arj-apps\.pages\.dev/);
  assert.match(read('main.js'), /ef:plan-import/);
  assert.match(read('preload.js'), /planImport/);
  assert.match(read('style.css'), /\.arj-footer\{position:fixed/);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, '1.0.3');
  assert.ok(pkg.build.files.includes('arj-home.webp'));
  assert.ok(pkg.build.files.includes('arj-donate.webp'));
  assert.ok(fs.existsSync(new URL('../arj-home.webp', import.meta.url)));
  assert.ok(fs.existsSync(new URL('../arj-donate.webp', import.meta.url)));
});
