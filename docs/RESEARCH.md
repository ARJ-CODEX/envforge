# Research Notes — EnvForge

Owner: A.R.J. Sources and standards consulted before building, and the
decisions they produced. No external text or code was copied.

## Platform behavior

- systemd `environment.d`: files in `~/.config/environment.d/*.conf` are
  read by the systemd user manager at login; `KEY=VALUE` lines, `#`
  comments, optional quoting, and `$VAR`/`${VAR}` substitution. Decision:
  reject `$` and backticks in values written there rather than guessing an
  escape, and tell the user to use the .profile target for literal `$`.
- POSIX shell startup: `~/.profile` is read by login shells. Decision:
  manage only a clearly marked block, single-quote values so `$`, backticks,
  and command-substitution syntax are inert, and preserve everything else
  byte-for-byte.
- PATH semantics: colon-separated, earlier entries win, an empty entry
  means the current directory, relative entries depend on the working
  directory. Decision: flag empty, relative, duplicate, missing,
  non-directory, unsearchable, and world-writable entries.
- `systemctl --user show-environment` prints the user manager environment
  as `KEY=VALUE` lines and fails without a user session. Decision: run it
  only on demand with fixed arguments via execFile, a timeout, and an
  honest unavailable state.

## Security decisions

- Redaction is name-based (segment matching for TOKEN, KEY, SECRET,
  PASSWORD, AUTH, CREDENTIAL, SESSION, COOKIE, PRIVATE, and similar, plus
  fused forms like APIKEY) and value-based for URLs with embedded
  credentials. PWD is not treated as a secret. Reveal is one variable at a
  time, only on explicit click, with auto-hide; exports are generated in
  the main process and always redacted.
- Edits are two-phase with a one-time, expiring plan token bound to the
  original file hash. Confirm re-reads the file, refuses if it changed,
  writes a timestamped owner-only backup, then atomically replaces the
  file. Cancel discards the plan. Symlinked files or directory components
  below home are refused (fail-closed).
- Newlines and control characters in values are rejected (the classic
  assignment-injection vector). Code-loading names (LD_PRELOAD, LD_AUDIT,
  DYLD_INSERT_LIBRARIES, NODE_OPTIONS, BASH_ENV, and similar) are refused
  in the GUI; lookup-affecting names warn in the preview.
- Renderer is sandboxed with context isolation and CSP `connect-src
  'none'`; IPC inputs are validated in the main process; no shell is used
  anywhere; the single child process is tracked and killed on quit.

## Rust decision

Measured and documented in `docs/RUST_ASSESSMENT.md`.
