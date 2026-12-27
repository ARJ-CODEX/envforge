'use strict';
/* EnvForge renderer — A.R.J. No Node access; narrow preload bridge only.
   All system-supplied strings are escaped before insertion. Secret values
   exist here only after an explicit per-variable Reveal click. */
const $ = id => document.getElementById(id);
const api = window.envForge;
let settings = { reducedMotion: false, revealAutoHide: true, showEmpty: true };
let snap = null, editor = null, currentPlan = null;
let currentView = 'overview';
const viewStack = [];
const revealed = new Map(); // key -> {value, timer}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
let toastTimer = null;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4500);
}

/* ---------- Navigation: hamburger drawer, Back stack, Close ---------- */
function showView(name, push = true) {
  if (push && name !== currentView) viewStack.push(currentView);
  currentView = name;
  document.querySelectorAll('.view').forEach(v => { v.hidden = v.id !== 'view-' + name; });
  document.querySelectorAll('.nav-item').forEach(b =>
    b.classList.toggle('active', b.dataset.view === name));
  $('backBtn').disabled = viewStack.length === 0;
  closeDrawer();
}
function openDrawer() {
  $('drawer').hidden = false; $('scrim').hidden = false;
  $('hamburger').setAttribute('aria-expanded', 'true');
  const active = document.querySelector('.nav-item.active') || document.querySelector('.nav-item');
  if (active) active.focus();
}
function closeDrawer() {
  $('drawer').hidden = true; $('scrim').hidden = true;
  $('hamburger').setAttribute('aria-expanded', 'false');
}
$('hamburger').addEventListener('click', () => $('drawer').hidden ? openDrawer() : closeDrawer());
$('drawerClose').addEventListener('click', () => { closeDrawer(); $('hamburger').focus(); });
$('scrim').addEventListener('click', closeDrawer);
$('backBtn').addEventListener('click', () => {
  const prev = viewStack.pop();
  if (prev) showView(prev, false);
});
document.querySelectorAll('.nav-item').forEach(b =>
  b.addEventListener('click', () => showView(b.dataset.view)));
document.querySelectorAll('[data-goto]').forEach(b =>
  b.addEventListener('click', () => showView(b.dataset.goto)));
document.querySelectorAll('.arj-links a').forEach(a =>
  a.addEventListener('click', e => {
    e.preventDefault();
    if (api.openLink) api.openLink(a.href).catch(() => toast('Could not open the link.'));
  }));
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (!$('modalWrap').hidden) cancelModal();
    else if (!$('drawer').hidden) { closeDrawer(); $('hamburger').focus(); }
  }
});

/* ---------- Reveal (explicit, per-variable, auto-hide) ---------- */
const revealInFlight = new Set();
let revealGeneration = 0;
async function toggleReveal(key, source, name, file, rerender) {
  if (revealInFlight.has(key)) return; // double-click must not overwrite the entry/timer
  if (revealed.has(key)) {
    clearTimeout(revealed.get(key).timer);
    revealed.delete(key);
    rerender();
    return;
  }
  revealInFlight.add(key);
  const generation = revealGeneration;
  let r;
  try { r = await api.reveal(source, name, file); }
  catch { toast('Reveal failed.'); return; }
  finally { revealInFlight.delete(key); }
  if (generation !== revealGeneration) return; // refresh hid secrets meanwhile
  if (!r || !r.ok) { toast(r && r.error ? r.error : 'Reveal failed.'); return; }
  const entry = { value: r.value, timer: null };
  if (settings.revealAutoHide) {
    // Identity check: an older timer must never hide a newer reveal.
    entry.timer = setTimeout(() => {
      if (revealed.get(key) === entry) { revealed.delete(key); rerender(); }
    }, 30000);
  }
  revealed.set(key, entry);
  rerender();
}
function hideAllRevealed() {
  revealGeneration++;
  for (const e of revealed.values()) clearTimeout(e.timer);
  revealed.clear();
}

/* ---------- Overview ---------- */
function card(label, value, sub) {
  return `<div class="card"><div class="label">${esc(label)}</div>` +
    `<div class="value">${esc(value)}</div><div class="sub">${esc(sub)}</div></div>`;
}
function renderOverview() {
  if (!snap) return;
  const p = snap.path;
  $('statCards').innerHTML =
    card('Variables', snap.variableCount,
      snap.variablesTruncated ? `list truncated from ${snap.variableTotal}` : 'in the current process') +
    card('Secrets', snap.secretCount, 'redacted by default') +
    card('PATH entries', p.total, `${p.duplicates} duplicate${p.duplicates === 1 ? '' : 's'}, ${p.missing} missing`) +
    card('PATH issues', p.issueCount, p.issueCount ? 'see PATH view' : 'no problems found');
  const health = [];
  if (!snap.pathSet) health.push('PATH is not set in the current process, so programs are found only by full path or a default search path.');
  else if (p.total === 0) health.push('PATH is set but empty, so no directories are searched for programs.');
  if (p.truncated) health.push(`PATH has ${p.total} entries; analysis covers the first ${p.rows.length}, so counts below are for that part only.`);
  if (p.duplicates) health.push(`${p.duplicates} duplicate PATH entr${p.duplicates === 1 ? 'y' : 'ies'} (highlighted in the PATH view).`);
  if (p.missing) health.push(`${p.missing} PATH director${p.missing === 1 ? 'y does' : 'ies do'} not exist.`);
  if (p.empty) health.push('PATH contains an empty entry, which means the current directory. That is unsafe.');
  if (p.relative) health.push(`${p.relative} relative PATH entr${p.relative === 1 ? 'y depends' : 'ies depend'} on the current directory.`);
  if (snap.emptyCount) health.push(`${snap.emptyCount} variable(s) are set but empty.`);
  $('healthBody').innerHTML = health.length
    ? health.map(h => `<p class="issue">• ${esc(h)}</p>`).join('')
    : '<p>No environment problems found in the checked entries: PATH is set, its entries exist, and there are no duplicates, empty, or relative entries.</p>';
  $('pathSummary').innerHTML =
    `<p>${p.total} entries${p.truncated ? ' (list truncated)' : ''} · ${p.duplicates} duplicates · ${p.missing} missing · ` +
    `${p.empty} empty · ${p.relative} relative</p>` +
    `<p class="addr muted">${esc(snap.pathValue.slice(0, 300))}${snap.pathValue.length > 300 ? '…' : ''}</p>`;
  if (editor) {
    const rows = [...editor.files, editor.profile].map(f =>
      `<div class="list-row"><span class="grow addr">${esc(f.target === 'profile' ? '~/.profile (managed block)' : '~/.config/environment.d/' + f.file)}</span>` +
      `<span class="pill ${f.exists ? 'ok' : 'warn'}">${f.exists ? (f.entriesTotal != null ? f.entriesTotal : f.entries.length) + ' variables' : 'not created yet'}</span></div>`);
    $('filesSummary').innerHTML = rows.join('') +
      (editor.filesTruncated ? `<p class="muted small">File list truncated: showing first ${editor.files.length} of ${editor.filesTotal} environment.d files.</p>` : '') +
      (editor.backupsTruncated ? `<p class="muted small">Backup list truncated: showing first ${(editor.backups || []).length} of ${editor.backupsTotal} backups.</p>` : '');
  }
  $('sysLine').textContent = `Home: ${snap.homeDir} · Loaded ${new Date(snap.generatedAt).toLocaleString('en-US')}`;
}

/* ---------- Variables ---------- */
function renderVariables() {
  if (!snap) return;
  const q = $('varSearch').value.trim().toLowerCase();
  const filter = $('varFilter').value;
  let rows = snap.variables.filter(v => {
    if (!settings.showEmpty && v.empty) return false;
    if (filter === 'secret' && !v.secret) return false;
    if (filter === 'plain' && v.secret) return false;
    if (filter === 'empty' && !v.empty) return false;
    if (q && !v.name.toLowerCase().includes(q) &&
        (v.secret || !v.value.toLowerCase().includes(q))) return false;
    return true;
  });
  const shownRows = rows.slice(0, 500);
  $('varCount').textContent = `${rows.length} of ${snap.variableCount} shown` +
    (rows.length > shownRows.length ? ` (rendering first ${shownRows.length}; search to narrow)` : '');
  $('varList').innerHTML = shownRows.length ? shownRows.map(v => {
    const key = 'process:' + v.name;
    const shown = revealed.has(key);
    const value = shown ? revealed.get(key).value
      : v.empty ? '(empty)' : v.value + (v.truncated ? ' … (truncated)' : '');
    return `<div class="var-row">
      <span class="var-name">${esc(v.name)}${v.secret ? ' <span class="pill secret">secret</span>' : ''}</span>
      <span class="var-value${v.secret && !shown ? ' secret' : ''}">${esc(value)}</span>
      <span class="row-gap">
        ${v.secret ? `<button class="btn ghost small" data-reveal="${esc(v.name)}">${shown ? 'Hide' : 'Reveal'}</button>` : ''}
        ${!v.secret && !v.empty && !v.truncated ? `<button class="btn ghost small" data-copy="${esc(v.name)}">Copy</button>
        <button class="btn ghost small" data-copy-export="${esc(v.name)}">Copy export</button>` : ''}
      </span></div>`;
  }).join('') : '<p class="muted">No variables match.</p>';
  $('varList').querySelectorAll('[data-reveal]').forEach(b =>
    b.addEventListener('click', () =>
      toggleReveal('process:' + b.dataset.reveal, 'process', b.dataset.reveal, null, renderVariables)));
  $('varList').querySelectorAll('[data-copy-export]').forEach(b =>
    b.addEventListener('click', async () => {
      const v = snap.variables.find(x => x.name === b.dataset.copyExport);
      if (v && !v.secret && !v.truncated) {
        const line = `export ${v.name}='${String(v.value).replace(/'/g, `'\\''`)}'`;
        try { await navigator.clipboard.writeText(line); toast(`Copied export line for ${v.name}.`); }
        catch { toast('Copy failed.'); }
      }
    }));
  $('varList').querySelectorAll('[data-copy]').forEach(b =>
    b.addEventListener('click', async () => {
      const v = snap.variables.find(x => x.name === b.dataset.copy);
      if (v && !v.secret) {
        try { await navigator.clipboard.writeText(`${v.name}=${v.value}`); toast(`Copied ${v.name}.`); }
        catch { toast('Copy failed.'); }
      }
    }));
}
$('varSearch').addEventListener('input', renderVariables);
$('varFilter').addEventListener('change', renderVariables);

/* ---------- PATH ---------- */
function renderPath() {
  if (!snap) return;
  const p = snap.path;
  $('pathCount').textContent = `${p.total} entries${p.truncated ? ` (showing first ${p.rows.length})` : ''} · ${p.issueCount} issues`;
  $('pathList').innerHTML = p.rows.length ? p.rows.map(r => {
    const f = r.facts;
    const facts = r.empty ? 'current directory'
      : !f ? 'not checked (relative)'
      : !f.exists ? 'missing'
      : !f.isDir ? 'not a directory'
      : `${f.executableCount == null
          ? (!f.searchable ? 'not searchable' : 'not readable')
          : f.executableCount + (f.truncated ? '+' : '') + ' executables'}`;
    return `<div class="path-row${r.duplicateOf != null ? ' dup' : ''}">
      <span class="path-num">${r.index + 1}</span>
      <span><span class="path-entry">${esc(r.entry || '(empty)')}</span>
        ${r.duplicateOf != null ? ' <span class="pill secret">duplicate</span>' : ''}
        ${r.issues.map(i => `<div class="issue">${esc(i)}</div>`).join('')}</span>
      <span class="pill ${f && f.exists && f.isDir ? 'ok' : 'warn'}">${esc(facts)}</span></div>`;
  }).join('') : '<p class="muted">PATH is empty or unset.</p>';
}

/* ---------- Editor ---------- */
function entryRow(f, e) {
  const key = `${f.target}:${f.file}:${e.name}`;
  const shown = revealed.has(key);
  const value = shown ? revealed.get(key).value : e.value + (e.truncated ? ' … (truncated)' : '');
  const proc = snap ? snap.variables.find(v => v.name === e.name) : null;
  const differs = !e.secret && !e.truncated && !e.expands && proc && !proc.secret &&
    !proc.truncated && proc.value !== e.value;
  const notInProcess = snap && !proc;
  return `<div class="var-row">
    <span class="var-name">${esc(e.name)}${e.secret ? ' <span class="pill secret">secret</span>' : ''}${e.expands ? ' <span class="pill expands">expands at login</span>' : ''}${differs ? ' <span class="pill warn">differs from current process</span>' : ''}${notInProcess ? ' <span class="pill">not in current process</span>' : ''}</span>
    <span class="var-value${e.secret && !shown ? ' secret' : ''}">${esc(value)}</span>
    <span class="row-gap">
      ${e.secret ? `<button class="btn ghost small" data-ereveal="${esc(e.name)}" data-target="${esc(f.target)}" data-file="${esc(f.file)}">${shown ? 'Hide' : 'Reveal'}</button>` : ''}
      <button class="btn ghost small" data-eedit="${esc(e.name)}" data-target="${esc(f.target)}" data-file="${esc(f.file)}" data-secret="${e.secret ? '1' : ''}" data-truncated="${e.truncated || e.prefillUnsafe ? '1' : ''}" data-value="${e.secret || e.truncated || e.prefillUnsafe ? '' : esc(e.value)}">Edit</button>
      <button class="btn ghost small" data-eremove="${esc(e.name)}" data-target="${esc(f.target)}" data-file="${esc(f.file)}">Remove</button>
    </span></div>`;
}
function renderEditor() {
  if (!editor) return;
  const block = f => `<div class="file-block">
    <h3>${esc(f.target === 'profile' ? '~/.profile — EnvForge managed block' : '~/.config/environment.d/' + f.file)}
      <span class="pill ${f.exists ? 'ok' : 'warn'}">${f.exists ? 'exists' : 'not created yet'}</span></h3>
    ${f.error ? `<p class="issue">${esc(f.error)}</p>` : ''}
    ${f.entries.length ? f.entries.map(e => entryRow(f, e)).join('')
      : '<p class="muted small">No variables here yet.</p>'}
    ${f.entriesTruncated ? `<p class="muted small">Showing first ${f.entries.length} of ${f.entriesTotal} variables in this file.</p>` : ''}
  </div>`;
  let renderBudget = 1000;
  const cappedBlock = f => {
    const take = Math.max(0, Math.min(f.entries.length, renderBudget));
    renderBudget -= take;
    const view = { ...f, entries: f.entries.slice(0, take) };
    return block(view) + (take < f.entries.length
      ? `<p class="muted small">Rendering capped: ${f.entries.length - take} more variable(s) in this file are not rendered. The audit and editor still cover the listed entries.</p>` : '');
  };
  $('editorFiles').innerHTML = [...editor.files, editor.profile].map(cappedBlock).join('');
  renderAudit();
  $('editorFiles').querySelectorAll('[data-ereveal]').forEach(b =>
    b.addEventListener('click', () => toggleReveal(
      `${b.dataset.target}:${b.dataset.file}:${b.dataset.ereveal}`,
      b.dataset.target, b.dataset.ereveal, b.dataset.file, renderEditor)));
  const prefill = (b, action) => {
    if (($('editName').value.trim() || $('editValue').value) &&
        !window.confirm('Replace the unsaved editor text below with this variable?')) return;
    $('editTarget').value = b.dataset.target;
    if (b.dataset.target === 'environment.d') $('editFile').value = b.dataset.file;
    $('editAction').value = action;
    $('editName').value = b.dataset.eedit || b.dataset.eremove;
    $('editValue').value = action === 'edit' && !b.dataset.secret && !b.dataset.truncated ? (b.dataset.value || '') : '';
    if (action === 'edit' && b.dataset.truncated) {
      $('editMsg').textContent = 'That value cannot be prefilled safely (too long, or it contains line breaks or edge spaces); type the full replacement value.';
    }
    syncEditForm();
    $('editFormTitle').scrollIntoView({ behavior: settings.reducedMotion ? 'auto' : 'smooth' });
    (action === 'remove' ? $('planBtn') : $('editValue')).focus();
  };
  $('editorFiles').querySelectorAll('[data-eedit]').forEach(b =>
    b.addEventListener('click', () => prefill(b, 'edit')));
  $('editorFiles').querySelectorAll('[data-eremove]').forEach(b =>
    b.addEventListener('click', () => prefill(b, 'remove')));
  renderBackups();
}
function renderAudit() {
  const el = $('auditBody');
  if (!el || !editor) return;
  const a = editor.audit;
  if (!a) { el.innerHTML = '<p class="muted">Audit unavailable.</p>'; return; }
  el.innerHTML =
    `<p>${a.secretCount} secret-looking, ${a.emptyCount} empty, and ${a.expandsCount} expanding ` +
    `variable(s) across your user environment files.</p>` +
    (a.issues.length
      ? a.issues.map(i => `<p class="issue">• ${esc(i)}</p>`).join('') +
        (a.issuesTruncated ? '<p class="muted small">Issue list truncated.</p>' : '')
      : '<p>No cross-file conflicts, duplicates, or code-loading names found in the listed entries.</p>');
}
function syncEditForm() {
  const target = $('editTarget').value;
  const action = $('editAction').value;
  $('editFileWrap').style.display = target === 'environment.d' ? '' : 'none';
  $('editValueWrap').style.display = action === 'remove' ? 'none' : '';
  const rawName = $('editName').value.trim();
  const segments = rawName.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const secretSegments = new Set(['TOKEN','SECRET','PASSWORD','PASSWD','PASSPHRASE',
    'KEY','AUTH','CREDENTIAL','CREDENTIALS','SESSION','COOKIE','PRIVATE','CERT',
    'CERTIFICATE','SIGNING','ENCRYPTION','BEARER','OTP','PIN','DSN','WEBHOOK',
    'SALT','SEED','MNEMONIC','PASS','AUTHORIZATION','JWT','HMAC','SIGNATURE','PAT']);
  const fused = rawName.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const secretish = (rawName !== 'PWD' && rawName !== 'OLDPWD' &&
      (segments.some(seg => secretSegments.has(seg)) ||
       /(APIKEY|ACCESSKEY|SECRETKEY|PRIVATEKEY|AUTHTOKEN|ACCESSTOKEN|REFRESHTOKEN|CLIENTSECRET|PASSWORD|PASSPHRASE|CREDENTIAL)/.test(fused))) ||
    /^(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/@\s]*:[^/@\s]+@|Bearer\s+\S{8,}|sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,})/.test($('editValue').value);
  $('editValue').type = secretish ? 'password' : 'text';
}
['editTarget', 'editAction', 'editName', 'editValue'].forEach(id =>
  $(id).addEventListener('input', syncEditForm));

/* ---------- Plan preview modal ---------- */
let modalOpener = null, modalBusy = false;
function openPlan(plan) {
  modalOpener = document.activeElement;
  currentPlan = plan;
  $('modalTitle').textContent = plan.kind === 'restore'
    ? 'Confirm restore' : `Confirm ${plan.action} in ${plan.label}`;
  const before = plan.before.length
    ? plan.before.map(l => `<div class="diff-before">- ${esc(l)}</div>`).join('')
    : '<div class="muted">(nothing — new entry)</div>';
  const after = plan.after.length
    ? plan.after.map(l => `<div class="diff-after">+ ${esc(l)}</div>`).join('')
    : '<div class="muted">(entry removed)</div>';
  $('modalBody').innerHTML =
    `<p>File: <span class="addr">${esc(plan.label)}</span>${plan.createsFile ? ' (will be created)' : ''}</p>
     <div class="diff-box">${before}${after}</div>
     ${plan.warnings.map(w => `<p class="muted small">• ${esc(w)}</p>`).join('')}
     <p class="muted small">A timestamped backup is written before the file is replaced.
       This preview expires in 5 minutes and can be used once.</p>`;
  $('modalWrap').hidden = false;
  $('modalConfirm').focus();
}
async function cancelModal() {
  if (modalBusy) return;
  modalBusy = true;
  try {
    if (currentPlan) { const plan = currentPlan; currentPlan = null; await api.cancelPlan(plan.token); }
  } catch { /* plan expires on its own */ }
  finally { modalBusy = false; }
  $('modalWrap').hidden = true;
  if (modalOpener && modalOpener.focus) modalOpener.focus();
  toast('Cancelled. Nothing was written.');
}
$('modalWrap').addEventListener('click', e => { if (e.target === $('modalWrap')) cancelModal(); });
$('modalWrap').addEventListener('keydown', e => {
  if (e.key !== 'Tab') return;
  const focusables = [$('modalCancel'), $('modalConfirm')];
  const idx = focusables.indexOf(document.activeElement);
  e.preventDefault();
  focusables[(idx + (e.shiftKey ? -1 : 1) + focusables.length) % focusables.length].focus();
});
$('modalCancel').addEventListener('click', cancelModal);
$('modalConfirm').addEventListener('click', async () => {
  if (!currentPlan || modalBusy) return;
  modalBusy = true;
  const plan = currentPlan;
  currentPlan = null;
  $('modalWrap').hidden = true;
  let r;
  try { r = await api.confirmPlan(plan.token); }
  catch { r = null; }
  finally { modalBusy = false; }
  if (r && r.ok) {
    toast(`Done: ${r.action} ${r.name} in ${r.label}${r.backup ? ` · backup ${r.backup}` : ''}`);
    $('editValue').value = '';
    if (r.action === 'import') $('importText').value = '';
    await refresh();
  } else {
    toast(r && r.error ? r.error : 'The change was not written.');
  }
});
let planBusy = false;
$('planBtn').addEventListener('click', async () => {
  if (planBusy) return;
  planBusy = true;
  const req = {
    target: $('editTarget').value,
    file: $('editFile').value.trim(),
    action: $('editAction').value,
    name: $('editName').value.trim(),
    value: $('editValue').value,
  };
  let r;
  try { r = await api.planEdit(req); } catch { r = null; }
  finally { planBusy = false; }
  if (r && r.ok) { $('editMsg').textContent = ''; openPlan(r); }
  else $('editMsg').textContent = r && r.error ? r.error : 'Preview failed.';
});

/* ---------- Bulk import ---------- */
function syncImportForm() {
  $('importFileWrap').style.display =
    $('importTarget').value === 'environment.d' ? '' : 'none';
}
$('importTarget').addEventListener('input', syncImportForm);
$('importBtn').addEventListener('click', async () => {
  if (planBusy) return;
  planBusy = true;
  let r;
  try {
    r = await api.planImport({ target: $('importTarget').value,
      file: $('importFile').value.trim(), text: $('importText').value });
  } catch { r = null; }
  finally { planBusy = false; }
  if (r && r.ok) { $('importMsg').textContent = ''; openPlan(r); }
  else $('importMsg').textContent = r && r.error ? r.error : 'Import preview failed.';
});

/* ---------- PATH cleanup proposal ---------- */
$('cleanPathBtn').addEventListener('click', () => {
  if (!snap) return;
  if (snap.pathValueRedacted || snap.path.rows.some(r => r.entryRedacted)) {
    toast('PATH contains a secret-looking entry, so a cleaned PATH cannot be filled safely. Edit it manually.');
    return;
  }
  if (snap.path.truncated) {
    toast('PATH is too long to clean safely here (analysis is truncated).');
    return;
  }
  const dropRelative = $('cleanDropRelative').checked;
  const dropMissing = $('cleanDropMissing').checked;
  const seen = new Set(), kept = [];
  let removed = 0;
  for (const r of snap.path.rows) {
    const norm = r.normalized;
    if (r.empty || seen.has(norm) ||
        (dropRelative && r.relative) ||
        (dropMissing && r.facts && !r.facts.exists)) { removed++; continue; }
    seen.add(norm); kept.push(r.entry);
  }
  if (!removed) { toast('PATH is already clean under those options; nothing to preview.'); return; }
  if (($('editName').value.trim() || $('editValue').value) &&
      !window.confirm('Replace the unsaved editor text with the cleaned PATH proposal?')) return;
  const inProfile = editor && editor.profile.entries.some(e => e.name === 'PATH');
  const inConf = editor && editor.files.some(f =>
    f.entries.some(e => e.name === 'PATH'));
  $('editTarget').value = 'profile';
  $('editAction').value = inProfile ? 'edit' : 'add';
  $('editName').value = 'PATH';
  $('editValue').value = kept.join(':');
  syncEditForm();
  showView('editor');
  $('editMsg').textContent =
    `Cleaned PATH proposal: ${kept.length} entries kept, ${removed} removed. ` +
    'Check the target and action, then Preview change. Nothing is written yet.' +
    (inConf && !inProfile
      ? ' PATH is also saved in an environment.d file; the preview will warn which assignment may win.'
      : '');
  $('planBtn').focus();
});

/* ---------- Backups ---------- */
function renderBackups() {
  if (!editor) return;
  const list = editor.backups || [];
  $('backupList').innerHTML = list.length ? list.map((b, i) =>
    `<div class="list-row"><span class="grow"><span class="addr">${esc(b.backup)}</span><br>
      <span class="muted small">${esc(b.target === 'profile' ? '~/.profile' : '~/.config/environment.d/' + b.file)}
      · ${b.size} bytes · ${esc(new Date(b.modifiedAt).toLocaleString('en-US'))}</span></span>
      <button class="btn ghost small" data-restore="${i}">Restore…</button></div>`).join('')
    : '<p class="muted">No EnvForge backups yet. One is created before every confirmed edit.</p>';
  $('backupList').querySelectorAll('[data-restore]').forEach(btn =>
    btn.addEventListener('click', async () => {
      if (planBusy) return;
      planBusy = true;
      const b = list[Number(btn.dataset.restore)];
      let r;
      try { r = await api.planRestore({ target: b.target, backup: b.backup }); }
      catch { r = null; }
      finally { planBusy = false; }
      if (r && r.ok) openPlan(r);
      else toast(r && r.error ? r.error : 'Restore preview failed.');
    }));
}
$('backupsRefresh').addEventListener('click', refresh);

/* ---------- Compare PATH ---------- */
function comparePathLocal(aValue, bValue) {
  const norm = e => {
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
  };
  const a = aValue ? aValue.split(':').map(norm) : [];
  const b = bValue ? bValue.split(':').map(norm) : [];
  const first = arr => {
    const map = new Map();
    arr.forEach((x, i) => { if (x && !map.has(x)) map.set(x, i); });
    return map;
  };
  const aFirst = first(a), bFirst = first(b);
  const common = [...aFirst.keys()].filter(x => bFirst.has(x));
  const dup = arr => {
    const seen = new Set(), dups = new Set();
    for (const x of arr) { if (!x) continue; if (seen.has(x)) dups.add(x); seen.add(x); }
    return [...dups];
  };
  return {
    onlyA: [...aFirst.keys()].filter(x => !bFirst.has(x)),
    onlyB: [...bFirst.keys()].filter(x => !aFirst.has(x)),
    common,
    orderChanged: common.filter(x => aFirst.get(x) !== bFirst.get(x)),
    duplicatesA: dup(a), duplicatesB: dup(b),
    countA: a.length, countB: b.length,
  };
}
function cmpList(title, items) {
  const shown = items.slice(0, 512);
  return `<div class="file-block"><h3>${esc(title)} (${items.length})</h3>` +
    (shown.length ? shown.map(x => `<div class="path-entry">${esc(x || '(empty)')}</div>`).join('')
                  : '<p class="muted small">None.</p>') +
    (items.length > shown.length ? `<p class="muted small">List truncated: showing first ${shown.length}.</p>` : '') + '</div>';
}
$('cmpBtn').addEventListener('click', () => {
  if ($('cmpA').value.length > 65536 || $('cmpB').value.length > 65536) {
    $('cmpResult').innerHTML = '<p class="issue">Each PATH value is limited to 65536 characters for comparison.</p>';
    return;
  }
  const r = comparePathLocal($('cmpA').value.replace(/\r?\n$/, ''), $('cmpB').value.replace(/\r?\n$/, ''));
  $('cmpResult').innerHTML =
    `<p>A has ${r.countA} entries, B has ${r.countB}. ${r.common.length} in common.</p>` +
    cmpList('Only in A', r.onlyA) + cmpList('Only in B', r.onlyB) +
    cmpList('In both but at a different position (precedence changed)', r.orderChanged) +
    cmpList('Duplicates in A', r.duplicatesA) + cmpList('Duplicates in B', r.duplicatesB);
});
$('cmpLoadCurrent').addEventListener('click', () => {
  if (!snap) return;
  if (snap.pathValueRedacted) {
    toast('Current PATH contains a secret-looking entry and was redacted, so it cannot be loaded for comparison.');
    return;
  }
  $('cmpA').value = snap.pathValue;
});
$('cmpLoadSaved').addEventListener('click', () => {
  if (!editor) return;
  const all = [...editor.files, editor.profile];
  for (const f of all) {
    const hit = f.entries.find(e => e.name === 'PATH' && !e.secret && !e.expands);
    if (hit && (hit.truncated || hit.prefillUnsafe)) {
      toast('Saved PATH is too long or contains line breaks, so it cannot be loaded exactly.');
      return;
    }
    if (hit) { $('cmpB').value = hit.value; toast(`Loaded PATH from ${f.file}.`); return; }
  }
  toast('No saved PATH found in your user environment files.');
});

/* ---------- systemd comparison ---------- */
let systemdBusy = false;
$('systemdBtn').addEventListener('click', async () => {
  if (systemdBusy) return;
  systemdBusy = true;
  $('systemdBody').innerHTML = '<p class="muted">Loading…</p>';
  let r;
  try { r = await api.systemd(); } catch { r = null; }
  finally { systemdBusy = false; }
  if (!r || !r.available) {
    $('systemdBody').innerHTML = `<p class="issue">${esc(r && r.error ? r.error : 'Unavailable.')}</p>`;
    return;
  }
  const names = (title, list) =>
    `<p><strong>${esc(title)} (${list.length}):</strong> ` +
    `<span class="addr">${esc(list.join(', ') || 'none')}</span></p>`;
  $('systemdBody').innerHTML =
    `<p>${r.variables.length}${r.variablesTotal > r.variables.length ? ` of ${r.variablesTotal}` : ''} variables in the systemd user session ` +
    `(${r.variables.filter(v => v.secret).length} secret among those shown, redacted).</p>` +
    names('Only in systemd session', r.onlySystemd) +
    names('Only in this process', r.onlyProcess) +
    names('Different values', r.differing) +
    (r.truncated ? '<p class="muted small">Name lists truncated at 512 entries.</p>' : '') +
    '<p class="muted small">Only names are compared here; secret values are never shown.</p>';
});

/* ---------- Export / settings / misc ---------- */
let exportBusy = false;
async function doExport(kind) {
  if (exportBusy) return;
  exportBusy = true;
  let r;
  try { r = await api.exportReport(kind); } catch { r = null; }
  finally { exportBusy = false; }
  if (r && r.ok) toast(`Redacted report saved to ${r.filePath}`);
  else if (r && !r.canceled) toast(r.error || 'Export failed.');
}
$('exportText').addEventListener('click', () => doExport('text'));
$('exportJson').addEventListener('click', () => doExport('json'));
$('githubBtn').addEventListener('click', () => api.openGithub());
$('saveSettings').addEventListener('click', async () => {
  let r;
  try {
    r = await api.settingsSet({
      reducedMotion: $('optMotion').checked,
      revealAutoHide: $('optAutoHide').checked,
      showEmpty: $('optShowEmpty').checked,
    });
  } catch { r = null; }
  if (!r || r.ok === false || r.error) {
    $('settingsMsg').textContent = (r && r.error) || 'Settings could not be saved; previous settings kept.';
    applySettings();
    return;
  }
  settings = r;
  applySettings();
  renderVariables();
  $('settingsMsg').textContent = 'Saved.';
});
function applySettings() {
  document.body.classList.toggle('reduced-motion', settings.reducedMotion);
  $('optMotion').checked = settings.reducedMotion;
  $('optAutoHide').checked = settings.revealAutoHide;
  $('optShowEmpty').checked = settings.showEmpty;
}
let refreshSeq = 0;
async function refresh() {
  hideAllRevealed();
  const seq = ++refreshSeq;
  let s, e;
  try { [s, e] = await Promise.all([api.snapshot(), api.editor()]); }
  catch { if (seq === refreshSeq) toast('Reload failed.'); return; }
  if (seq !== refreshSeq) return; // stale refresh must not overwrite newer state
  if (s && !s.error) snap = s; else if (s && s.error) toast(s.error);
  if (e && !e.error) editor = e; else if (e && e.error) toast(e.error);
  renderOverview(); renderVariables(); renderPath(); renderEditor();
}
$('refreshBtn').addEventListener('click', async () => { await refresh(); toast('Environment reloaded.'); });

/* ---------- Guide + boot ---------- */
$('guideBody').innerHTML = (window.ENVFORGE_GUIDE || []).map(([title, body]) =>
  `<div class="guide-item"><h3>${esc(title)}</h3><p>${esc(body)}</p></div>`).join('');
(async () => {
  try { settings = await api.settingsGet(); } catch { /* defaults */ }
  applySettings();
  syncEditForm();
  syncImportForm();
  await refresh();
  showView('overview', false);
})();

/* Back/close law (2026-12-17): report unsaved/running state to the
   main process, which asks Stay/Exit before the window closes. */
window.__arjCloseState = () => {
  const details = [];
  if ($('editName').value.trim() || $('editValue').value)
    details.push('Unsaved environment-variable editor text will be lost. Nothing has been written.');
  if (currentPlan || !$('modalWrap').hidden)
    details.push('A previewed environment change has not been applied; exiting discards that preview and writes nothing.');
  if ($('importText').value.trim())
    details.push('Unsaved import text will be lost. Nothing has been written.');
  if ($('cmpA').value || $('cmpB').value)
    details.push('PATH comparison text will be lost.');
  if ($('optMotion').checked !== !!settings.reducedMotion ||
      $('optAutoHide').checked !== !!settings.revealAutoHide ||
      $('optShowEmpty').checked !== !!settings.showEmpty)
    details.push('Settings changes have not been saved.');
  return { dirty: details.length > 0, running: false, detail: details.join(' ') };
};
