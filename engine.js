'use strict';
/* EnvForge engine — A.R.J. All filesystem access lives here.
   - Symlink-safe: any symlink component below the home directory, or a
     symlinked target file, refuses the operation (fail-closed).
   - Edits are two-phase: plan (exact preview + one-time token) then
     confirm (re-checks the file is unchanged, writes a timestamped
     backup, then an atomic replace). Cancel discards the plan.
   - No shell anywhere. The only child process is a fixed-argument
     `systemctl --user show-environment`, tracked, group-killed and killed
     on quit. Secret values are never logged. */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');
const core = require('./core');

const MAX_FILE = 1024 * 1024;
const PLAN_TTL_MS = 5 * 60 * 1000;
const BACKUP_RE = /^(.+)\.envforge-backup-(\d{8}-\d{6}-\d{3})(?:-[0-9a-f]{6})?$/;

function hash(text) { return crypto.createHash('sha256').update(text).digest('hex'); }
function stamp(d = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`;
}

function createEngine(opts = {}) {
  const homeDir = opts.homeDir || os.homedir();
  const getEnv = opts.getEnv || (() => process.env);
  const plans = new Map();
  let mutating = false; // main-process single-active-job claim
  const children = new Set();
  let pathCache = { key: null, at: 0, value: null };

  const envDir = path.join(homeDir, '.config', 'environment.d');
  const profilePath = path.join(homeDir, '.profile');

  /* Refuse if any existing component below home is a symlink. The home
     directory itself may legitimately be reached through a symlink. */
  async function assertSafeDir(dir) {
    const rel = path.relative(path.resolve(homeDir), path.resolve(dir));
    if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
      throw new Error('Path escapes the home directory.');
    }
    let cur = homeDir;
    for (const part of rel.split(path.sep).filter(Boolean)) {
      cur = path.join(cur, part);
      let st;
      try { st = await fsp.lstat(cur); }
      catch (e) { if (e.code === 'ENOENT') return; throw e; }
      if (st.isSymbolicLink()) throw new Error(`Refusing to follow symlinked directory: ${cur}`);
      if (!st.isDirectory()) throw new Error(`Not a directory: ${cur}`);
    }
  }
  async function readTarget(filePath) {
    await assertSafeDir(path.dirname(filePath));
    let fh;
    try {
      fh = await fsp.open(filePath,
        fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    } catch (e) {
      if (e.code === 'ENOENT') return { exists: false, text: '', mode: null };
      if (e.code === 'ELOOP') throw new Error(`Refusing to edit symlinked file: ${filePath}`);
      throw e;
    }
    try {
      const st = await fh.stat();
      if (!st.isFile()) throw new Error(`Not a regular file: ${filePath}`);
      if (st.size > MAX_FILE) throw new Error(`File is too large to edit safely (over ${MAX_FILE} bytes): ${filePath}`);
      const buf = await fh.readFile();
      if (buf.length > MAX_FILE) throw new Error(`File is too large to edit safely (over ${MAX_FILE} bytes): ${filePath}`);
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
      catch {
        throw new Error(`File is not valid UTF-8 and will not be edited or backed up as corrupted text: ${filePath}. Convert it to UTF-8 in a text editor first.`);
      }
      return { exists: true, text, mode: st.mode & 0o777 };
    } finally { await fh.close(); }
  }
  function targetPathFor(req) {
    return req.target === 'profile' ? profilePath : path.join(envDir, req.file);
  }
  function targetLabel(req) {
    return req.target === 'profile' ? '~/.profile' : `~/.config/environment.d/${req.file}`;
  }

  /* ---------- PATH facts ---------- */
  async function pathFactOne(entry) {
      if (!entry || !entry.startsWith('/')) return null;
      const fact = { exists: false, isDir: false, searchable: false, readable: false,
                     writableByOthers: false, executableCount: null, truncated: false };
      try {
        const st = await fsp.stat(entry);
        fact.exists = true;
        fact.isDir = st.isDirectory();
        fact.writableByOthers = (st.mode & 0o002) !== 0;
        if (fact.isDir) {
          try { await fsp.access(entry, fs.constants.X_OK); fact.searchable = true; }
          catch { fact.searchable = false; }
          try { await fsp.access(entry, fs.constants.R_OK); fact.readable = true; }
          catch { fact.readable = false; }
          if (fact.searchable && fact.readable) {
            const scan = [];
            const dir = await fsp.opendir(entry);
            for await (const dirent of dir) {
              if (scan.length >= 4000) { fact.truncated = true; break; }
              scan.push(dirent.name);
            }
            let count = 0;
            for (let i = 0; i < scan.length; i += 256) {
              const batch = scan.slice(i, i + 256);
              const modes = await Promise.all(batch.map(async n => {
                try { const s = await fsp.stat(path.join(entry, n)); return s.isFile() ? s.mode : 0; }
                catch { return 0; }
              }));
              count += modes.filter(m => m & 0o111).length;
            }
            fact.executableCount = count;
          }
        }
      } catch { /* missing entry: exists stays false */ }
      return fact;
  }
  async function pathFacts(entries) {
    const capped = entries.slice(0, core.MAX_PATH_ROWS);
    const out = new Array(capped.length);
    let next = 0;
    async function worker() {
      while (next < capped.length) {
        const i = next++;
        out[i] = await pathFactOne(capped[i]);
      }
    }
    await Promise.all(Array.from({ length: Math.min(16, capped.length) }, worker));
    return out;
  }
  async function analyzeCurrentPath(force = false) {
    const value = getEnv().PATH || '';
    if (!force && pathCache.key === value && Date.now() - pathCache.at < 10000) return pathCache.value;
    const facts = await pathFacts(core.splitPath(value));
    const analysis = core.analyzePath(value, facts);
    pathCache = { key: value, at: Date.now(), value: analysis };
    return analysis;
  }

  /* ---------- Snapshot / reveal ---------- */
  async function snapshot() {
    const env = getEnv();
    const vars = core.shapeVariables(env);
    const variableTotal = Object.keys(env || {}).length;
    const pathAnalysis = await analyzeCurrentPath(true);
    const pathEntries = core.splitPath(env.PATH || '');
    const pathValueRedacted = pathEntries.some(e => e && core.valueHasEmbeddedSecret(e));
    return {
      generatedAt: new Date().toISOString(),
      homeDir,
      variables: vars,
      variableCount: vars.length,
      variablesTruncated: variableTotal > vars.length,
      variableTotal,
      secretCount: vars.filter(v => v.secret).length,
      emptyCount: vars.filter(v => v.empty).length,
      pathValue: pathValueRedacted
        ? pathEntries.map(e => e && core.valueHasEmbeddedSecret(e) ? core.REDACTED : e).join(':')
        : (env.PATH || ''),
      pathValueRedacted,
      pathSet: Object.prototype.hasOwnProperty.call(env, 'PATH'),
      path: pathAnalysis,
    };
  }
  async function reveal(input) {
    const nv = core.validateVarName(input && input.name);
    if (!nv.ok) return nv;
    const source = input && input.source;
    if (source === 'process') {
      const env = getEnv();
      if (!Object.prototype.hasOwnProperty.call(env, nv.name)) {
        return { ok: false, error: `${nv.name} is not set in the current process.` };
      }
      return { ok: true, name: nv.name, value: String(env[nv.name]) };
    }
    if (source === 'environment.d' || source === 'profile') {
      const req = { target: source, file: input.file };
      if (source === 'environment.d') {
        const v = core.validateEditRequest({ target: source, action: 'remove', name: nv.name, file: input.file });
        if (!v.ok) return v;
        req.file = v.file;
      }
      let file;
      try { file = await readTarget(targetPathFor(req)); }
      catch (e) { return { ok: false, error: e.message }; }
      if (!file.exists) return { ok: false, error: 'That file does not exist.' };
      let entries;
      if (source === 'profile') {
        const loc = core.locateProfileBlock(file.text);
        if (!loc.ok) return { ok: false, error: loc.error };
        entries = loc.block ? loc.block.entries : [];
      } else entries = core.parseEnvConf(file.text).entries;
      const hit = entries.filter(e => e.name === nv.name).pop();
      if (!hit) return { ok: false, error: `${nv.name} was not found there.` };
      return { ok: true, name: nv.name, value: hit.value, expands: hit.expands === true };
    }
    return { ok: false, error: 'Unknown reveal source.' };
  }

  /* ---------- Editor listing ---------- */
  function shapeEntries(entries) {
    return entries.slice(0, 512).map(e => {
      const redacted = core.redactValue(e.name, e.value);
      return { name: e.name, secret: core.isSecret(e.name, e.value),
        expands: e.expands === true,
        value: core.truncateCodePoints(redacted, 2000),
        truncated: Array.from(redacted).length > 2000,
        prefillUnsafe: /[\x00-\x1f\x7f]/.test(e.value) || e.value !== e.value.trim() };
    });
  }
  async function listEditorRaw() {
    const files = [];
    let names = [], envDirError = null;
    try {
      await assertSafeDir(envDir);
      names = await fsp.readdir(envDir);
    } catch (e) { if (e.code !== 'ENOENT') envDirError = e.message; }
    const allConfs = names.filter(n => n.endsWith('.conf') && !BACKUP_RE.test(n)).sort();
    const confs = allConfs.slice(0, 100);
    for (const name of confs) {
      try {
        const f = await readTarget(path.join(envDir, name));
        files.push({ target: 'environment.d', file: name, exists: f.exists,
                     entries: core.parseEnvConf(f.text).entries, error: null });
      } catch (e) {
        files.push({ target: 'environment.d', file: name, exists: true, entries: [], error: e.message });
      }
    }
    if (!confs.includes('50-envforge.conf')) {
      files.push({ target: 'environment.d', file: '50-envforge.conf',
        exists: false, entries: [], error: envDirError });
    }
    let profile;
    try {
      const f = await readTarget(profilePath);
      const loc = core.locateProfileBlock(f.text);
      profile = { target: 'profile', file: '.profile', exists: f.exists,
                  entries: loc.ok && loc.block ? loc.block.entries : [],
                  error: loc.ok ? null : loc.error };
    } catch (e) {
      profile = { target: 'profile', file: '.profile', exists: true, entries: [], error: e.message };
    }
    return { files, profile, filesTruncated: allConfs.length > 100,
      filesTotal: allConfs.length };
  }
  async function listEditor() {
    const raw = await listEditorRaw();
    const shape = f => ({ ...f, entriesTotal: f.entries.length,
      entriesTruncated: f.entries.length > 512, entries: shapeEntries(f.entries) });
    const backups = await listBackups();
    const shapedFiles = raw.files.map(shape), shapedProfile = shape(raw.profile);
    return { files: shapedFiles, profile: shapedProfile,
             audit: core.auditEditorFiles([...shapedFiles, shapedProfile]),
             filesTruncated: raw.filesTruncated, filesTotal: raw.filesTotal,
             backups: [...backups], backupsTruncated: backups.truncated === true,
             backupsTotal: backups.total };
  }

  /* ---------- Backups ---------- */
  async function scanBackups(dir, target) {
    let names = [];
    try { await assertSafeDir(dir); names = await fsp.readdir(dir); }
    catch { return []; }
    const out = [];
    for (const name of names) {
      const m = name.match(BACKUP_RE);
      if (!m) continue;
      if (target === 'profile' && m[1] !== '.profile') continue;
      if (target === 'environment.d' && !m[1].endsWith('.conf')) continue;
      try {
        const st = await fsp.lstat(path.join(dir, name));
        if (!st.isFile() || st.isSymbolicLink()) continue;
        out.push({ target, file: m[1], backup: name, size: st.size,
                   modifiedAt: st.mtime.toISOString() });
      } catch { /* skip unreadable */ }
    }
    return out;
  }
  async function listBackups() {
    const all = [...await scanBackups(envDir, 'environment.d'),
                 ...await scanBackups(homeDir, 'profile')];
    const sorted = all.sort((a, b) => b.backup.localeCompare(a.backup));
    const list = sorted.slice(0, 200);
    list.truncated = sorted.length > 200; list.total = sorted.length;
    return list;
  }

  /* ---------- Two-phase edit / restore plans ---------- */
  function prunePlans() {
    const now = Date.now();
    for (const [token, plan] of plans) if (plan.expiresAt < now) plans.delete(token);
  }
  function storePlan(plan) {
    prunePlans();
    while (plans.size >= 20) plans.delete(plans.keys().next().value);
    const token = crypto.randomBytes(24).toString('hex');
    plan.expiresAt = Date.now() + PLAN_TTL_MS;
    plans.set(token, plan);
    return token;
  }
  async function overrideWarnings(req, currentText) {
    const warnings = [];
    try {
      if (req.target === 'environment.d') {
        let names = [];
        try { await assertSafeDir(envDir); names = await fsp.readdir(envDir); }
        catch { names = []; }
        for (const name of names.filter(n => n.endsWith('.conf')).sort()) {
          if (name === req.file) continue;
          let f;
          try { f = await readTarget(path.join(envDir, name)); } catch { continue; }
          if (!core.parseEnvConf(f.text).entries.some(e => e.name === req.name)) continue;
          warnings.push(name > req.file
            ? `${req.name} is also set in ${name}, which systemd reads after ${req.file}; that later value may override this change at login.`
            : `${req.name} is also set in ${name}, which systemd reads before ${req.file}; this file's value wins over that one.`);
        }
      } else {
        const loc = core.locateProfileBlock(currentText);
        const lines = currentText === '' ? [] : currentText.replace(/\n$/, '').split('\n');
        const scan = core.profileCodeLines(lines);
        lines.forEach((line, i) => {
          if (!scan.code[i]) return; // heredoc/string body is not an assignment
          if (loc.ok && loc.block && i >= loc.block.start && i <= loc.block.end) return;
          const m = line.trim().match(new RegExp(
            `^(?:export\\s+|declare\\s+-[a-zA-Z]+\\s+|typeset\\s+-[a-zA-Z]+\\s+|readonly\\s+|local\\s+)?${req.name}\\+?=`));
          if (!m) return;
          const after = !loc.ok || !loc.block || i > loc.block.end;
          warnings.push(after
            ? `${req.name} is also assigned outside the EnvForge block later in ~/.profile (line ${i + 1}); that assignment runs after the block and may override this change.`
            : `${req.name} is also assigned outside the EnvForge block earlier in ~/.profile (line ${i + 1}); the managed block runs after it.`);
        });
      }
    } catch { /* warnings are advisory; the edit itself was validated */ }
    return warnings;
  }
  async function planEdit(input) {
    const req = core.validateEditRequest(input);
    if (!req.ok) return req;
    const filePath = targetPathFor(req);
    let current;
    try { current = await readTarget(filePath); }
    catch (e) { return { ok: false, error: e.message }; }
    const applied = req.target === 'profile'
      ? core.applyProfileEdit(current.text, req)
      : core.applyEnvConfEdit(current.text, req);
    if (!applied.ok) return applied;
    const warnings = await overrideWarnings(req, current.text);
    if (req.risk === 'warn') warnings.push(`${req.name} can affect how programs are found or run. Check the value carefully.`);
    if (req.secret) warnings.push('This looks like a secret. It is redacted in previews and reports, and the file will be written with owner-only permissions.');
    if (applied.duplicatesRemoved) warnings.push(`${applied.duplicatesRemoved} duplicate assignment(s) of ${req.name} will be removed so the new value is the effective one.`);
    if (!current.exists) warnings.push('This file does not exist yet and will be created.');
    warnings.push(req.target === 'profile'
      ? 'Takes effect in new login shells. Already-running programs keep their current environment.'
      : 'Takes effect at next login (systemd user session). Already-running programs keep their current environment.');
    const plan = { kind: 'edit', req, filePath, label: targetLabel(req),
                   originalHash: hash(current.text), existed: current.exists,
                   mode: current.mode, newText: applied.text };
    const token = storePlan(plan);
    return { ok: true, token, kind: 'edit', label: plan.label, action: req.action,
             name: req.name, secret: req.secret, before: applied.before,
             after: applied.after, warnings, createsFile: !current.exists,
             expiresAt: plan.expiresAt };
  }
  async function planImport(input) {
    const target = input && input.target;
    if (!['environment.d', 'profile'].includes(target)) {
      return { ok: false, error: 'Choose a target file.' };
    }
    let file = null;
    if (target === 'environment.d') {
      const v = core.validateEditRequest({ target, action: 'remove',
        name: 'IMPORT', file: input.file });
      if (!v.ok) return v;
      file = v.file;
    }
    const parsed = core.parseImportText(input && input.text, target);
    if (!parsed.ok) return parsed;
    const req = { target, action: 'import', file,
                  name: `${parsed.vars.length} variable${parsed.vars.length === 1 ? '' : 's'}`,
                  secret: parsed.vars.some(v => v.secret),
                  risk: parsed.vars.some(v => v.risk === 'warn') ? 'warn' : 'ok' };
    const filePath = targetPathFor(req);
    let current;
    try { current = await readTarget(filePath); }
    catch (e) { return { ok: false, error: e.message }; }
    const applied = core.applyBulkEdit(current.text, target, parsed.vars);
    if (!applied.ok) return applied;
    const warnings = [];
    for (const v of parsed.vars) {
      warnings.push(...await overrideWarnings(
        { target, file, name: v.name }, current.text));
      if (v.risk === 'warn') warnings.push(`${v.name} can affect how programs are found or run. Check the value carefully.`);
    }
    if (req.secret) warnings.push('The import includes secret-looking values. They are redacted in this preview and in reports, and the file will be written with owner-only permissions.');
    if (applied.duplicatesRemoved) warnings.push(`${applied.duplicatesRemoved} duplicate assignment(s) will be removed so the imported values are the effective ones.`);
    warnings.push(`Import adds ${applied.added} new variable(s) and updates ${applied.updated} existing variable(s) in one change.`);
    if (!current.exists) warnings.push('This file does not exist yet and will be created.');
    warnings.push(target === 'profile'
      ? 'Takes effect in new login shells. Already-running programs keep their current environment.'
      : 'Takes effect at next login (systemd user session). Already-running programs keep their current environment.');
    const plan = { kind: 'edit', req, filePath, label: targetLabel(req),
                   originalHash: hash(current.text), existed: current.exists,
                   mode: current.mode, newText: applied.text };
    const token = storePlan(plan);
    return { ok: true, token, kind: 'edit', label: plan.label,
             action: 'import', name: req.name, secret: req.secret,
             before: applied.before, after: applied.after,
             warnings: [...new Set(warnings)].slice(0, 64),
             createsFile: !current.exists, expiresAt: plan.expiresAt };
  }
  async function planRestore(input) {
    const target = input && input.target;
    const backup = input && input.backup;
    if (!['environment.d', 'profile'].includes(target) || typeof backup !== 'string') {
      return { ok: false, error: 'Invalid restore request.' };
    }
    const m = backup.match(BACKUP_RE);
    if (!m || backup.includes('/') || backup.includes('..')) {
      return { ok: false, error: 'Invalid backup name.' };
    }
    const file = m[1];
    if (target === 'profile' && file !== '.profile') return { ok: false, error: 'Backup does not belong to ~/.profile.' };
    if (target === 'environment.d' && !/^[A-Za-z0-9][A-Za-z0-9_.-]*\.conf$/.test(file)) {
      return { ok: false, error: 'Backup does not belong to an environment.d file.' };
    }
    const dir = target === 'profile' ? homeDir : envDir;
    const filePath = path.join(dir, file);
    const backupPath = path.join(dir, backup);
    let backupFile, current;
    try {
      backupFile = await readTarget(backupPath);
      current = await readTarget(filePath);
    } catch (e) { return { ok: false, error: e.message }; }
    if (!backupFile.exists) return { ok: false, error: 'That backup no longer exists.' };
    if (target === 'profile') {
      const loc = core.locateProfileBlock(backupFile.text);
      if (!loc.ok) return { ok: false, error: 'That backup has malformed EnvForge markers and will not be restored.' };
    }
    const namesOf = text => target === 'profile'
      ? ((core.locateProfileBlock(text).block || { entries: [] }).entries.map(e => e.name))
      : core.parseEnvConf(text).entries.map(e => e.name);
    const plan = { kind: 'restore', req: { target, file }, filePath,
                   label: target === 'profile' ? '~/.profile' : `~/.config/environment.d/${file}`,
                   originalHash: hash(current.text), existed: current.exists,
                   mode: current.mode, newText: backupFile.text,
                   secret: namesOf(backupFile.text).some(n => core.isSecretName(n)) };
    const token = storePlan(plan);
    return { ok: true, token, kind: 'restore', label: plan.label, action: 'restore',
             name: backup, secret: plan.secret,
             before: [`Current variables: ${namesOf(current.text).join(', ') || '(none)'}`],
             after: [`Backup variables: ${namesOf(backupFile.text).join(', ') || '(none)'}`],
             warnings: ['The current file is backed up first, so this restore can itself be undone.',
                        'Secret values are never shown in this preview.'],
             createsFile: !current.exists, expiresAt: plan.expiresAt };
  }
  async function writeAtomic(filePath, text, mode) {
    const dir = path.dirname(filePath);
    // Check before mkdir: mkdir through a symlinked component would
    // create folders outside the home directory before any refusal.
    await assertSafeDir(dir);
    await fsp.mkdir(dir, { recursive: true });
    await assertSafeDir(dir);
    const tmp = path.join(dir, `.envforge-tmp-${crypto.randomBytes(8).toString('hex')}`);
    try {
      const fh = await fsp.open(tmp, 'wx', mode);
      try {
        await fh.writeFile(text, 'utf8');
        await fh.sync();
      } finally { await fh.close(); }
      await assertSafeDir(dir); // re-check immediately before the rename
      await fsp.rename(tmp, filePath);
    } catch (e) { await fsp.unlink(tmp).catch(() => {}); throw e; }
    // Directory fsync is durability best-effort: the rename already
    // landed, so a sync failure must not be reported as "not written".
    try {
      const dh = await fsp.open(dir, 'r');
      try { await dh.sync(); } finally { await dh.close(); }
    } catch { /* read-back verification still follows */ }
  }
  async function confirmPlan(input) {
    // Claim synchronously before consuming the token: busy refusal keeps
    // the preview usable; concurrent confirms cannot both pass the
    // unchanged-file hash check and overwrite each other.
    if (mutating) return { ok: false, busy: true,
      error: 'Another environment change is in progress. Wait for it to finish, then confirm again (your preview is kept).' };
    mutating = true;
    try { return await confirmPlanInner(input); }
    finally { mutating = false; }
  }
  async function confirmPlanInner(input) {
    const token = input && input.token;
    if (typeof token !== 'string' || !/^[0-9a-f]{48}$/.test(token)) {
      return { ok: false, error: 'Invalid plan token.' };
    }
    prunePlans();
    const plan = plans.get(token);
    if (!plan) return { ok: false, error: 'This preview has expired or was cancelled. Preview the change again.' };
    plans.delete(token); // one-time use, whatever happens next
    let current;
    try { current = await readTarget(plan.filePath); }
    catch (e) { return { ok: false, error: e.message }; }
    if (hash(current.text) !== plan.originalHash || current.exists !== plan.existed) {
      return { ok: false, error: 'The file changed since the preview. Nothing was written; preview the change again.' };
    }
    let backupName = null;
    if (current.exists) {
      // Re-check the folder immediately before writing the backup, and
      // make the name collision-proof so a same-millisecond backup can
      // never fail (or overwrite) and lose this one-time plan.
      try { await assertSafeDir(path.dirname(plan.filePath)); }
      catch (e) { return { ok: false, error: e.message }; }
      backupName = `${path.basename(plan.filePath)}.envforge-backup-${stamp()}-${crypto.randomBytes(3).toString('hex')}`;
      const backupPath = path.join(path.dirname(plan.filePath), backupName);
      try {
        const fh = await fsp.open(backupPath, 'wx', 0o600);
        try { await fh.writeFile(current.text, 'utf8'); await fh.sync(); }
        finally { await fh.close(); }
      } catch (e) {
        // A partial backup must never be listed as restorable.
        await fsp.unlink(backupPath).catch(() => {});
        return { ok: false, error: `The backup could not be written (${e.code || e.message}); nothing was changed. Preview the change again.` };
      }
    }
    const entriesOf = text => plan.req.target === 'profile'
      ? ((core.locateProfileBlock(text).block || { entries: [] }).entries)
      : core.parseEnvConf(text).entries;
    const secretInvolved = (plan.kind === 'edit' ? plan.req.secret : plan.secret)
      || [...entriesOf(current.text), ...entriesOf(plan.newText)]
        .some(e => core.isSecret(e.name, e.value));
    const mode = secretInvolved || !current.exists ? 0o600 : (current.mode || 0o644);
    try { await writeAtomic(plan.filePath, plan.newText, mode); }
    catch (e) {
      return { ok: false, backup: backupName,
        error: `The change could not be written (${e.code || e.message}).` +
          (backupName ? ` A backup of the previous file was kept as ${backupName}.` : '') };
    }
    // Read back the whole file and verify every byte, not a sample:
    // a successful rename is not proof the intended content landed.
    let verified = false;
    try {
      const back = await readTarget(plan.filePath);
      verified = back.exists && hash(back.text) === hash(plan.newText);
    } catch { verified = false; }
    if (!verified) {
      let rollback = 'Rollback was not attempted.';
      try {
        if (current.exists) {
          await writeAtomic(plan.filePath, current.text, secretInvolved ? 0o600 : (current.mode || 0o644));
          rollback = 'The previous file content was restored.';
        } else {
          await fsp.unlink(plan.filePath);
          rollback = 'The newly created file was removed again.';
        }
      } catch { rollback = 'Rollback also failed; restore from the backup manually.'; }
      return { ok: false, backup: backupName,
        error: 'Read-back verification failed: the file on disk does not match the confirmed change. ' + rollback +
          (backupName ? ` A backup of the previous file was kept as ${backupName}.` : '') };
    }
    return { ok: true, label: plan.label, backup: backupName,
             action: plan.kind === 'edit' ? plan.req.action : 'restore',
             name: plan.kind === 'edit' ? plan.req.name : path.basename(plan.filePath) };
  }
  function cancelPlan(input) {
    const token = input && input.token;
    const had = typeof token === 'string' && plans.delete(token);
    return { ok: true, cancelled: had };
  }

  /* Bounded runner: own process group, settles on exit (short grace
     for pipe flush) OR close, so a grandchild holding the pipes can
     neither hang the promise nor survive as an orphan. Timeout
     escalates SIGTERM -> SIGKILL to the whole group and hard-settles. */
  function killGroup(child, signal) {
    if (!child || child.pid == null) return;
    try { process.kill(-child.pid, signal); return; } catch {}
    try { child.kill(signal); } catch {}
  }
  function runBounded(cmd, args, timeoutMs = 3000) {
    return new Promise(resolve => {
      let out = '', outBytes = 0, truncated = false, done = false, child = null, timedOut = false, exitCode = null;
      const decoder = new StringDecoder('utf8');
      let graceTimer = null, killTimer = null, hardTimer = null;
      try {
        const env = { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', LC_ALL: 'C' };
        for (const k of ['HOME', 'USER', 'LOGNAME', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']) {
          if (process.env[k]) env[k] = process.env[k];
        }
        child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], shell: false, detached: true, env });
      } catch (e) { return resolve({ code: -1, out, err: String(e && e.message || e), timedOut, truncated }); }
      children.add(child);
      const timer = setTimeout(() => {
        timedOut = true;
        killGroup(child, 'SIGTERM');
        killTimer = setTimeout(() => killGroup(child, 'SIGKILL'), 800);
        hardTimer = setTimeout(() => finish(exitCode == null ? -1 : exitCode), 2000);
      }, timeoutMs);
      child.stdout.on('data', d => {
        if (outBytes >= 1024 * 1024) { truncated = true; return; }
        const room = 1024 * 1024 - outBytes;
        const chunk = d.length > room ? d.subarray(0, room) : d;
        if (d.length > room) truncated = true;
        outBytes += chunk.length;
        out += decoder.write(chunk);
      });
      child.stderr.on('data', () => {});
      child.on('error', e => finish(-1, String(e && e.message || e)));
      child.on('exit', code => {
        exitCode = code == null ? -1 : code;
        graceTimer = setTimeout(() => finish(exitCode), 200);
      });
      child.on('close', code => finish(code == null ? (exitCode == null ? -1 : exitCode) : code));
      function finish(code, e) {
        if (done) return; done = true;
        clearTimeout(timer); clearTimeout(graceTimer);
        clearTimeout(killTimer); clearTimeout(hardTimer);
        children.delete(child);
        killGroup(child, 'SIGKILL');
        try { child.stdout.destroy(); } catch {}
        try { child.stderr.destroy(); } catch {}
        out += decoder.end();
        resolve({ code, out, err: e || '', timedOut, truncated });
      }
    });
  }

  /* ---------- systemd user environment (fixed args, no shell) ---------- */
  function systemdEnvironment() {
    return runBounded('systemctl', ['--user', 'show-environment'], 3000)
      .then(r => {
            const err = (r.code !== 0 || r.timedOut || r.truncated) ? new Error('systemctl failed') : null;
            const stdout = r.out;
            if (err) {
              return { ok: false, available: false,
                error: 'The systemd user environment is not available here (no user session, or systemctl is missing).' };
            }
            const env = {};
            for (const line of String(stdout).split('\n')) {
              const i = line.indexOf('=');
              if (i > 0) env[line.slice(0, i)] = line.slice(i + 1);
            }
            const proc = getEnv();
            const names = new Set([...Object.keys(env), ...Object.keys(proc)]);
            const onlySystemd = [], onlyProcess = [], differing = [];
            for (const n of [...names].sort()) {
              if (!(n in proc)) onlySystemd.push(n);
              else if (!(n in env)) onlyProcess.push(n);
              else if (String(proc[n]) !== env[n]) differing.push(n);
            }
            const capList = list => list.slice(0, 512);
            return { ok: true, available: true,
              variables: core.shapeVariables(env),
              variablesTotal: Object.keys(env).length,
              truncated: [onlySystemd, onlyProcess, differing].some(l => l.length > 512),
              onlySystemd: capList(onlySystemd), onlyProcess: capList(onlyProcess),
              differing: capList(differing) };
      });
  }
  function killAllChildren() {
    for (const child of children) killGroup(child, 'SIGKILL');
    children.clear();
    plans.clear();
  }

  async function buildExport() {
    const raw = await listEditorRaw();
    return core.buildReport({
      env: getEnv(), generatedAt: new Date().toISOString(),
      pathAnalysis: await analyzeCurrentPath(),
      editorFiles: [...raw.files, raw.profile],
    });
  }

  return { snapshot, reveal, listEditor, listBackups, planEdit, planImport, planRestore,
           confirmPlan, cancelPlan, systemdEnvironment, killAllChildren,
           buildExport, analyzeCurrentPath, isMutating: () => mutating,
           _runBounded: runBounded, _activeChildCount: () => children.size,
           _paths: { homeDir, envDir, profilePath } };
}

module.exports = { createEngine, ...createEngine() };
