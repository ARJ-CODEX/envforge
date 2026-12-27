'use strict';
/* EnvForge UI smoke stub — A.R.J. Hostile seeded data, fake secrets only.
   Mirrors the real preload bridge shape; records plan confirm/cancel. */
const { contextBridge } = require('electron');
const HOSTILE = '<script>alert(1)</script>';
const snapshot = {
  generatedAt: new Date().toISOString(),
  homeDir: '/home/simuser',
  variableCount: 6, secretCount: 2, emptyCount: 1,
  pathValue: '/usr/local/bin:/usr/bin:/usr/bin:/missing-envforge::relative/bin',
  pathValueRedacted: false, pathSet: true, variablesTruncated: false, variableTotal: 6,
  variables: [
    { name: 'API_TOKEN', secret: true, value: '•••••••• (redacted)', truncated: false, length: 20, empty: false },
    { name: 'EDITOR', secret: false, value: 'nano', truncated: false, length: 4, empty: false },
    { name: 'EMPTY_ONE', secret: false, value: '', truncated: false, length: 0, empty: true },
    { name: 'GREETING', secret: false, value: HOSTILE, truncated: false, length: HOSTILE.length, empty: false },
    { name: 'HOME', secret: false, value: '/home/simuser', truncated: false, length: 13, empty: false },
    { name: 'MY_SECRET', secret: true, value: '•••••••• (redacted)', truncated: false, length: 12, empty: false },
  ],
  path: {
    total: 6, truncated: false, duplicates: 1, missing: 1, empty: 1, relative: 1, issueCount: 4,
    rows: [
      { index: 0, entry: '/usr/local/bin', normalized: '/usr/local/bin', empty: false, relative: false, duplicateOf: null, issues: [], facts: { exists: true, isDir: true, searchable: true, readable: true, executableCount: 42 } },
      { index: 1, entry: '/usr/bin', normalized: '/usr/bin', empty: false, relative: false, duplicateOf: null, issues: [], facts: { exists: true, isDir: true, searchable: true, readable: true, executableCount: 1234 } },
      { index: 2, entry: '/usr/bin', normalized: '/usr/bin', empty: false, relative: false, duplicateOf: 1, issues: ['Duplicate of entry 2'], facts: { exists: true, isDir: true, searchable: true, readable: true, executableCount: 1234 } },
      { index: 3, entry: '/missing-envforge', normalized: '/missing-envforge', empty: false, relative: false, duplicateOf: null, issues: ['Directory does not exist'], facts: { exists: false, isDir: false, searchable: false, readable: false, executableCount: null } },
      { index: 4, entry: '', normalized: '', empty: true, relative: false, duplicateOf: null, issues: ['Empty entry means the current directory (unsafe)'], facts: null },
      { index: 5, entry: 'relative/bin', normalized: 'relative/bin', empty: false, relative: true, duplicateOf: null, issues: ['Relative entry (depends on current directory)'], facts: null },
    ],
  },
};
const editor = {
  audit: { issues: ['PATH is set in 1 environment.d file.'], issuesTruncated: false, secretCount: 1, emptyCount: 0, expandsCount: 0 },
  filesTruncated: false, filesTotal: 2, backupsTruncated: false, backupsTotal: 1,
  files: [
    { target: 'environment.d', file: '10-base.conf', exists: true, error: null, entriesTotal: 3, entriesTruncated: false, entries: [
      { name: 'EDITOR', secret: false, value: 'nano' },
      { name: 'API_TOKEN', secret: true, value: '•••••••• (redacted)' },
      { name: 'PATH', secret: false, value: '/opt/bin:/usr/bin' },
    ] },
    { target: 'environment.d', file: '50-envforge.conf', exists: false, error: null, entriesTotal: 0, entriesTruncated: false, entries: [] },
  ],
  profile: { target: 'profile', file: '.profile', exists: true, error: null, entriesTotal: 1, entriesTruncated: false, entries: [
    { name: 'GREETING', secret: false, value: HOSTILE },
  ] },
  backups: [
    { target: 'environment.d', file: '10-base.conf',
      backup: '10-base.conf.envforge-backup-20261216-120000-000',
      size: 128, modifiedAt: new Date().toISOString() },
  ],
};
let planSeq = 0;
contextBridge.exposeInMainWorld('envForge', {
  snapshot: async () => snapshot,
  editor: async () => editor,
  systemd: async () => ({ ok: false, available: false,
    error: 'The systemd user environment is not available here (no user session, or systemctl is missing).' }),
  reveal: async (source, name) => ({ ok: true, name, value: 'fake-revealed-value' }),
  planEdit: async req => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(req.name || '')) return { ok: false, error: 'Invalid name.' };
    if ((req.value || '').includes('\n')) return { ok: false, error: 'Newlines are not allowed.' };
    return { ok: true, token: 'stub-token-' + (++planSeq), kind: 'edit',
      label: req.target === 'profile' ? '~/.profile' : '~/.config/environment.d/' + req.file,
      action: req.action, name: req.name, secret: false,
      before: [], after: [`${req.name}=${req.value}`],
      warnings: ['Takes effect at next login.'], createsFile: false,
      expiresAt: Date.now() + 300000 };
  },
  planImport: async req => ({ ok: true, token: 'stub-token-' + (++planSeq), kind: 'edit',
    label: req.target === 'profile' ? '~/.profile' : '~/.config/environment.d/' + req.file,
    action: 'import', name: '2 variables', secret: false,
    before: [], after: ['IMPORTED_ONE=1', 'IMPORTED_TWO=2'],
    warnings: ['Import adds 2 new variable(s) and updates 0 existing variable(s) in one change.'],
    createsFile: false, expiresAt: Date.now() + 300000 }),
  planRestore: async req => ({ ok: true, token: 'stub-token-' + (++planSeq), kind: 'restore',
    label: '~/.config/environment.d/10-base.conf', action: 'restore', name: req.backup,
    secret: false, before: ['Current variables: EDITOR'], after: ['Backup variables: EDITOR, PATH'],
    warnings: ['The current file is backed up first.'], createsFile: false,
    expiresAt: Date.now() + 300000 }),
  confirmPlan: async () => ({ ok: true, label: '~/.config/environment.d/50-envforge.conf',
    backup: '50-envforge.conf.envforge-backup-20261216-120001-000', action: 'add', name: 'STUB_VAR' }),
  cancelPlan: async () => ({ ok: true, cancelled: true }),
  settingsGet: async () => ({ reducedMotion: false, revealAutoHide: true, showEmpty: true }),
  settingsSet: async s => s,
  exportReport: async () => ({ ok: false, canceled: true }),
  openGithub: async () => {},
  openLink: async () => ({ ok: true }),
});
