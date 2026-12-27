# EnvForge

FORGE brand. Owner and author: A.R.J. Official GitHub: https://github.com/ARJ-CODEX — repository: https://github.com/ARJ-CODEX/envforge

Environment variable viewer and safe user-environment editor for Ubuntu — A.R.J.

EnvForge shows the current process environment with secret values redacted by
default, analyzes PATH entry by entry (existence, search permission, executable
count, duplicates, empty and relative entries), and edits user environment
files — `~/.config/environment.d/*.conf` and a managed block in `~/.profile` —
with an exact preview, explicit confirmation, a timestamped backup, and an
atomic replace. It compares PATH values, lists and restores its own backups,
compares against the systemd user session environment, and exports always-
redacted reports. It works fully offline, requests no administrator rights,
and never executes shell commands.

## Features

- Variables view: search and filters; secret names (TOKEN, KEY, SECRET,
  PASSWORD, and similar) and credential-bearing URLs redacted by default;
  per-variable explicit Reveal with auto-hide; secrets never exported.
- PATH analysis: precedence order, duplicate highlighting, missing, empty
  (current directory), relative, and world-writable warnings, executable
  counts per directory.
- Editor: add, edit, and remove in `environment.d/*.conf` and the
  `~/.profile` managed block, preserving untouched content exactly.
  Two-phase plan-token flow: preview, confirm or cancel, backup, atomic
  write, stale-file detection, symlink refusal, strict name/value
  validation, injection rejection, code-loading names refused.
- Bulk import: paste KEY=VALUE lines into one target file in a single
  previewed, backed-up change (200-variable cap; duplicates in the paste
  and code-loading names refuse the whole import).
- Cross-file audit: duplicates in a file, the same name across
  environment.d files with the login winner, environment.d versus
  .profile conflicts, code-loading names already present, empty and
  expanding values; editor entries flag values that differ from the
  current process.
- PATH cleanup proposal: drop empty/duplicate entries (relative and
  missing only on request) into the editor form for preview/confirm.
- Compare: PATH A versus B, including precedence changes and duplicates.
- Backups: list and restore timestamped owner-only backups; restores also
  preview and back up first.
- systemd user environment comparison (on demand, names only for secrets).
- Redacted text/JSON report export, in-app guide, reduced-motion support,
  hamburger navigation with Back and Close.

## Install

- AppImage: `chmod +x EnvForge-1.0.3-linux-x86_64.AppImage`, then run it.
- Debian package: `sudo apt install ./EnvForge-1.0.3-linux-amd64.deb`.

Verify downloads first with `sha256sum -c SHA256SUMS`. Packages are
unsigned; the checksums are the integrity check. See `GUIDE.md` for the full
user guide and `RELEASE_NOTES.md` for this release.

## Development

- `npm test` — unit tests (redaction, PATH, parsing, hostile input).
- `npm run simulate` — seeded fake-home simulation (edit, backup, restore,
  cancel, symlink refusal, secret leakage checks).
- `npm run bench` — JavaScript versus Rust benchmark (see
  `docs/RUST_ASSESSMENT.md`).
- `npm run dist:linux` — build AppImage and deb.

## License

Proprietary A.R.J License. See `LICENSE`. Copyright (c) A.R.J.

## Download

EnvForge 1.0.3 for Linux x86-64 (AppImage and `.deb`, unsigned) is published under
A.R.J at https://github.com/ARJ-CODEX/envforge/releases — download the
`EnvForge-1.0.3-linux-x86_64.AppImage` or `EnvForge-1.0.3-linux-amd64.deb` asset
and verify it against the release `SHA256SUMS` file before running.

## Closing the app

Closing the EnvForge window always asks first: choose **Stay** to keep using
the app, or **Exit** to close it. Stay is the safe default. If unsaved data
or a running operation could be affected, the dialog says exactly what will
happen before you decide, and cleanup runs only after you confirm Exit, so
no helper processes or timers are left behind.
