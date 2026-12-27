'use strict';
/* EnvForge in-app guide — A.R.J. Mirrors GUIDE.md. */
window.ENVFORGE_GUIDE = [
  [
    "Install and start",
    "AppImage: make the file executable (chmod +x EnvForge-1.0.3-linux-x86_64.AppImage), then run it. Debian package: sudo apt install ./EnvForge-1.0.3-linux-amd64.deb, then launch EnvForge from the applications menu. Verify downloads with sha256sum -c SHA256SUMS before installing. Packages are unsigned; the checksums are the integrity check."
  ],
  [
    "Overview",
    "Counts of variables, secrets, and PATH entries, environment health warnings (duplicate, missing, empty, or relative PATH entries), PATH and user-file summaries, redacted report export, and an on-demand comparison with the systemd user session environment. Nothing runs until you press Load for the systemd comparison."
  ],
  [
    "Variables and secret redaction",
    "Every variable in the current process, searchable by name or visible value, filterable to secrets, non-secrets, or empty values. Names that look like secrets (TOKEN, KEY, SECRET, PASSWORD, PASS, PASSPHRASE, AUTH, AUTHORIZATION, CREDENTIAL, SESSION, COOKIE, PRIVATE, and similar), values with credentials embedded in a URL, and values that look like known access tokens are redacted by default. Reveal shows exactly one value, only after you click Reveal for that variable; it hides again after 30 seconds (configurable) and whenever you refresh. Secret values are never searched, copied, or exported."
  ],
  [
    "PATH analysis",
    "PATH split into entries in precedence order. Each entry is checked for existence, directory and search permission, the number of executable programs inside, duplicates (highlighted), empty entries (which mean the current directory and are unsafe), relative entries, and world-writable directories."
  ],
  [
    "Editor: environment.d and .profile",
    "Add, edit, or remove variables in ~/.config/environment.d/*.conf (read by the systemd user session at login) or in the EnvForge managed block of ~/.profile (read by new login shells). Untouched lines and everything outside the managed block are preserved exactly. Every change shows an exact preview, requires confirmation, writes a timestamped owner-only backup first, and replaces the file atomically. If the file changed since the preview, nothing is written. Cancel discards the preview. Symlinked files or directories are refused. Assignments inside quoted or continued environment.d values, and block markers quoted inside a heredoc or multi-line string in ~/.profile, are never mistaken for real assignments; a file that ends inside a quote, heredoc, or continuation refuses new entries instead of guessing. Comment lines inside the managed block are preserved."
  ],
  [
    "Validation and injection safety",
    "Names must be letters, digits, and underscores, not starting with a digit. Values must not contain newlines or control characters. environment.d values must not contain $ or backticks because systemd would expand them; .profile values are single-quoted, so $, backticks, and command-substitution syntax are inert literal text. EnvForge never executes shell commands from these files. Code-loading names such as LD_PRELOAD, LD_LIBRARY_PATH, NODE_OPTIONS, and BASH_ENV are refused; names that affect program lookup or login identity (PATH, HOME, SHELL, and similar) warn in the preview. If the same variable is also set in another environment.d file or outside the managed block in ~/.profile, the preview warns which assignment may win."
  ],
  [
    "Import, audit, and PATH cleanup",
    "Import pastes KEY=VALUE lines (optional export prefix, # comments, single or double quotes, quoted values may span lines) into one target file: existing names are updated, new names are added, all in one previewed change with one backup. Duplicates inside the paste, code-loading names, and unparsable lines refuse the whole import; the limit is 200 variables. The cross-file audit lists duplicates inside a file, the same name in several environment.d files (the lexicographically latest file wins at login), names set in both environment.d and the .profile block, code-loading names already present, empty values, and values that expand a $ reference at login. Editor entries also show when a saved value differs from the current process or is not in it. In the PATH view, Preview cleaned PATH fills the editor form with a proposal that drops empty and duplicate entries (and, only if you tick them, relative entries and missing directories); nothing is written until you preview and confirm in the editor. Non-secret variables can be copied as NAME=value or as a quoted export line; secret, empty, and truncated values are never copied."
  ],
  [
    "Compare PATH entries",
    "Paste two PATH values, or load the current PATH and a PATH saved in your user environment files. The comparison lists entries only in A, only in B, entries whose position changed (precedence), and duplicates in each."
  ],
  [
    "Backups and restore",
    "Before every confirmed edit or restore, a timestamped backup (name.envforge-backup-YYYYMMDD-HHMMSS-mmm-xxxxxx) is saved next to the original with owner-only permissions. The Backups view lists them; restoring previews first and backs up the current file, so a restore can itself be undone."
  ],
  [
    "Export",
    "Text or JSON report generated in the main process from fresh data. Secret values are always redacted in exports, even if revealed on screen. The export file is written owner-only."
  ],
  [
    "When changes take effect",
    "environment.d changes apply at next login to the systemd user session and programs it starts. .profile changes apply to new login shells. Already-running programs, including EnvForge itself, keep the environment they started with; use Refresh after restarting EnvForge to see new values."
  ],
  [
    "Settings and accessibility",
    "Reduced motion, reveal auto-hide, and empty-variable visibility, stored only on this device. Navigation is via the hamburger menu with Back and Close. All controls are keyboard reachable with visible focus, type is sized for readability, and the system reduced-motion preference is respected."
  ],
  [
    "Data safety",
    "EnvForge works fully offline and sends no data over the network. It reads the current process environment, your user environment files, and PATH directories. The only child process it can start is a fixed-argument systemctl --user show-environment when you press Load; it is time-bounded and terminated on quit. No administrator rights are requested, no shell is used, and no zombie or orphaned processes remain after closing."
  ],
  [
    "Pro and sponsorship",
    "Planned architecture only in this release: no checkout, no wallet address, and no paid feature is required. Official details will be published under A.R.J when available."
  ],
  [
    "Troubleshooting",
    "A variable you edited does not change in running programs: that is expected; log in again or start a new login shell. Edit refused for a symlinked file: replace the symlink with a regular file, or edit its target in a text editor. Preview expired: previews last 5 minutes and work once; preview again. systemd comparison unavailable: there is no systemd user session in this environment. Value refused for $ in environment.d: use the .profile target for literal $ values."
  ],
  [
    "Contributors",
    "Verified bug reporters may opt in to be credited by name and GitHub profile as development contributors. A.R.J remains the owner. No credit is added without verification and explicit consent."
  ],
  [
    "License",
    "Proprietary A.R.J License. See the LICENSE file in the repository."
  ],
  [
    "Closing the app",
    "Closing EnvForge always asks first: choose Stay to keep using the app, or Exit to close it. If something could be lost or interrupted — for example unsaved environment-variable name or value text, or a previewed change that has not been applied — the dialog says exactly what will happen before you decide. Stay is the safe default. Cleanup runs only after you confirm Exit, so no helper processes, timers, or half-finished operations are left behind. Moving between views inside the app stays immediate unless unsaved data or a running operation would be affected."
  ],
];
