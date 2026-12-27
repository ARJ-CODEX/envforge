# EnvForge 1.0.3 — Release Notes

Release date: December 27, 2026
Owner and author: A.R.J

Bulk import, cross-file audit, cleaned-PATH proposal, and copy formats,
with deeper parser and secret-masking hardening: quoted or continued
environment.d values and heredoc-quoted profile markers are never
mistaken for assignments, previews match the written lines (secret
values redacted, empty values shown empty), and every change still
previews first, backs up, and writes atomically. A.R.J links appear in
the menu and in a fixed bottom bar above © A.R.J.

Assets: `EnvForge-1.0.3-linux-x86_64.AppImage`, `EnvForge-1.0.3-linux-amd64.deb`, and `SHA256SUMS`. Builds are
**unsigned**; verify the checksums before running. Existing settings
and user data are preserved.

---

# EnvForge 1.0.2 — Release Notes

Release date: December 18, 2026
Owner and author: A.R.J

Scrollability fix: the navigation drawer now scrolls vertically
(`overflow-y: auto`), so all drawer items and the drawer footer stay
reachable in short windows and at larger font sizes. Found in the
December 18, 2026 scrollability audit. No other behaviour changes.

Assets: `EnvForge-1.0.2-linux-x86_64.AppImage`, `EnvForge-1.0.2-linux-amd64.deb`, and `SHA256SUMS`. Builds are
**unsigned**; verify the checksums before running. Existing settings
and user data are preserved.

---

# EnvForge 1.0.1 — Release Notes

Release date: December 17, 2026

Permanent-test audit: environment edits now run one at a time in the main process, and variable/file/backup caps report truncation.
Owner and author: A.R.J

Back/close law update: closing the window now asks Stay/Exit first (Stay is the default), with stronger wording naming anything unsaved or still running (unsaved environment-variable name or value text, or a previewed change that has not been applied). Cleanup runs only after Exit is confirmed, so no zombie or orphaned processes are left behind. Internal navigation stays immediate unless unsaved data or a running operation would be affected.

Assets: `EnvForge-1.0.1-linux-x86_64.AppImage`, `EnvForge-1.0.1-linux-amd64.deb`, and `SHA256SUMS`. Builds are **unsigned**; verify the checksums before running. Existing settings and user data are preserved.

Hardening from the similar-bugs audit: the systemd comparison runs in a detached process group that cannot hang on a grandchild or leave orphans; edits re-check symlinked folders immediately before backup/rename and are verified by full read-back; reveal auto-hide can no longer be raced by double-clicks; export refuses system folders.
Export now also refuses a symlinked report file pointing into a system folder, and a failed confirmed edit names the backup that was kept.
---

# EnvForge 1.0.0 Release Notes

Owner: A.R.J. Linux (Ubuntu), x86_64.

## Highlights

- Current process environment viewer with search and filters. Secret-looking
  names and credential-bearing URLs are redacted by default; Reveal is
  per-variable, explicit, and auto-hides. Secrets are never exported.
- PATH analysis: existence, directory and search permission, executable
  counts, duplicate highlighting, empty/relative/world-writable warnings.
- Safe user environment editor for `~/.config/environment.d/*.conf` and the
  EnvForge managed block in `~/.profile`: exact preview, one-time plan
  token, confirmation, timestamped owner-only backup, atomic replace,
  stale-file detection, symlink refusal, strict validation, injection
  rejection, and refusal of code-loading names such as LD_PRELOAD.
- PATH comparison (only-in-A/B, precedence changes, duplicates), backup
  listing and restore with preview, systemd user environment comparison,
  and always-redacted text/JSON report export.
- Fully offline. Sandboxed renderer, context isolation, validated IPC, no
  shell, single instance, no leftover child processes. FORGE glossy black,
  gold, and red identity with animations and reduced-motion support.

## Artifacts

- `EnvForge-1.0.0-linux-x86_64.AppImage`
- `EnvForge-1.0.0-linux-amd64.deb`
- `SHA256SUMS.txt` — verify with `sha256sum -c SHA256SUMS.txt`.

Packages are unsigned. The checksums are the integrity check; do not trust
copies whose hashes differ.

## Known limits

- Edits take effect at next login (environment.d) or in new login shells
  (.profile); running programs keep their starting environment.
- Symlinked environment files are refused rather than followed.
- environment.d values containing `$` are refused because systemd would
  expand them; use the .profile target for literal `$` values.
- The systemd comparison needs a systemd user session; where none exists,
  EnvForge says so plainly.
- Pro and sponsorship are planned architecture only: no checkout and no
  wallet address in this release.
