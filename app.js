'use strict';
/* EnvForge renderer by A.R.J. No Node access; narrow preload bridge only.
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
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (!$('modalWrap').hidden) cancelModal();
    else if (!$('drawer').hidden) closeDrawer();
  }
});

/* ---------- Reveal (explicit, per-variable, auto-hide) ---------- */
const revealInFlight = new Set();
async function toggleReveal(key, source, name, file, rerender) {
  if (revealInFlight.has(key)) return; // double-click must not overwrite the entry/timer
  if (revealed.has(key)) {
    clearTimeout(revealed.get(key).timer);
    revealed.delete(key);
    rerender();
    return;
  }
  revealInFlight.add(key);
  let r;
  try { r = await api.reveal(source, name, file); }
  finally { revealInFlight.delete(key); }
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
  if (p.duplicates) health.push(`${p.duplicates} duplicate PATH entr${p.duplicates === 1 ? 'y' : 'ies'} (highlighted in the PATH view).`);
  if (p.missing) health.push(`${p.missing} PATH director${p.missing === 1 ? 'y does' : 'ies do'} not exist.`);
  if (p.empty) health.push('PATH contains an empty entry, which means the current directory. That is unsafe.');
  if (p.relative) health.push(`${p.relative} relative PATH entr${p.relative === 1 ? 'y depends' : 'ies depend'} on the current directory.`);
  if (snap.emptyCount) health.push(`${snap.emptyCount} variable(s) are set but empty.`);
  $('healthBody').innerHTML = health.length
    ? health.map(h => `<p class="issue">• ${esc(h)}</p>`).join('')
    : '<p>No environment problems found. PATH entries exist, with no duplicates, empty, or relative entries.</p>';
  $('pathSummary').innerHTML =
    `<p>${p.total} entries · ${p.duplicates} duplicates · ${p.missing} missing · ` +
    `${p.empty} empty · ${p.relative} relative</p>` +
    `<p class="addr muted">${esc(snap.pathValue.slice(0, 300))}${snap.pathValue.length > 300 ? '…' : ''}</p>`;
  if (editor) {
    const rows = [...editor.files, editor.profile].map(f =>
      `<div class="list-row"><span class="grow addr">${esc(f.target === 'profile' ? '~/.profile (managed block)' : '~/.config/environment.d/' + f.file)}</span>` +
      `<span class="pill ${f.exists ? 'ok' : 'warn'}">${f.exists ? f.entries.length + ' variables' : 'not created yet'}</span></div>`);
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
  $('varCount').textContent = `${rows.length} of ${snap.variableCount} shown`;
  $('varList').innerHTML = rows.length ? rows.map(v => {
    const key = 'process:' + v.name;
    const shown = revealed.has(key);
    const value = shown ? revealed.get(key).value
      : v.empty ? '(empty)' : v.value + (v.truncated ? ' … (truncated)' : '');
    return `<div class="var-row">
      <span class="var-name">${esc(v.name)}${v.secret ? ' <span class="pill secret">secret</span>' : ''}</span>
      <span class="var-value${v.secret && !shown ? ' secret' : ''}">${esc(value)}</span>
      <span class="row-gap">
        ${v.secret ? `<button class="btn ghost small" data-reveal="${esc(v.name)}">${shown ? 'Hide' : 'Reveal'}</button>` : ''}
        ${!v.secret && !v.empty ? `<button class="btn ghost small" data-copy="${esc(v.name)}">Copy</button>` : ''}
      </span></div>`;
  }).join('') : '<p class="muted">No variables match.</p>';
  $('varList').querySelectorAll('[data-reveal]').forEach(b =>
    b.addEventListener('click', () =>
      toggleReveal('process:' + b.dataset.reveal, 'process', b.dataset.reveal, null, renderVariables)));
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
  $('pathCount').textContent = `${p.total} entries · ${p.issueCount} issues`;
  $('pathList').innerHTML = p.rows.length ? p.rows.map(r => {
    const f = r.facts;
    const facts = r.empty ? 'current directory'
      : !f ? 'not checked (relative)'
      : !f.exists ? 'missing'
      : !f.isDir ? 'not a directory'
      : `${f.executableCount == null ? 'not searchable' : f.executableCount + (f.truncated ? '+' : '') + ' executables'}`;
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
  const value = shown ? revealed.get(key).value : e.value;
  return `<div class="var-row">
    <span class="var-name">${esc(e.name)}${e.secret ? ' <span class="pill secret">secret</span>' : ''}</span>
    <span class="var-value${e.secret && !shown ? ' secret' : ''}">${esc(value)}</span>
    <span class="row-gap">
      ${e.secret ? `<button class="btn ghost small" data-ereveal="${esc(e.name)}" data-target="${esc(f.target)}" data-file="${esc(f.file)}">${shown ? 'Hide' : 'Reveal'}</button>` : ''}
      <button class="btn ghost small" data-eedit="${esc(e.name)}" data-target="${esc(f.target)}" data-file="${esc(f.file)}" data-secret="${e.secret ? '1' : ''}" data-value="${e.secret ? '' : esc(e.value)}">Edit</button>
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
  </div>`;
  $('editorFiles').innerHTML = [...editor.files, editor.profile].map(block).join('');
  $('editorFiles').querySelectorAll('[data-ereveal]').forEach(b =>
    b.addEventListener('click', () => toggleReveal(
      `${b.dataset.target}:${b.dataset.file}:${b.dataset.ereveal}`,
      b.dataset.target, b.dataset.ereveal, b.dataset.file, renderEditor)));
  const prefill = (b, action) => {
    $('editTarget').value = b.dataset.target;
    if (b.dataset.target === 'environment.d') $('editFile').value = b.dataset.file;
    $('editAction').value = action;
    $('editName').value = b.dataset.eedit || b.dataset.eremove;
    $('editValue').value = action === 'edit' && !b.dataset.secret ? (b.dataset.value || '') : '';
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
function syncEditForm() {
  const target = $('editTarget').value;
  const action = $('editAction').value;
  $('editFileWrap').style.display = target === 'environment.d' ? '' : 'none';
  $('editValueWrap').style.display = action === 'remove' ? 'none' : '';
  const name = $('editName').value.trim().toUpperCase();
  const secretish = /(TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|_KEY$|API_?KEY|CREDENTIAL|AUTH)/.test(name);
  $('editValue').type = secretish ? 'password' : 'text';
}
['editTarget', 'editAction', 'editName'].forEach(id =>
  $(id).addEventListener('input', syncEditForm));

/* ---------- Plan preview modal ---------- */
function openPlan(plan) {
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
  if (currentPlan) { await api.cancelPlan(currentPlan.token); currentPlan = null; }
  $('modalWrap').hidden = true;
  toast('Cancelled. Nothing was written.');
}
$('modalCancel').addEventListener('click', cancelModal);
$('modalConfirm').addEventListener('click', async () => {
  if (!currentPlan) return;
  const plan = currentPlan;
  currentPlan = null;
  $('modalWrap').hidden = true;
  const r = await api.confirmPlan(plan.token);
  if (r && r.ok) {
    toast(`Done: ${r.action} ${r.name} in ${r.label}${r.backup ? ` · backup ${r.backup}` : ''}`);
    $('editValue').value = '';
    await refresh();
  } else {
    toast(r && r.error ? r.error : 'The change was not written.');
  }
});
$('planBtn').addEventListener('click', async () => {
  const req = {
    target: $('editTarget').value,
    file: $('editFile').value.trim(),
    action: $('editAction').value,
    name: $('editName').value.trim(),
    value: $('editValue').value,
  };
  const r = await api.planEdit(req);
  if (r && r.ok) { $('editMsg').textContent = ''; openPlan(r); }
  else $('editMsg').textContent = r && r.error ? r.error : 'Preview failed.';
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
      const b = list[Number(btn.dataset.restore)];
      const r = await api.planRestore({ target: b.target, backup: b.backup });
      if (r && r.ok) openPlan(r);
      else toast(r && r.error ? r.error : 'Restore preview failed.');
    }));
}
$('backupsRefresh').addEventListener('click', refresh);

/* ---------- Compare PATH ---------- */
function comparePathLocal(aValue, bValue) {
  const norm = e => e.length > 1 ? e.replace(/\/+$/, '') : e;
  const a = aValue ? aValue.split(':').map(norm) : [];
  const b = bValue ? bValue.split(':').map(norm) : [];
  const aSet = new Set(a.filter(Boolean)), bSet = new Set(b.filter(Boolean));
  const common = [...aSet].filter(x => bSet.has(x));
  return {
    onlyA: [...aSet].filter(x => !bSet.has(x)),
    onlyB: [...bSet].filter(x => !aSet.has(x)),
    common,
    orderChanged: common.filter(x => a.indexOf(x) !== b.indexOf(x)),
    duplicatesA: [...new Set(a.filter((x, i) => x && a.indexOf(x) !== i))],
    duplicatesB: [...new Set(b.filter((x, i) => x && b.indexOf(x) !== i))],
    countA: a.length, countB: b.length,
  };
}
function cmpList(title, items) {
  return `<div class="file-block"><h3>${esc(title)} (${items.length})</h3>` +
    (items.length ? items.map(x => `<div class="path-entry">${esc(x)}</div>`).join('')
                  : '<p class="muted small">None.</p>') + '</div>';
}
$('cmpBtn').addEventListener('click', () => {
  const r = comparePathLocal($('cmpA').value.trim(), $('cmpB').value.trim());
  $('cmpResult').innerHTML =
    `<p>A has ${r.countA} entries, B has ${r.countB}. ${r.common.length} in common.</p>` +
    cmpList('Only in A', r.onlyA) + cmpList('Only in B', r.onlyB) +
    cmpList('In both but at a different position (precedence changed)', r.orderChanged) +
    cmpList('Duplicates in A', r.duplicatesA) + cmpList('Duplicates in B', r.duplicatesB);
});
$('cmpLoadCurrent').addEventListener('click', () => {
  if (snap) $('cmpA').value = snap.pathValue;
});
$('cmpLoadSaved').addEventListener('click', () => {
  if (!editor) return;
  const all = [...editor.files, editor.profile];
  for (const f of all) {
    const hit = f.entries.find(e => e.name === 'PATH' && !e.secret);
    if (hit) { $('cmpB').value = hit.value; toast(`Loaded PATH from ${f.file}.`); return; }
  }
  toast('No saved PATH found in your user environment files.');
});

/* ---------- systemd comparison ---------- */
$('systemdBtn').addEventListener('click', async () => {
  $('systemdBody').innerHTML = '<p class="muted">Loading…</p>';
  const r = await api.systemd();
  if (!r || !r.available) {
    $('systemdBody').innerHTML = `<p class="issue">${esc(r && r.error ? r.error : 'Unavailable.')}</p>`;
    return;
  }
  const names = (title, list) =>
    `<p><strong>${esc(title)} (${list.length}):</strong> ` +
    `<span class="addr">${esc(list.join(', ') || 'none')}</span></p>`;
  $('systemdBody').innerHTML =
    `<p>${r.variables.length} variables in the systemd user session ` +
    `(${r.variables.filter(v => v.secret).length} secret, redacted).</p>` +
    names('Only in systemd session', r.onlySystemd) +
    names('Only in this process', r.onlyProcess) +
    names('Different values', r.differing) +
    '<p class="muted small">Only names are compared here; secret values are never shown.</p>';
});

/* ---------- Export / settings / misc ---------- */
async function doExport(kind) {
  const r = await api.exportReport(kind);
  if (r && r.ok) toast(`Redacted report saved to ${r.filePath}`);
  else if (r && !r.canceled) toast(r.error || 'Export failed.');
}
$('exportText').addEventListener('click', () => doExport('text'));
$('exportJson').addEventListener('click', () => doExport('json'));
$('githubBtn').addEventListener('click', () => api.openGithub());
$('saveSettings').addEventListener('click', async () => {
  settings = await api.settingsSet({
    reducedMotion: $('optMotion').checked,
    revealAutoHide: $('optAutoHide').checked,
    showEmpty: $('optShowEmpty').checked,
  });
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
async function refresh() {
  hideAllRevealed();
  const [s, e] = await Promise.all([api.snapshot(), api.editor()]);
  if (s && !s.error) snap = s;
  if (e && !e.error) editor = e;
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
  if ($('optMotion').checked !== !!settings.reducedMotion ||
      $('optAutoHide').checked !== !!settings.revealAutoHide ||
      $('optShowEmpty').checked !== !!settings.showEmpty)
    details.push('Settings changes have not been saved.');
  return { dirty: details.length > 0, running: false, detail: details.join(' ') };
};
