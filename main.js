'use strict';
/* EnvForge main process — A.R.J. Least-privilege IPC, no shell,
   sandboxed renderer, single instance, children killed on quit.
   Secret values cross IPC only for an explicit per-variable reveal. */
const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const fsp = require('fs/promises');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const path = require('path');
const core = require('./core');
const engine = require('./engine');

let win = null;
let settings = core.validateSettings(null);

function settingsPath() { return path.join(app.getPath('userData'), 'settings.json'); }
async function loadSettings() {
  try {
    const st = await fsp.stat(settingsPath());
    if (!st.isFile() || st.size > 65536) throw new Error('settings too large');
    settings = core.validateSettings(JSON.parse(await fsp.readFile(settingsPath(), 'utf8')));
  } catch { settings = core.validateSettings(null); }
  return settings;
}
let settingsQueue = Promise.resolve();
function saveSettings(next) {
  const run = settingsQueue.then(async () => {
    const validated = core.validateSettings(next);
    await fsp.mkdir(path.dirname(settingsPath()), { recursive: true });
    const body = JSON.stringify(validated, null, 2);
    const tmp = settingsPath() + '.tmp-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(16).slice(2);
    try {
      await fsp.writeFile(tmp, body, { mode: 0o600, flag: 'wx' });
      await fsp.rename(tmp, settingsPath());
    } catch (e) { await fsp.unlink(tmp).catch(() => {}); throw e; }
    const back = await fsp.readFile(settingsPath(), 'utf8');
    if (back !== body) throw new Error('Settings read-back verification failed; previous settings kept.');
    settings = validated; // commit only after verified write
    return settings;
  });
  settingsQueue = run.catch(() => {});
  return run;
}
function senderOk(event) {
  try {
    if (!win || win.isDestroyed() || event.sender !== win.webContents) return false;
    const frame = event.senderFrame;
    if (!frame) return false;
    return frame.url === pathToFileURL(path.join(__dirname, 'index.html')).href;
  } catch { return false; }
}
const guard = fn => async (event, input) => {
  if (!senderOk(event)) return { ok: false, error: 'Refused: unexpected sender.' };
  try { return await fn(input); }
  catch (e) { return { ok: false, error: String(e && e.message || e).slice(0, 300) }; }
};


/* Export guard: resolve the dialog path and realpath its parent folder,
   so ".." segments or a symlinked folder cannot redirect a report into
   /proc, /sys, or /dev. Legitimate symlinks elsewhere still work. */
async function forbiddenExportPath(filePath) {
  const resolved = path.resolve(String(filePath || ''));
  if (core.isForbiddenSystemPath(resolved)) return true;
  try {
    const realDir = await fsp.realpath(path.dirname(resolved));
    if (core.isForbiddenSystemPath(path.join(realDir, path.basename(resolved)))) return true;
    // The final component may itself be a symlink: realpath it too, so a
    // link into /proc, /sys, or /dev cannot bypass the parent check.
    // A dangling symlink fails realpath and is refused (fail-closed).
    try {
      const lst = await fsp.lstat(resolved);
      if (lst.isSymbolicLink()) {
        return core.isForbiddenSystemPath(await fsp.realpath(resolved));
      }
    } catch (e) { if (!e || e.code !== 'ENOENT') return true; }
    return false;
  } catch { return true; }
}
async function writeExportVerified(filePath, body) {
  if (await forbiddenExportPath(filePath)) {
    return { ok: false, error: 'Refusing to export into a system folder (/proc, /sys, or /dev). Choose a normal folder.' };
  }
  try {
    const lst = await fsp.lstat(filePath);
    if (lst.isSymbolicLink()) {
      return { ok: false, error: 'Refusing to export through a symlinked file. Choose the real file or a new name.' };
    }
    if (!lst.isFile()) return { ok: false, error: 'Export target is not a regular file.' };
  } catch (e) { if (!e || e.code !== 'ENOENT') return { ok: false, error: 'Export target could not be checked.' }; }
  const dir = path.dirname(path.resolve(filePath));
  const tmp = path.join(dir, `.envforge-export-${crypto.randomBytes(8).toString('hex')}`);
  try {
    const fh = await fsp.open(tmp, 'wx', 0o600);
    try { await fh.writeFile(body, 'utf8'); await fh.sync(); }
    finally { await fh.close(); }
    await fsp.rename(tmp, filePath);
  } catch (e) {
    await fsp.unlink(tmp).catch(() => {});
    return { ok: false, error: `Export could not be written (${e.code || e.message}).` };
  }
  const back = await fsp.readFile(filePath, 'utf8');
  if (back !== body) return { ok: false, error: 'Export read-back verification failed: the file on disk does not match the report. Nothing was trusted.' };
  return { ok: true, filePath };
}

/* ---------- Back/close law (2026-12-17) ----------
   Closing the window from the root screen always asks Stay/Exit first
   (Stay is the default). Unsaved data or a running operation gets
   stronger wording naming exactly what would be lost or stopped.
   Cleanup (child processes, timers, auto-revert/restore) runs only
   after Exit is confirmed, so a confirmed exit leaves no zombie or
   orphaned processes behind. Internal navigation stays immediate
   unless unsaved data or a running operation is involved. */
let arjAllowClose = false;
let arjClosePromptOpen = false;
const arjMainCloseState = () => engine.isMutating()
  ? { running: true, detail: 'An environment change is being written right now; exiting may interrupt it. Its backup is written first.' }
  : null;
const arjCleanupBeforeExit = () => { engine.killAllChildren(); };
async function arjRendererCloseState(target) {
  try {
    if (!target || target.isDestroyed() || target.webContents.isDestroyed()) return null;
    return await Promise.race([
      target.webContents.executeJavaScript(
        'window.__arjCloseState ? window.__arjCloseState() : null'),
      new Promise(resolve => setTimeout(() => resolve(null), 1500)),
    ]);
  } catch { return null; }
}
function installCloseGuard(target) {
  target.on('close', event => {
    if (arjAllowClose) return;
    event.preventDefault();
    if (arjClosePromptOpen) return;
    arjClosePromptOpen = true;
    void (async () => {
      try {
        const states = [await arjRendererCloseState(target)];
        try { states.push(arjMainCloseState ? arjMainCloseState() : null); } catch {}
        const details = [];
        let dirty = false;
        let running = false;
        for (const state of states) {
          if (!state || typeof state !== 'object') continue;
          if (state.dirty) dirty = true;
          if (state.running) running = true;
          if (typeof state.detail === 'string' && state.detail.trim() &&
              !details.includes(state.detail.trim())) details.push(state.detail.trim());
        }
        const atRisk = dirty || running || details.length > 0;
        const { response } = await dialog.showMessageBox(target, {
          type: atRisk ? 'warning' : 'question',
          title: 'Exit EnvForge?',
          message: atRisk
            ? 'Exit EnvForge and discard or stop what is in progress?'
            : 'Exit EnvForge?',
          detail: details.length ? details.join('\n\n')
            : 'Choose Stay to keep using EnvForge, or Exit to close it.',
          buttons: ['Stay', 'Exit'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        });
        if (response !== 1) return;
        try { await arjCleanupBeforeExit(); } catch {}
        arjAllowClose = true;
        if (!target.isDestroyed()) target.close();
      } finally {
        arjClosePromptOpen = false;
      }
    })();
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1220, height: 860, minWidth: 380, minHeight: 560,
    backgroundColor: '#0a0a0c', title: 'EnvForge',
    icon: path.join(__dirname, 'icon-512.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.removeMenu();
  win.webContents.session.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  win.webContents.session.setPermissionCheckHandler(() => false);
  win.webContents.on('will-attach-webview', e => e.preventDefault());
  win.loadFile(path.join(__dirname, 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.on('closed', () => { win = null; });
  installCloseGuard(win);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(async () => {
    await loadSettings();
    ipcMain.handle('ef:snapshot', guard(() => engine.snapshot()));
    ipcMain.handle('ef:editor', guard(() => engine.listEditor()));
    ipcMain.handle('ef:systemd', guard(() => engine.systemdEnvironment()));
    ipcMain.handle('ef:reveal', guard(input => engine.reveal(input)));
    ipcMain.handle('ef:plan-edit', guard(input => engine.planEdit(input)));
    ipcMain.handle('ef:plan-import', guard(input => engine.planImport(input)));
    ipcMain.handle('ef:plan-restore', guard(input => engine.planRestore(input)));
    ipcMain.handle('ef:confirm-plan', guard(input => engine.confirmPlan(input)));
    ipcMain.handle('ef:cancel-plan', guard(input => engine.cancelPlan(input)));
    ipcMain.handle('ef:settings-get', guard(() => settings));
    ipcMain.handle('ef:settings-set', guard(input => saveSettings(input)));
    ipcMain.handle('ef:export', guard(async input => {
      const kind = input && input.kind;
      if (!['json', 'text'].includes(kind)) return { ok: false, error: 'Invalid export type.' };
      // Generated in the main process from fresh data, always redacted,
      // never from renderer-supplied content.
      const report = await engine.buildExport();
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: 'Export EnvForge redacted report',
        defaultPath: kind === 'json' ? 'envforge-report.json' : 'envforge-report.txt',
        filters: [{ name: kind === 'json' ? 'JSON' : 'Text', extensions: [kind === 'json' ? 'json' : 'txt'] }],
      });
      if (canceled || !filePath) return { ok: false, canceled: true };
      const body = kind === 'json' ? JSON.stringify(report, null, 2) + '\n' : core.buildReportText(report);
      return writeExportVerified(filePath, body);
    }));
    ipcMain.handle('ef:open-github', guard(() => shell.openExternal('https://github.com/ARJ-CODEX')));
    ipcMain.handle('ef:open-link', guard(input => {
      const url = input && input.url;
      if (!['https://github.com/ARJ-CODEX', 'https://arj-apps.pages.dev',
            'https://arj-donate.pages.dev'].includes(url)) {
        return { ok: false, error: 'Refused: link is not on the allowlist.' };
      }
      return shell.openExternal(url).then(() => ({ ok: true }));
    }));
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
}
app.on('before-quit', () => engine.killAllChildren());
app.on('window-all-closed', () => {
  engine.killAllChildren();
  if (process.platform !== 'darwin') app.quit();
});
