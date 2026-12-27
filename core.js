'use strict';
/* EnvForge core — A.R.J. Pure validation, redaction, parsing, PATH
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
  'DSN', 'WEBHOOK', 'SALT', 'SEED', 'MNEMONIC', 'PASS', 'PWD',
  'AUTHORIZATION', 'JWT', 'HMAC', 'SIGNATURE', 'PAT',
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
  if (name === 'PWD' || name === 'OLDPWD') return false; // working directories
  const upper = String(name).toUpperCase();
  if (SECRET_SUBSTRINGS.some(s => upper.replace(/[^A-Z0-9]/g, '').includes(s))) return true;
  return nameSegments(name).some(seg => SECRET_SEGMENTS.has(seg));
}
/* A value can carry a secret even under an innocent name, e.g. a URL with
   embedded credentials: scheme://user:password@host. */
function valueHasEmbeddedSecret(value) {
  const v = String(value);
  return /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/@\s]*:[^/@\s]+@/.test(v)
    || /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/i.test(v)
    || /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(v)
    || /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/.test(v)
    || /\bgithub_pat_[A-Za-z0-9_]{20,}\b/.test(v)
    || /\b(AKIA|ASIA)[A-Z0-9]{16}\b/.test(v)
    || /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/.test(v)
    || /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/.test(v)
    || /\bAIza[A-Za-z0-9_-]{30,}\b/.test(v)
    || /\bglpat-[A-Za-z0-9_-]{15,}\b/.test(v)
    || /\bnpm_[A-Za-z0-9]{30,}\b/.test(v)
    || /\bhf_[A-Za-z0-9]{30,}\b/.test(v)
    || /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/.test(v)
    || /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/.test(v)
    || /\bpypi-[A-Za-z0-9_-]{30,}\b/.test(v)
    || /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v.trim())
    || /[?&#](token|access_token|api_key|apikey|password|secret|client_secret)=[^&\s#]+/i.test(v)
    || /(?:^|[;\s])(?:password|passwd|pwd|secret|token)\s*=\s*[^;\s]+/i.test(v)
    || /\$\{?[A-Za-z_][A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|PRIVATE|CREDENTIAL)[A-Za-z0-9_]*\}?/i.test(v);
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
  'LD_LIBRARY_PATH', 'GLIBC_TUNABLES', 'OPENSSL_CONF', 'OPENSSL_ENGINES',
  'GIO_EXTRA_MODULES', 'GTK_PATH', 'QT_PLUGIN_PATH', 'LESSOPEN', 'LESSCLOSE',
  'SSH_ASKPASS', 'SUDO_ASKPASS', 'GIT_ASKPASS',
]);
const WARN_NAMES = new Set(['HOME', 'SHELL', 'USER', 'LOGNAME', 'EDITOR',
  'VISUAL', 'BROWSER', 'PAGER', 'PATH']);
const WARN_PATTERNS = [/^LD_/, /^DYLD_/, /PATH$/, /^PYTHON/, /^NODE_/, /^GIT_/, /^SSH_/, /^XDG_/];
function nameRisk(name) {
  if (BLOCKED_NAMES.has(name)) return 'blocked';
  if (WARN_NAMES.has(name) || WARN_PATTERNS.some(r => r.test(name))) return 'warn';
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
  if (/[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/.test(value)) {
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
/* systemd environment.d format: KEY=VALUE lines (whitespace around '='
   is stripped), # and ; comments, single/double quotes (a quoted value
   may span lines), backslash escapes the next character outside single
   quotes, backslash-newline is a line continuation, and $VAR/${VAR}
   references expand at login ($$ is a literal dollar). Parsing is
   display-only; edits preserve every untouched physical line verbatim
   and replace/remove the whole logical record, so a fake assignment
   inside a quoted or continued value is never listed or edited. */
function splitPhysical(text) {
  const hadTrailingNl = text === '' || text.endsWith('\n');
  const lines = text === '' ? [] : text.replace(/\n$/, '').split('\n');
  const crlf = lines.some(l => l.endsWith('\r'));
  return { lines, hadTrailingNl, crlf };
}
function joinPhysical(lines, hadTrailingNl) {
  if (!lines.length) return '';
  return lines.join('\n') + (hadTrailingNl ? '\n' : '');
}
function decodeEnvRhs(rhsRaw) {
  const rhs = rhsRaw.trim();
  const LITERAL_DOLLAR = '\u0000';
  let body = rhs, quote = null;
  if (rhs.length >= 2 && (rhs[0] === '"' || rhs[0] === "'")) {
    // Only treat as quoted when the opening quote closes at the very end.
    let i = 1, closed = -1;
    while (i < rhs.length) {
      const c = rhs[i];
      if (rhs[0] === '"' && c === '\\') { i += 2; continue; }
      if (c === rhs[0]) { closed = i; break; }
      i++;
    }
    if (closed === rhs.length - 1) { quote = rhs[0]; body = rhs.slice(1, -1); }
  }
  let out = '', expands = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '\\' && quote !== "'") {
      const n = body[i + 1];
      if (n === undefined) { out += '\\'; break; }
      if (quote === '"' && !'"$\\`\n'.includes(n)) { out += '\\' + n; i++; continue; }
      if (n === '\n') { i++; continue; } // continuation inside quotes
      out += n === '$' ? LITERAL_DOLLAR : n;
      i++; continue;
    }
    if (c === '$') {
      const n = body[i + 1];
      if (n === '$') { out += LITERAL_DOLLAR; i++; continue; }
      if (n === '{' || /[A-Za-z_]/.test(n || '')) expands = true;
      out += c; continue;
    }
    out += c;
  }
  return { value: out.split(LITERAL_DOLLAR).join('$'), expands, quote };
}
function parseEnvConfLine(line) {
  const t = String(line).replace(/\r$/, '').trim();
  if (!t) return { kind: 'blank' };
  if (t.startsWith('#') || t.startsWith(';')) return { kind: 'comment' };
  const m = t.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/);
  if (!m) return { kind: 'other' };
  const d = decodeEnvRhs(m[2]);
  return { kind: 'assign', name: m[1], value: d.value, expands: d.expands };
}
/* Logical records: an assignment continues over physical lines while a
   quote is open or the line ends in an unescaped backslash outside
   single quotes. Returns entries with line/endLine physical spans. */
function envConfRecords(text) {
  const { lines } = splitPhysical(String(text));
  const records = [];
  let unterminated = false, trailingContinuation = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].replace(/\r$/, '');
    const t = raw.trim();
    if (!t || t.startsWith('#') || t.startsWith(';')) {
      records.push({ kind: t ? 'comment' : 'blank', line: i, endLine: i });
      continue;
    }
    const m = raw.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/);
    if (!m) { records.push({ kind: 'other', line: i, endLine: i }); continue; }
    let quote = null, end = i, rhsParts = [m[2]];
    for (;;) {
      const seg = end === i ? m[2] : lines[end].replace(/\r$/, '');
      let continuation = false;
      for (let j = 0; j < seg.length; j++) {
        const c = seg[j];
        if (quote === "'") { if (c === "'") quote = null; continue; }
        if (c === '\\') {
          if (j === seg.length - 1) continuation = true;
          j++; continue;
        }
        if (quote === '"') { if (c === '"') quote = null; continue; }
        if (c === '"' || c === "'") quote = c;
      }
      if (quote === null && !continuation) break;
      if (end + 1 >= lines.length) {
        if (quote !== null) unterminated = true;
        if (continuation) trailingContinuation = true;
        break;
      }
      end++;
      rhsParts.push(lines[end].replace(/\r$/, ''));
    }
    const d = decodeEnvRhs(rhsParts.join('\n'));
    records.push({ kind: 'assign', name: m[1], value: d.value,
      expands: d.expands, line: i, endLine: end });
    i = end;
  }
  return { records, lines, unterminated, trailingContinuation };
}
function parseEnvConf(text) {
  const r = envConfRecords(text);
  return { entries: r.records.filter(x => x.kind === 'assign')
             .map(x => ({ name: x.name, value: x.value, expands: x.expands,
                          line: x.line, endLine: x.endLine })),
           lineCount: r.lines.length,
           unterminated: r.unterminated,
           trailingContinuation: r.trailingContinuation };
}
function renderEnvConfLine(name, value) {
  // Quote only when needed; $ and backticks were already rejected.
  if (value === '') return `${name}=`;
  if (/[\s#"'\\;]/.test(value)) return `${name}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  return `${name}=${value}`;
}
function showEnvRecord(lines, rec) {
  if (rec.value !== '' && isSecret(rec.name, rec.value)) {
    return [`${rec.name}=${REDACTED}`];
  }
  return lines.slice(rec.line, rec.endLine + 1).map(l => l.replace(/\r$/, ''));
}
function showRenderedEnv(name, value, rendered) {
  return value !== '' && isSecret(name, value) ? [`${name}=${REDACTED}`] : [rendered];
}
/* Returns {ok, text, before:[lines], after:[lines]} or {ok:false,error}.
   before/after are the exact affected lines, secret-redacted for preview
   (an empty secret value is shown empty: it is not a secret). */
function applyEnvConfEdit(text, req) {
  const { lines, hadTrailingNl, crlf } = splitPhysical(text);
  const parsed = envConfRecords(text);
  const mine = parsed.records.filter(r => r.kind === 'assign' && r.name === req.name);
  if (req.action === 'add' && mine.length) {
    return { ok: false, error: `${req.name} already exists in this file. Use Edit instead.` };
  }
  if (req.action !== 'add' && !mine.length) {
    return { ok: false, error: `${req.name} was not found in this file.` };
  }
  if (req.action === 'add' && (parsed.unterminated || parsed.trailingContinuation)) {
    return { ok: false, error: 'This file ends inside a quoted value or line continuation, so a new line would become part of that value. Fix the ending in a text editor; EnvForge will not guess.' };
  }
  const before = mine.flatMap(r => showEnvRecord(lines, r));
  const out = lines.slice();
  let after = [];
  const rendered = req.action === 'remove' ? null
    : renderEnvConfLine(req.name, req.value) + (crlf ? '\r' : '');
  if (req.action === 'remove') {
    for (let i = mine.length - 1; i >= 0; i--) {
      out.splice(mine[i].line, mine[i].endLine - mine[i].line + 1);
    }
  } else if (req.action === 'edit') {
    out.splice(mine[0].line, mine[0].endLine - mine[0].line + 1, rendered);
    for (let i = mine.length - 1; i >= 1; i--) {
      out.splice(mine[i].line, mine[i].endLine - mine[i].line + 1);
    }
    after = showRenderedEnv(req.name, req.value, rendered.replace(/\r$/, ''));
  } else {
    out.push(rendered);
    after = showRenderedEnv(req.name, req.value, rendered.replace(/\r$/, ''));
  }
  return { ok: true, text: joinPhysical(out, text === '' ? true : hadTrailingNl),
           before, after, duplicatesRemoved: Math.max(0, mine.length - 1),
           crlf };
}

/* ---------- .profile managed block ---------- */
const BLOCK_START = '# >>> EnvForge managed environment >>>';
const BLOCK_END = '# <<< EnvForge managed environment <<<';
function renderProfileLine(name, value) {
  return `export ${name}='${String(value).replace(/'/g, `'\\''`)}'`;
}
/* One shell word, parsed the way bash reads it: single-quoted literal,
   double-quoted (escapes only before $ ` " \ newline; $VAR and $(...)
   stay as a template and set expands), backslash-escaped, and plain
   segments may concatenate. Arrays, command substitution in plain
   position, operators, and extra words are refused (null) instead of
   being misread. A trailing comment is allowed. */
function parseProfileLine(line) {
  const m = String(line).replace(/\r$/, '').trim()
    .match(/^export\s+([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
  if (!m) return null;
  const s = m[2];
  let i = 0, value = '', expands = false;
  const LITERAL_DOLLAR = '\u0000';
  while (i < s.length) {
    const c = s[i];
    if (c === ' ' || c === '\t') break;
    if (c === "'") {
      const close = s.indexOf("'", i + 1);
      if (close < 0) return null;
      value += s.slice(i + 1, close); i = close + 1; continue;
    }
    if (c === '"') {
      i++;
      let closed = false;
      while (i < s.length) {
        const d = s[i];
        if (d === '"') { closed = true; i++; break; }
        if (d === '\\' && '$`"\\\n'.includes(s[i + 1] || '')) {
          value += s[i + 1] === '$' ? LITERAL_DOLLAR : s[i + 1];
          i += 2; continue;
        }
        if (d === '$' || d === '`') expands = true;
        value += d; i++;
      }
      if (!closed) return null;
      continue;
    }
    if (c === '\\') {
      if (i + 1 >= s.length) return null;
      value += s[i + 1] === '$' ? LITERAL_DOLLAR : s[i + 1];
      i += 2; continue;
    }
    if (';&|<>(){}#'.includes(c)) return null;
    if (c === '$' && s[i + 1] === '(') return null; // command substitution
    if (c === '`') return null;
    if (c === '$' && /[A-Za-z_{]/.test(s[i + 1] || '')) expands = true;
    if ((c === '~' && value === '') || c === '*' || c === '?') expands = true;
    value += c; i++;
  }
  const rest = s.slice(i).trim();
  if (rest && !rest.startsWith('#')) return null;
  return { name: m[1], value: value.split(LITERAL_DOLLAR).join('$'), expands };
}
/* Which physical lines are real shell code (not heredoc body, not inside
   a multi-line quote/backtick, not a backslash continuation)? Markers
   are only honoured on real code lines, so a marker quoted inside a
   heredoc or string in ~/.profile is never mistaken for the block. */
function profileCodeLines(lines) {
  const code = new Array(lines.length).fill(false);
  let quote = null; // ' " or `
  let continuation = false;
  const heredocs = []; // {delim, stripTabs}
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    if (heredocs.length) {
      const h = heredocs[0];
      const cmp = h.stripTabs ? line.replace(/^\t+/, '') : line;
      if (cmp === h.delim) heredocs.shift();
      continue;
    }
    code[i] = quote === null && !continuation;
    continuation = false;
    const pending = [];
    let j = 0;
    while (j < line.length) {
      const c = line[j];
      if (quote === "'") { if (c === "'") quote = null; j++; continue; }
      if (quote === '`') {
        if (c === '\\') { j += 2; continue; }
        if (c === '`') quote = null;
        j++; continue;
      }
      if (c === '\\') {
        if (j === line.length - 1) continuation = true;
        j += 2; continue;
      }
      if (quote === '"') { if (c === '"') quote = null; j++; continue; }
      if (c === "'" || c === '"' || c === '`') { quote = c; j++; continue; }
      if (c === '#' && (j === 0 || /[\s;&|()]/.test(line[j - 1]))) break;
      if (c === '<' && line[j + 1] === '<' && line[j + 2] !== '<') {
        let k = j + 2, stripTabs = false;
        if (line[k] === '-') { stripTabs = true; k++; }
        while (line[k] === ' ' || line[k] === '\t') k++;
        let delim = '';
        if (line[k] === "'" || line[k] === '"') {
          const q = line[k++];
          while (k < line.length && line[k] !== q) delim += line[k++];
          k++;
        } else {
          while (k < line.length && /[A-Za-z0-9_.-]/.test(line[k])) delim += line[k++];
        }
        if (delim) pending.push({ delim, stripTabs });
        j = Math.max(k, j + 2); continue;
      }
      j++;
    }
    heredocs.push(...pending);
  }
  return { code, unterminated: quote !== null || heredocs.length > 0 || continuation };
}
/* Fail-closed: malformed or duplicated markers, or any unparsable line
   inside the block, refuse the edit instead of guessing. Blank and
   comment lines inside the block are preserved. */
function locateProfileBlock(text) {
  const { lines, hadTrailingNl, crlf } = splitPhysical(String(text));
  const scan = profileCodeLines(lines);
  const starts = [], ends = [];
  lines.forEach((l, i) => {
    if (!scan.code[i]) return;
    if (l.trim() === BLOCK_START) starts.push(i);
    if (l.trim() === BLOCK_END) ends.push(i);
  });
  if (!starts.length && !ends.length) {
    return { ok: true, lines, hadTrailingNl, crlf, block: null,
             unterminated: scan.unterminated };
  }
  if (starts.length !== 1 || ends.length !== 1 || ends[0] < starts[0]) {
    return { ok: false, error: 'The EnvForge block markers in ~/.profile are malformed or duplicated. Fix them in a text editor; EnvForge will not guess.' };
  }
  const entries = [];
  for (let i = starts[0] + 1; i < ends[0]; i++) {
    const t = lines[i].trim();
    if (!t || t.startsWith('#')) continue;
    const p = parseProfileLine(lines[i]);
    if (!p) return { ok: false, error: `Line ${i + 1} inside the EnvForge block is not a simple export. Fix it in a text editor; EnvForge will not guess.` };
    entries.push({ ...p, line: i, endLine: i });
  }
  return { ok: true, lines, hadTrailingNl, crlf,
           block: { start: starts[0], end: ends[0], entries },
           unterminated: scan.unterminated };
}
function showProfileLine(line) {
  const p = parseProfileLine(line);
  return p && p.value !== '' && isSecret(p.name, p.value)
    ? `export ${p.name}='${REDACTED}'` : line.replace(/\r$/, '');
}
function applyProfileEdit(text, req) {
  const loc = locateProfileBlock(text);
  if (!loc.ok) return loc;
  const lines = loc.lines.slice();
  const eol = loc.crlf ? '\r' : '';
  if (!loc.block) {
    if (req.action !== 'add') return { ok: false, error: `${req.name} was not found in the EnvForge block of ~/.profile.` };
    if (loc.unterminated) {
      return { ok: false, error: '~/.profile ends inside a quoted string, heredoc, or line continuation, so a new block would become part of it. Fix the ending in a text editor; EnvForge will not guess.' };
    }
    const rendered = renderProfileLine(req.name, req.value);
    if (lines.length && lines[lines.length - 1].trim()) lines.push('');
    lines.push(BLOCK_START + eol, rendered + eol, BLOCK_END + eol);
    return { ok: true, text: joinPhysical(lines, true), before: [],
             after: [BLOCK_START, showProfileLine(rendered), BLOCK_END],
             duplicatesRemoved: 0, crlf: loc.crlf };
  }
  const mine = loc.block.entries.filter(e => e.name === req.name);
  if (req.action === 'add' && mine.length) {
    return { ok: false, error: `${req.name} already exists in the EnvForge block. Use Edit instead.` };
  }
  if (req.action !== 'add' && !mine.length) {
    return { ok: false, error: `${req.name} was not found in the EnvForge block of ~/.profile.` };
  }
  const before = mine.map(e => showProfileLine(lines[e.line]));
  let after = [];
  if (req.action === 'remove') {
    for (let i = mine.length - 1; i >= 0; i--) lines.splice(mine[i].line, 1);
  } else if (req.action === 'edit') {
    const rendered = renderProfileLine(req.name, req.value);
    lines[mine[0].line] = rendered + eol;
    for (let i = mine.length - 1; i >= 1; i--) lines.splice(mine[i].line, 1);
    after = [showProfileLine(rendered)];
  } else {
    const rendered = renderProfileLine(req.name, req.value);
    lines.splice(loc.block.end, 0, rendered + eol);
    after = [showProfileLine(rendered)];
  }
  return { ok: true, text: joinPhysical(lines, loc.hadTrailingNl), before, after,
           duplicatesRemoved: Math.max(0, mine.length - 1), crlf: loc.crlf };
}

/* ---------- Bulk import (.env-style paste) ---------- */
/* Paste format: KEY=VALUE lines, optional export prefix, # comments,
   single/double/unquoted values, inline comment after an unquoted
   value, quoted values may span lines. Anything else is refused with
   its line number; duplicates inside the paste are refused so the
   preview always matches what will be written. */
const MAX_IMPORT_VARS = 200;
const MAX_IMPORT_CHARS = 65536;
function parseImportText(text, target) {
  if (typeof text !== 'string' || !text.trim()) {
    return { ok: false, error: 'Paste at least one KEY=VALUE line to import.' };
  }
  if (text.length > MAX_IMPORT_CHARS) {
    return { ok: false, error: `Import text is too large (maximum ${MAX_IMPORT_CHARS} characters).` };
  }
  const rawLines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const vars = [], seen = new Map();
  for (let i = 0; i < rawLines.length; i++) {
    const startLine = i + 1;
    let line = rawLines[i].trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trimStart();
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/);
    if (!m) return { ok: false, error: `Line ${startLine} is not a KEY=VALUE assignment. Nothing was imported.` };
    let rhs = m[2].trim();
    let value;
    if (rhs.startsWith('"') || rhs.startsWith("'")) {
      const q = rhs[0];
      // Join physical lines until the quote closes.
      while (true) {
        let closed = -1;
        for (let j = 1; j < rhs.length; j++) {
          if (q === '"' && rhs[j] === '\\') { j++; continue; }
          if (rhs[j] === q) { closed = j; break; }
        }
        if (closed >= 0) {
          const rest = rhs.slice(closed + 1).trim();
          if (rest && !rest.startsWith('#')) {
            return { ok: false, error: `Line ${startLine} has text after the closing quote. Nothing was imported.` };
          }
          rhs = rhs.slice(1, closed);
          break;
        }
        if (i + 1 >= rawLines.length) {
          return { ok: false, error: `Line ${startLine} starts a quoted value that never closes. Nothing was imported.` };
        }
        rhs += '\n' + rawLines[++i];
      }
      value = q === '"'
        ? rhs.replace(/\\(n|r|t|\\|"|')/g, (whole, c) =>
            ({ n: '\n', r: '\r', t: '\t', '\\': '\\', '"': '"', "'": "'" }[c]))
        : rhs;
    } else {
      const hash = rhs.search(/\s#/);
      if (hash >= 0) rhs = rhs.slice(0, hash);
      value = rhs.trim();
    }
    const nv = validateVarName(m[1]);
    if (!nv.ok) return { ok: false, error: `Line ${startLine}: ${nv.error} Nothing was imported.` };
    if (seen.has(nv.name)) {
      return { ok: false, error: `${nv.name} appears twice in the paste (lines ${seen.get(nv.name)} and ${startLine}). Remove one; nothing was imported.` };
    }
    seen.set(nv.name, startLine);
    if (nameRisk(nv.name) === 'blocked') {
      return { ok: false, error: `Line ${startLine}: ${nv.name} loads code into future processes and cannot be set from EnvForge. Nothing was imported.` };
    }
    const vv = validateVarValue(value, target);
    if (!vv.ok) return { ok: false, error: `Line ${startLine} (${nv.name}): ${vv.error} Nothing was imported.` };
    vars.push({ name: nv.name, value: vv.value, line: startLine,
                secret: isSecret(nv.name, vv.value), risk: nameRisk(nv.name) });
    if (vars.length > MAX_IMPORT_VARS) {
      return { ok: false, error: `Import is limited to ${MAX_IMPORT_VARS} variables at a time. Nothing was imported.` };
    }
  }
  if (!vars.length) return { ok: false, error: 'No KEY=VALUE lines found to import.' };
  return { ok: true, vars };
}
/* Apply an import to one target file: existing names are updated in
   place (duplicates dropped), new names are added. One atomic text. */
function applyBulkEdit(text, target, vars) {
  let current = text;
  const before = [], after = [];
  let added = 0, updated = 0, duplicatesRemoved = 0;
  for (const v of vars) {
    const exists = target === 'profile'
      ? (() => { const loc = locateProfileBlock(current);
                 return loc.ok && loc.block &&
                   loc.block.entries.some(e => e.name === v.name); })()
      : parseEnvConf(current).entries.some(e => e.name === v.name);
    const applied = target === 'profile'
      ? applyProfileEdit(current, { action: exists ? 'edit' : 'add', name: v.name, value: v.value })
      : applyEnvConfEdit(current, { action: exists ? 'edit' : 'add', name: v.name, value: v.value });
    if (!applied.ok) return applied;
    before.push(...applied.before);
    // The profile create-block markers appear once, on the first add.
    after.push(...applied.after);
    duplicatesRemoved += applied.duplicatesRemoved || 0;
    if (exists) updated++; else added++;
    current = applied.text;
  }
  return { ok: true, text: current, before, after, added, updated,
           duplicatesRemoved };
}

/* ---------- PATH analysis (pure; fs facts supplied by engine) ---------- */
function splitPath(value) {
  if (value == null || value === '') return [];
  return String(value).split(':');
}
function normalizePathEntry(entry) {
  const e = String(entry);
  if (e === '') return '';
  const absolute = e.startsWith('/');
  const parts = [];
  for (const seg of e.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length && parts[parts.length - 1] !== '..') parts.pop();
      else if (!absolute) parts.push('..');
    } else parts.push(seg);
  }
  const joined = (absolute ? '/' : '') + parts.join('/');
  return joined === '' ? (absolute ? '/' : '.') : joined;
}
/* facts: array parallel to entries: {exists,isDir,searchable,writableByOthers,executableCount,truncated} or null */
const MAX_PATH_ROWS = 512;
function analyzePath(value, facts) {
  const allEntries = splitPath(value);
  const entries = allEntries.slice(0, MAX_PATH_ROWS);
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
        if (f.readable === false) issues.push('Not readable (contents cannot be listed)');
        if (f.writableByOthers) issues.push('Writable by everyone (unsafe)');
      }
    }
    const entryRedacted = entry !== '' && valueHasEmbeddedSecret(entry);
    return { index: i, entry: entryRedacted ? REDACTED : entry,
             entryRedacted,
             normalized: entryRedacted ? REDACTED : norm, duplicateOf: dupOf,
             empty: entry === '', relative: entry !== '' && !entry.startsWith('/'),
             facts: f, issues };
  });
  return {
    rows,
    total: allEntries.length,
    truncated: allEntries.length > rows.length,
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
  const firstIndex = arr => {
    const map = new Map();
    arr.forEach((x, i) => { if (x && !map.has(x)) map.set(x, i); });
    return map;
  };
  const aFirst = firstIndex(a), bFirst = firstIndex(b);
  const onlyA = [...aFirst.keys()].filter(x => !bFirst.has(x));
  const onlyB = [...bFirst.keys()].filter(x => !aFirst.has(x));
  const common = [...aFirst.keys()].filter(x => bFirst.has(x));
  const orderChanged = common.filter(x => aFirst.get(x) !== bFirst.get(x));
  const dup = arr => {
    const seen = new Set(), dups = new Set();
    for (const x of arr) { if (!x) continue; if (seen.has(x)) dups.add(x); seen.add(x); }
    return [...dups];
  };
  const cap = list => list.slice(0, MAX_PATH_ROWS);
  return { onlyA: cap(onlyA), onlyB: cap(onlyB), common: cap(common),
           orderChanged: cap(orderChanged),
           duplicatesA: cap(dup(a)), duplicatesB: cap(dup(b)),
           truncated: [onlyA, onlyB, common, orderChanged].some(l => l.length > MAX_PATH_ROWS),
           countA: a.length, countB: b.length };
}
/* Propose a cleaned PATH: first occurrence wins, empty and duplicate
   entries always drop; relative and missing entries drop only when the
   caller opts in (a missing directory may be mounted later). The result
   is a proposal for the normal preview/confirm editor flow, never a
   direct write. */
function cleanPath(value, facts, opts = {}) {
  const entries = splitPath(value);
  const seen = new Set(), kept = [], removed = [];
  entries.forEach((entry, i) => {
    const norm = normalizePathEntry(entry);
    const f = (facts && facts[i]) || null;
    let reason = null;
    if (entry === '') reason = 'empty entry (current directory)';
    else if (seen.has(norm)) reason = 'duplicate';
    else if (opts.dropRelative && !entry.startsWith('/')) reason = 'relative entry';
    else if (opts.dropMissing && f && !f.exists) reason = 'directory does not exist';
    if (reason) removed.push({ entry: valueHasEmbeddedSecret(entry) ? REDACTED : entry, reason });
    else { seen.add(norm); kept.push(entry); }
  });
  return { value: kept.join(':'), kept: kept.length, removed,
           changed: removed.length > 0 };
}
/* Cross-file audit over shaped editor listings (values already
   redacted): duplicates inside one file, the same name in several
   environment.d files (lexicographically latest wins at login),
   code-loading names already present, empty values, and values that
   expand a reference at login. Names and counts only; no values. */
function auditEditorFiles(files) {
  const issues = [];
  const byName = new Map(); // name -> [{target,file}]
  let secretCount = 0, emptyCount = 0, expandsCount = 0;
  for (const f of files || []) {
    const label = f.target === 'profile' ? '~/.profile managed block'
      : `~/.config/environment.d/${f.file}`;
    if (f.error) issues.push(`${label}: ${f.error}`);
    const counts = new Map();
    for (const e of f.entries || []) {
      counts.set(e.name, (counts.get(e.name) || 0) + 1);
      if (!byName.has(e.name)) byName.set(e.name, []);
      const places = byName.get(e.name);
      if (!places.some(x => x.target === f.target && x.file === f.file)) {
        places.push({ target: f.target, file: f.file });
      }
      if (e.secret) secretCount++;
      if (e.value === '') emptyCount++;
      if (e.expands) expandsCount++;
      if (nameRisk(e.name) === 'blocked') {
        issues.push(`${e.name} in ${label} loads code into future processes. EnvForge will not edit it; review it in a text editor.`);
      }
    }
    for (const [name, n] of counts) {
      if (n > 1) issues.push(`${name} is assigned ${n} times in ${label}; only the last assignment takes effect.`);
    }
    if (f.entriesTruncated) {
      issues.push(`${label} has ${f.entriesTotal} variables; this audit covers the first ${(f.entries || []).length}.`);
    }
  }
  for (const [name, places] of byName) {
    const confs = places.filter(x => x.target === 'environment.d');
    if (confs.length > 1) {
      const winner = confs.map(x => x.file).sort().pop();
      issues.push(`${name} is set in ${confs.length} environment.d files (${confs.map(x => x.file).sort().join(', ')}); ${winner} is read last and wins at login.`);
    }
    if (confs.length && places.some(x => x.target === 'profile')) {
      issues.push(`${name} is set both in environment.d and in the ~/.profile managed block; which one a program sees depends on how it was started.`);
    }
  }
  return { issues: issues.slice(0, 512), issuesTruncated: issues.length > 512,
           secretCount, emptyCount, expandsCount };
}

/* ---------- Snapshot shaping + redacted report ---------- */
function truncateCodePoints(str, max) {
  const cps = Array.from(String(str));
  return cps.length > max ? cps.slice(0, max).join('') : String(str);
}
function shapeVariables(env) {
  const names = Object.keys(env || {}).sort((x, y) => x.localeCompare(y, 'en-US'));
  const capped = names.slice(0, MAX_VARS);
  return capped.map(name => {
    const raw = String(env[name] == null ? '' : env[name]);
    const secret = isSecret(name, raw);
    return {
      name, secret,
      value: secret ? REDACTED : truncateCodePoints(raw, 2000),
      truncated: !secret && Array.from(raw).length > 2000,
      length: raw.length,
      empty: raw === '',
    };
  });
}
function buildReport(input) {
  const vars = shapeVariables(input.env || {});
  const variableTotal = Object.keys(input.env || {}).length;
  return {
    app: 'EnvForge', version: '1.0.3', generatedAt: input.generatedAt,
    note: 'Secret values are always redacted in EnvForge reports.',
    variableCount: vars.length,
    variableTotal,
    variablesTruncated: variableTotal > vars.length,
    secretCount: vars.filter(v => v.secret).length,
    variables: vars.map(v => ({ name: v.name, value: v.value, secret: v.secret, truncated: v.truncated })),
    path: input.pathAnalysis ? {
      total: input.pathAnalysis.total, truncated: input.pathAnalysis.truncated === true,
      duplicates: input.pathAnalysis.duplicates,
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
      variablesTotal: (f.entries || []).length,
      variablesTruncated: (f.entries || []).length > 512,
      variables: (f.entries || []).slice(0, 512).map(e => {
        const redacted = redactValue(e.name, e.value);
        return { name: e.name, secret: isSecret(e.name, e.value), expands: e.expands === true,
          value: truncateCodePoints(redacted, 2000),
          truncated: Array.from(redacted).length > 2000 };
      }),
    })),
  };
}
function reportTextSafe(v) {
  return String(v == null ? '' : v).replace(/[\x00-\x1f\x7f]/g, '�');
}
function buildReportText(report) {
  const lines = [
    `EnvForge ${report.version} environment report`,
    `Generated: ${report.generatedAt}`,
    report.note, '',
    `Variables: ${report.variableCount}${report.variablesTruncated ? ` of ${report.variableTotal} (truncated)` : ''} (${report.secretCount} secret, redacted)`, '',
  ];
  for (const v of report.variables) lines.push(`${reportTextSafe(v.name)}=${reportTextSafe(v.value)}${v.truncated ? ' … (truncated)' : ''}`);
  if (report.path) {
    lines.push('', `PATH: ${report.path.total} entries${report.path.truncated ? ' (list truncated)' : ''}, ${report.path.duplicates} duplicates, ` +
      `${report.path.missing} missing, ${report.path.empty} empty, ${report.path.relative} relative`);
    report.path.entries.forEach((e, i) => {
      lines.push(`  ${i + 1}. ${reportTextSafe(e.entry) || '(empty)'}${e.issues.length ? ' — ' + e.issues.join('; ') : ''}`);
    });
  }
  for (const f of report.editorFiles) {
    lines.push('', `${f.target} ${reportTextSafe(f.file)}${f.exists ? '' : ' (does not exist yet)'}${f.variablesTruncated ? ` (showing ${f.variables.length} of ${f.variablesTotal} variables)` : ''}`);
    for (const v of f.variables) lines.push(`  ${reportTextSafe(v.name)}=${reportTextSafe(v.value)}${v.truncated ? ' … (truncated)' : ''}`);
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
  splitPath, normalizePathEntry, analyzePath, comparePath, cleanPath, auditEditorFiles,
  parseImportText, applyBulkEdit, MAX_IMPORT_VARS, MAX_IMPORT_CHARS, envConfRecords, profileCodeLines,
  shapeVariables, buildReport, buildReportText, validateSettings, truncateCodePoints, MAX_PATH_ROWS,
};
