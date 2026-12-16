'use strict';
/* EnvForge main process by A.R.J. Least-privilege IPC, no shell,
   sandboxed renderer, single instance, children killed on quit.
   Secret values cross IPC only for an explicit per-variable reveal. */
const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const fsp = require('fs/promises');
const path = require('path');
const core = require('./core');
const engine = require('./engine');

let win = null;
let settings = core.validateSettings(null);

function settingsPath() { return path.join(app.getPath('userData'), 'settings.json'); }
async function loadSettings() {
  try { settings = core.validateSettings(JSON.parse(await fsp.readFile(settingsPath(), 'utf8'))); }
  catch { settings = core.validateSettings(null); }
  return settings;
}
async function saveSettings(next) {
  settings = core.validateSettings(next);
  await fsp.mkdir(path.dirname(settingsPath()), { recursive: true });
  const tmp = settingsPath() + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(settings, null, 2), { mode: 0o600 });
  await fsp.rename(tmp, settingsPath());
  return settings;
}
const guard = fn => async (_e, input) => {
  try { return await fn(input); }
  catch (e) { return { ok: false, error: String(e && e.message || e).slice(0, 300) }; }
};

function createWindow() {
  win = new BrowserWindow({
    width: 1220, height: 860, minWidth: 380, minHeight: 560,
    backgroundColor: '#0a0a0c', title: 'EnvForge',
    icon: path.join(__dirname, 'icon-512.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.on('closed', () => { win = null; });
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
    ipcMain.handle('ef:plan-restore', guard(input => engine.planRestore(input)));
    ipcMain.handle('ef:confirm-plan', guard(input => engine.confirmPlan(input)));
    ipcMain.handle('ef:cancel-plan', guard(input => engine.cancelPlan(input)));
    ipcMain.handle('ef:settings-get', () => settings);
    ipcMain.handle('ef:settings-set', guard(input => saveSettings(input)));
    ipcMain.handle('ef:export', async (_e, input) => {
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
      await fsp.writeFile(filePath, body, { encoding: 'utf8', mode: 0o600 });
      return { ok: true, filePath };
    });
    ipcMain.handle('ef:open-github', () => shell.openExternal('https://github.com/ARJ-CODEX'));
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
}
app.on('before-quit', () => engine.killAllChildren());
app.on('window-all-closed', () => {
  engine.killAllChildren();
  if (process.platform !== 'darwin') app.quit();
});
