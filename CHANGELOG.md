# Changelog

## 1.0.3 — December 27, 2026

- Bulk import of KEY=VALUE lines into environment.d or the .profile managed block in one previewed, backed-up change; cross-file audit; cleaned-PATH proposal; copy as NAME=value or export line; saved-versus-process difference flags.
- Parser hardening: quoted/continued environment.d values and heredoc or multi-line-string markers in ~/.profile are never mistaken for assignments; shell-word parsing for managed-block exports; comment lines inside the block are preserved; CRLF files keep their line endings.
- Secret masking widened (more token shapes, credential URLs with an empty user, PAT names, secret references); empty secret values preview as empty; PATH entries that look like secrets are redacted.
- A.R.J links (GitHub, apps home, support) in the menu and in a fixed bottom bar above © A.R.J.

## 1.0.2 — December 18, 2026

- Scrollability fix: the navigation drawer now scrolls vertically (`overflow-y: auto`), so all drawer items and the drawer footer stay reachable in short windows and at larger font sizes. Found in the December 18, 2026 scrollability audit.
- Native Linux AppImage and `.deb` rebuilt, unsigned, with SHA256SUMS. Existing settings and user data are preserved.

## 1.0.1 — December 17, 2026

- Back/close law: closing the window now asks Stay/Exit first (Stay is the default), with stronger wording naming anything unsaved or still running (unsaved environment-variable name or value text, or a previewed change that has not been applied). Cleanup runs only after Exit is confirmed, leaving no zombie or orphaned processes.
- Permanent-test audit: environment edits now run one at a time in the main process, and variable/file/backup caps report truncation.
- Internal navigation stays immediate unless unsaved data or a running operation would be affected.
- Guide updated in the app and in GUIDE.md. Native Linux AppImage and `.deb` rebuilt, unsigned, with SHA256SUMS.


- Hardening from the similar-bugs audit: the systemd comparison runs in a detached process group that cannot hang on a grandchild or leave orphans; edits re-check symlinked folders immediately before backup/rename and are verified by full read-back; reveal auto-hide can no longer be raced by double-clicks; export refuses system folders.
- Export now also refuses a symlinked report file pointing into a system folder, and a failed confirmed edit names the backup that was kept.

## 1.0.0

- Initial release — A.R.J: redacted environment viewer, PATH analysis,
  safe environment.d and .profile managed-block editor with preview,
  confirmation, backups and restore, PATH comparison, systemd user
  environment comparison, redacted report export, guide, and settings.
