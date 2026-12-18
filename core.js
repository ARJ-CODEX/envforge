'use strict';
/* EnvForge core by A.R.J. Pure validation, redaction, parsing, PATH
   analysis, and report building. No I/O, no shell, no network access.
   Secret values are never returned by any function here except the
   explicit single-variable reveal path in engine.js. */

const MAX_NAME = 128;
const MAX_VALUE = 4096;
const MAX_VARS = 4096;
const REDACTED = '•••••••• (redacted)';

/* ---------- Secret classification ---------- */
/* Segment-based: split the name on non-alphanumerics and camelCase humps,
   then match whole segments, plus a few fused substrings (APIKEY etc.).
   PWD alone is the working directory, not a secret, and is not matched. */
const SECRET_SEGMENTS = new Set([
  'TOKEN', 'SECRET', 'PASSWORD', 'PASSWD', 'PASSPHRASE', 'KEY', 'AUTH',
  'CREDENTIAL', 'CREDENTIALS', 'SESSION', 'COOKIE', 'PRIVATE', 'CERT',
  'CERTIFICATE', 'SIGNING', 'ENCRYPTION', 'BEARER', 'OTP', 'PIN',
  'DSN', 'WEBHOOK', 'SALT', 'SEED', 'MNEMONIC',
]);
const SECRET_SUBSTRINGS = [
  'APIKEY', 'ACCESSKEY', 'SECRETKEY', 'PRIVATEKEY', 'AUTHTOKEN',
  'ACCESSTOKEN', 'REFRESHTOKEN', 'CLIENTSECRET', 'PASSWORD',
  'PASSPHRASE', 'CREDENTIAL',
];
function nameSegments(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
}
function isSecretName(name) {
  const upper = String(name).toUpperCase();
  if (SECRET_SUBSTRINGS.some(s => upper.replace(/[^A-Z0-9]/g, '').includes(s))) return true;
  return nameSegments(name).some(seg => SECRET_SEGMENTS.has(seg));
}
/* A value can carry a secret even under an innocent name, e.g. a URL with
   embedded credentials: scheme://user:password@host. */
function valueHasEmbeddedSecret(value) {
  return /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/@\s:]+:[^/@\s]+@/.test(String(value));
}
function isSecret(name, value) {
  return isSecretName(name) || (value != null && valueHasEmbeddedSecret(value));
}
function redactValue(name, value) {
  if (value == null || value === '') return '';
  return isSecret(name, value) ? REDACTED : String(value);
}

/* ---------- Name / value validation (strict, fail-closed) ---------- */
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
function validateVarName(input) {
  if (typeof input !== 'string') return { ok: false, error: 'Enter a variable name.' };
  const name = input.trim();
  if (!name) return { ok: false, error: 'Enter a variable name.' };
  if (name.length > MAX_NAME) return { ok: false, error: `Name is too long (maximum ${MAX_NAME} characters).` };
  if (!NAME_RE.test(name)) {
    return { ok: false, error: 'Name must start with a letter or underscore and contain only letters, digits, and underscores.' };
  }
  return { ok: true, name };
}
/* Names that load code into every future process. Editing these through a
   GUI is refused outright; a user who truly needs them can edit the file
   in a text editor, where the risk is visible. */
const BLOCKED_NAMES = new Set([
  'LD_PRELOAD', 'LD_AUDIT', 'DYLD_INSERT_LIBRARIES', 'DYLD_LIBRARY_PATH',
  'NODE_OPTIONS', 'BASH_ENV', 'ZDOTDIR', 'IFS', 'ENV',
  'JAVA_TOOL_OPTIONS', '_JAVA_OPTIONS', 'GIT_SSH_COMMAND', 'GIT_EXTERNAL_DIFF',
  'PYTHONSTARTUP', 'RUBYOPT', 'PERL5OPT', 'GCONV_PATH', 'HOSTALIASES',
]);
const WARN_PATTERNS = [/^LD_/, /^DYLD_/, /PATH$/, /^PYTHON/, /^NODE_/, /^GIT_/, /^SSH_/];
function nameRisk(name) {
  if (BLOCKED_NAMES.has(name)) return 'blocked';
  if (WARN_PATTERNS.some(r => r.test(name))) return 'warn';
  return 'ok';
}
/* target: 'environment.d' | 'profile'.
   environment.d values undergo systemd variable substitution, so '$' and
   backticks are rejected there rather than escaped ambiguously.
   .profile values are single-quoted on write, so '$', backticks, quotes,
   and command-substitution syntax are inert literal text there; they are
   still never executed by EnvForge. Newlines and control characters are
   rejected for both: they would break the one-assignment-per-line format
   and are the classic injection vector. */
function validateVarValue(input, target) {
  if (typeof input !== 'string') return { ok: false, error: 'Enter a value (it may be empty only when removing).' };
  const value = input;
  if (value.length > MAX_VALUE) return { ok: false, error: `Value is too long (maximum ${MAX_VALUE} characters).` };
  if (/[\x00-\x1f\x7f]/.test(value)) {
    return { ok: false, error: 'Value must not contain newlines or control characters.' };
  }
  if (value !== value.trim()) {
    return { ok: false, error: 'Value must not start or end with spaces.' };
  }
  if (target === 'environment.d' && /[$`]/.test(value)) {
    return { ok: false, error: 'Values for environment.d must not contain $ or backticks (systemd would expand them). Use the .profile target for literal $ values.' };
  }
  return { ok: true, value };
}
function validateEditRequest(input) {
  if (!input || typeof input !== 'object') return { ok: false, error: 'Invalid edit request.' };
  const target = input.target;
  if (!['environment.d', 'profile'].includes(target)) return { ok: false, error: 'Choose a target file.' };
  const action = input.action;
  if (!['add', 'edit', 'remove'].includes(action)) return { ok: false, error: 'Choose add, edit, or remove.' };
  const nv = validateVarName(input.name);
  if (!nv.ok) return nv;
  if (nameRisk(nv.name) === 'blocked') {
    return { ok: false, error: `${nv.name} loads code into future processes and cannot be set from EnvForge. Edit the file in a text editor if you truly need it.` };
  }
  let value = null;
  if (action !== 'remove') {
    const vv = validateVarValue(input.value, target);
    if (!vv.ok) return vv;
    value = vv.value;
  }
  let file = null;
  if (target === 'environment.d') {
    file = input.file == null || input.file === '' ? '50-envforge.conf' : String(input.file);
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*\.conf$/.test(file) || file.includes('..') || file.length > 100) {
      return { ok: false, error: 'File name must be a simple name ending in .conf (letters, digits, dot, dash, underscore).' };
    }
  }
  return { ok: true, target, action, name: nv.name, value, file,
           secret: isSecret(nv.name, value), risk: nameRisk(nv.name) };
}

/* ---------- environment.d parsing / rendering ---------- */
/* systemd environment.d format: KEY=VALUE lines, # comments, optional
   single/double quotes. Parsing is display-only; edits preserve every
   untouched line verbatim. */
function parseEnvConfLine(line) {
  const t = line.trim();
  if (!t) return { kind: 'blank' };
  if (t.startsWith('#') || t.startsWith(';')) return { kind: 'comment' };
  const m = t.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
  if (!m) return { kind: 'other' };
  let v = m[2].trim();
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
    const q = v[0];
    v = v.slice(1, -1);
    if (q === '"') v = v.replace(/\\(["\\])/g, '$1');
  }
  return { kind: 'assign', name: m[1], value: v };
}
function parseEnvConf(text) {
  const lines = String(text).split('\n');
  const entries = [];
  lines.forEach((line, i) => {
    const p = parseEnvConfLine(line);
    if (p.kind === 'assign') entries.push({ name: p.name, value: p.value, line: i });
  });
  return { entries, lineCount: lines.length };
}
function renderEnvConfLine(name, value) {
  // Quote only when needed; $ and backticks were already rejected.
  if (value === '') return `${name}=`;
  if (/[\s#"']/.test(value)) return `${name}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  return `${name}=${value}`;
}
/* Returns {ok, text, before:[lines], after:[lines]} or {ok:false,error}.
   before/after are the exact affected lines, secret-redacted for preview. */
function applyEnvConfEdit(text, req) {
  const hadTrailingNl = text === '' || text.endsWith('\n');
  const lines = text === '' ? [] : text.replace(/\n$/, '').split('\n');
  const idx = [];
  lines.forEach((line, i) => {
    const p = parseEnvConfLine(line);
    if (p.kind === 'assign' && p.name === req.name) idx.push(i);
  });
  const show = line => {
    const p = parseEnvConfLine(line);
    return p.kind === 'assign' && isSecret(p.name, p.value)
      ? `${p.name}=${REDACTED}` : line;
  };
  if (req.action === 'add' && idx.length) {
    return { ok: false, error: `${req.name} already exists in this file. Use Edit instead.` };
  }
  if (req.action !== 'add' && !idx.length) {
    return { ok: false, error: `${req.name} was not found in this file.` };
  }
  const before = idx.map(i => show(lines[i]));
  let after = [];
  if (req.action === 'remove') {
    for (let i = idx.length - 1; i >= 0; i--) lines.splice(idx[i], 1);
  } else if (req.action === 'edit') {
    const rendered = renderEnvConfLine(req.name, req.value);
    lines[idx[0]] = rendered;
    // Drop duplicate assignments so the edited value is the effective one.
    for (let i = idx.length - 1; i >= 1; i--) lines.splice(idx[i], 1);
    after = [show(rendered)];
  } else {
    const rendered = renderEnvConfLine(req.name, req.value);
    lines.push(rendered);
    after = [show(rendered)];
  }
  let out = lines.join('\n');
  if (out && (hadTrailingNl || true)) out += '\n';
  return { ok: true, text: out, before, after, duplicatesRemoved: Math.max(0, idx.length - 1) };
}

/* ---------- .profile managed block ---------- */
const BLOCK_START = '# >>> EnvForge managed environment >>>';
const BLOCK_END = '# <<< EnvForge managed environment <<<';
function renderProfileLine(name, value) {
  return `export ${name}='${String(value).replace(/'/g, `'\\''`)}'`;
}
function parseProfileLine(line) {
  const m = line.trim().match(/^export ([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
  if (!m) return null;
  let v = m[2].trim();
  if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) {
    v = v.slice(1, -1).replace(/'\\''/g, "'");
  } else if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
    v = v.slice(1, -1);
  }
  return { name: m[1], value: v };
}
/* Fail-closed: malformed or duplicated markers, or any unparsable line
   inside the block, refuse the edit instead of guessing. */
function locateProfileBlock(text) {
  const lines = text === '' ? [] : text.replace(/\n$/, '').split('\n');
  const starts = [], ends = [];
  lines.forEach((l, i) => {
    if (l.trim() === BLOCK_START) starts.push(i);
    if (l.trim() === BLOCK_END) ends.push(i);
  });
  if (!starts.length && !ends.length) return { ok: true, lines, block: null };
  if (starts.length !== 1 || ends.length !== 1 || ends[0] < starts[0]) {
    return { ok: false, error: 'The EnvForge block markers in ~/.profile are malformed or duplicated. Fix them in a text editor; EnvForge will not guess.' };
  }
  const entries = [];
  for (let i = starts[0] + 1; i < ends[0]; i++) {
    if (!lines[i].trim()) continue;
    const p = parseProfileLine(lines[i]);
    if (!p) return { ok: false, error: `Line ${i + 1} inside the EnvForge block is not a simple export. Fix it in a text editor; EnvForge will not guess.` };
    entries.push({ ...p, line: i });
  }
  return { ok: true, lines, block: { start: starts[0], end: ends[0], entries } };
}
function applyProfileEdit(text, req) {
  const loc = locateProfileBlock(text);
  if (!loc.ok) return loc;
  const lines = loc.lines.slice();
  const show = line => {
    const p = parseProfileLine(line);
    return p && isSecret(p.name, p.value) ? `export ${p.name}='${REDACTED}'` : line;
  };
  if (!loc.block) {
    if (req.action !== 'add') return { ok: false, error: `${req.name} was not found in the EnvForge block of ~/.profile.` };
    const rendered = renderProfileLine(req.name, req.value);
    if (lines.length && lines[lines.length - 1].trim()) lines.push('');
    lines.push(BLOCK_START, rendered, BLOCK_END);
    return { ok: true, text: lines.join('\n') + '\n', before: [], after: [BLOCK_START, show(rendered), BLOCK_END], duplicatesRemoved: 0 };
  }
  const mine = loc.block.entries.filter(e => e.name === req.name);
  if (req.action === 'add' && mine.length) {
    return { ok: false, error: `${req.name} already exists in the EnvForge block. Use Edit instead.` };
  }
  if (req.action !== 'add' && !mine.length) {
    return { ok: false, error: `${req.name} was not found in the EnvForge block of ~/.profile.` };
  }
  const before = mine.map(e => show(lines[e.line]));
  let after = [];
  if (req.action === 'remove') {
    for (let i = mine.length - 1; i >= 0; i--) lines.splice(mine[i].line, 1);
  } else if (req.action === 'edit') {
    const rendered = renderProfileLine(req.name, req.value);
    lines[mine[0].line] = rendered;
    for (let i = mine.length - 1; i >= 1; i--) lines.splice(mine[i].line, 1);
    after = [show(rendered)];
  } else {
    const rendered = renderProfileLine(req.name, req.value);
    lines.splice(loc.block.end, 0, rendered);
    after = [show(rendered)];
  }
  return { ok: true, text: lines.join('\n') + '\n', before, after,
           duplicatesRemoved: Math.max(0, mine.length - 1) };
}

/* ---------- PATH analysis (pure; fs facts supplied by engine) ---------- */
function splitPath(value) {
  if (value == null || value === '') return [];
  return String(value).split(':');
}
function normalizePathEntry(entry) {
  let e = String(entry);
  if (e.length > 1) e = e.replace(/\/+$/, '');
  return e;
}
/* facts: array parallel to entries: {exists,isDir,searchable,writableByOthers,executableCount,truncated} or null */
function analyzePath(value, facts) {
  const entries = splitPath(value);
  const seen = new Map();
  const rows = entries.map((entry, i) => {
    const norm = normalizePathEntry(entry);
    const dupOf = entry === '' ? null : (seen.has(norm) ? seen.get(norm) : null);
    if (entry !== '' && !seen.has(norm)) seen.set(norm, i);
    const f = (facts && facts[i]) || null;
    const issues = [];
    if (entry === '') issues.push('Empty entry means the current directory (unsafe)');
    else if (!entry.startsWith('/')) issues.push('Relative entry (depends on current directory)');
    if (dupOf != null) issues.push(`Duplicate of entry ${dupOf + 1}`);
    if (f) {
      if (!f.exists) issues.push('Directory does not exist');
      else if (!f.isDir) issues.push('Exists but is not a directory');
      else {
        if (!f.searchable) issues.push('Not searchable (no execute permission)');
        if (f.writableByOthers) issues.push('Writable by everyone (unsafe)');
      }
    }
    return { index: i, entry, normalized: norm, duplicateOf: dupOf,
             empty: entry === '', relative: entry !== '' && !entry.startsWith('/'),
             facts: f, issues };
  });
  return {
    rows,
    total: rows.length,
    duplicates: rows.filter(r => r.duplicateOf != null).length,
    missing: rows.filter(r => r.facts && !r.facts.exists).length,
    empty: rows.filter(r => r.empty).length,
    relative: rows.filter(r => r.relative).length,
    issueCount: rows.reduce((n, r) => n + r.issues.length, 0),
  };
}
function comparePath(aValue, bValue) {
  const a = splitPath(aValue).map(normalizePathEntry);
  const b = splitPath(bValue).map(normalizePathEntry);
  const aSet = new Set(a.filter(Boolean)), bSet = new Set(b.filter(Boolean));
  const onlyA = [...aSet].filter(x => !bSet.has(x));
  const onlyB = [...bSet].filter(x => !aSet.has(x));
  const common = [...aSet].filter(x => bSet.has(x));
  const orderChanged = common.filter(x => a.indexOf(x) !== b.indexOf(x));
  const dup = arr => arr.filter((x, i) => x && arr.indexOf(x) !== i);
  return { onlyA, onlyB, common, orderChanged,
           duplicatesA: [...new Set(dup(a))], duplicatesB: [...new Set(dup(b))],
           countA: a.length, countB: b.length };
}

/* ---------- Snapshot shaping + redacted report ---------- */
function shapeVariables(env) {
  const names = Object.keys(env || {}).sort((x, y) => x.localeCompare(y, 'en-US'));
  const capped = names.slice(0, MAX_VARS);
  return capped.map(name => {
    const raw = String(env[name] == null ? '' : env[name]);
    const secret = isSecret(name, raw);
    return {
      name, secret,
      value: secret ? REDACTED : raw.slice(0, 2000),
      truncated: !secret && raw.length > 2000,
      length: raw.length,
      empty: raw === '',
    };
  });
}
function buildReport(input) {
  const vars = shapeVariables(input.env || {});
  return {
    app: 'EnvForge', version: '1.0.2', generatedAt: input.generatedAt,
    note: 'Secret values are always redacted in EnvForge reports.',
    variableCount: vars.length,
    secretCount: vars.filter(v => v.secret).length,
    variables: vars.map(v => ({ name: v.name, value: v.value, secret: v.secret })),
    path: input.pathAnalysis ? {
      total: input.pathAnalysis.total, duplicates: input.pathAnalysis.duplicates,
      missing: input.pathAnalysis.missing, empty: input.pathAnalysis.empty,
      relative: input.pathAnalysis.relative,
      entries: input.pathAnalysis.rows.map(r => ({
        entry: r.entry, issues: r.issues,
        exists: r.facts ? r.facts.exists : null,
        executableCount: r.facts ? r.facts.executableCount : null,
      })),
    } : null,
    editorFiles: (input.editorFiles || []).map(f => ({
      target: f.target, file: f.file, exists: f.exists,
      variables: (f.entries || []).map(e => ({
        name: e.name, value: redactValue(e.name, e.value), secret: isSecret(e.name, e.value),
      })),
    })),
  };
}
function buildReportText(report) {
  const lines = [
    `EnvForge ${report.version} environment report`,
    `Generated: ${report.generatedAt}`,
    report.note, '',
    `Variables: ${report.variableCount} (${report.secretCount} secret, redacted)`, '',
  ];
  for (const v of report.variables) lines.push(`${v.name}=${v.value}`);
  if (report.path) {
    lines.push('', `PATH: ${report.path.total} entries, ${report.path.duplicates} duplicates, ` +
      `${report.path.missing} missing, ${report.path.empty} empty, ${report.path.relative} relative`);
    report.path.entries.forEach((e, i) => {
      lines.push(`  ${i + 1}. ${e.entry || '(empty)'}${e.issues.length ? ' — ' + e.issues.join('; ') : ''}`);
    });
  }
  for (const f of report.editorFiles) {
    lines.push('', `${f.target} ${f.file}${f.exists ? '' : ' (does not exist yet)'}`);
    for (const v of f.variables) lines.push(`  ${v.name}=${v.value}`);
  }
  return lines.join('\n') + '\n';
}

/* ---------- Settings ---------- */
function validateSettings(input) {
  const s = input && typeof input === 'object' ? input : {};
  return {
    reducedMotion: s.reducedMotion === true,
    revealAutoHide: s.revealAutoHide !== false,
    showEmpty: s.showEmpty !== false,
  };
}

/* Resolve ".." lexically before deciding: a path that merely passes
   through a normal folder on its way into /proc, /sys, or /dev is still
   a system path. Callers additionally realpath the parent folder so a
   symlinked folder cannot smuggle the write into a system tree. */
function isForbiddenSystemPath(p) {
  if (typeof p !== 'string' || !p.startsWith('/')) return true;
  const parts = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop(); else parts.push(seg);
  }
  return ['proc', 'sys', 'dev'].includes(parts[0]);
}

module.exports = { isForbiddenSystemPath,
  MAX_NAME, MAX_VALUE, MAX_VARS, REDACTED, BLOCK_START, BLOCK_END,
  isSecretName, valueHasEmbeddedSecret, isSecret, redactValue,
  validateVarName, validateVarValue, validateEditRequest, nameRisk,
  parseEnvConfLine, parseEnvConf, renderEnvConfLine, applyEnvConfEdit,
  renderProfileLine, parseProfileLine, locateProfileBlock, applyProfileEdit,
  splitPath, normalizePathEntry, analyzePath, comparePath,
  shapeVariables, buildReport, buildReportText, validateSettings,
};
