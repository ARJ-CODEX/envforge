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
