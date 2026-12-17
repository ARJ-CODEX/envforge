# Lessons — EnvForge

Owner: A.R.J. Mistakes found while building and testing, with their fixes,
recorded so they are not repeated.

## 1. UI smoke hung on a redeclared `const` in executeJavaScript

The first UI smoke run stalled for minutes with no output. The search-filter
step declared `const s` at top level in two separate `executeJavaScript`
calls; both share the renderer's global lexical scope, so the second threw
a SyntaxError, the awaiting async function died on an unhandled rejection,
and Electron never exited. Fixes: wrap such snippets in a block
(`{ const s = ...; }`) and wrap the whole smoke in try/catch that exits
non-zero, so a smoke error fails fast instead of hanging. Piping output
through `tail` also hid all progress; log to a file and tail that instead.

## 2. Secret classification must be segment-based, not substring-based

A naive substring match for KEY flags KEYBOARD_LAYOUT and MONKEY, and TOKEN
flags TOKENIZER_PATH, while a naive name list misses fused forms like
apiKey and MY_APIKEY. Fix: split names on non-alphanumerics and camelCase
humps and match whole segments, plus a short list of fused substrings.
PWD (working directory) is deliberately not a secret. Values can also carry
secrets under innocent names (credentials embedded in a URL), so redaction
checks the value shape too. Unit tests pin both directions.

## 3. environment.d expansion makes `$` unquotable; refuse, do not escape

systemd substitutes `$VAR`/`${VAR}` in environment.d values, and there is
no unambiguous literal-`$` escape to rely on across versions. Guessing an
escape could silently change the user's value at login. Fix: reject `$`
and backticks for the environment.d target with a clear message, and offer
the .profile target, where single-quoting makes the same characters inert
literal text. Fail-closed beats clever escaping.

## 4. Preview exactness versus secret safety

The editor promises an exact preview, but an exact preview of a secret edit
would print the secret on screen and into any screenshot. Fix: previews
show the exact affected lines with secret values redacted, and say so.
The plan token binds the real new content by hash in the main process, so
what is confirmed is still exactly what was previewed in structure.

## 5. Card label case in innerText

A UI check for the "Secrets" card failed although the screenshot showed it:
CSS `text-transform: uppercase` makes `innerText` return "SECRETS". Fix:
compare case-insensitively in smoke checks for transformed labels.

## 6. Debian packaging needs a disk-backed TMPDIR in this environment

Inherited from NetworkForge: `/tmp` here is a small tmpfs shared with
parallel builds, and fpm staging does not fit reliably. Fix: build with
`TMPDIR` pointing at a workspace directory on disk, and allow a long
budget under heavy parallel load (load average above 17 during this build).

## 7. Rust spawn cost dominates at realistic environment sizes

Measured in `docs/RUST_ASSESSMENT.md`: classifying 80 variables takes about
1.3 ms in JavaScript versus about 83 ms for a Rust helper including spawn.
Rust only wins on a synthetic 100,000-variable input. Decision: defer Rust,
keep the benchmark source for re-measurement.

## Back/close law (2026-12-17, 1.0.1)

- Root window close previously exited silently. The main process now intercepts `close` (`preventDefault`), asks the renderer for unsaved/running state via `window.__arjCloseState()`, merges main-process state, and shows a native Stay/Exit dialog with Stay as default/cancel. At-risk state for EnvForge: unsaved environment-variable name or value text, or a previewed change that has not been applied.
- Cleanup (child processes, timers, auto-revert/restore where applicable) runs only after Exit is confirmed; a second close attempt while the dialog is open is ignored, and a renderer that does not answer within 1.5 s still gets the plain Stay/Exit prompt.
- Lesson: never let `before-quit` cleanup double as the exit prompt — by then the window is already gone and the user had no choice. Prompt first, clean up second.

## Similar-bugs audit (2026-12-17, group 6)

- `execFile` with a timeout still settles on pipe close and kills only the direct child: a grandchild holding stdout could hang the systemd comparison and survive. Fix: a detached process-group runner that settles on `exit` (200 ms grace) or `close`, escalates timeout SIGTERM to SIGKILL to the whole group, hard-settles, and group-kills on quit. Real-spawn grandchild tests prove both paths.
- `writeAtomic` ran `mkdir` before the symlink check, so a swapped-in symlinked folder could create directories outside home before refusal; the backup write also lacked an immediate re-check. Fix: assert before and after `mkdir`, re-check before backup and before rename, resolve containment with a separator boundary.
- A confirmed edit was trusted on rename success alone. Fix: read back the whole file and hash-compare every byte; mismatch reports the kept backup. Backup names gained a random suffix so a same-millisecond `wx` collision cannot lose the one-time plan; old backup names still list and restore.
- Reveal double-clicks could overwrite the revealed entry and let an older auto-hide timer hide a newer reveal. Fix: in-flight guard plus timer identity check. Export paths refuse resolved/realpathed `/proc`, `/sys`, `/dev` and are read back in full; settings use a unique tmp file.
- CSP `style-src 'self'` was audited: no inline `style=` attributes and no CSSOM width/transform (only `style.display`, which CSP does not block); a static test locks this in.
- Re-audit (group 6, resumed): the export guard realpathed only the parent folder, so a symlinked final component into `/proc`, `/sys`, or `/dev` bypassed it; the final component is now realpathed too (dangling links refused), settings tmp files are opened with `wx`, and a failed confirmed write now reports the kept backup instead of throwing past the consumed one-time plan.

## Visual overflow audit (2026-12-17, group 5)

- Hostile-content audit (every view + drawer + modal, 800x600/1024x768/1280x800, default and 22px root font, unbreakable 90-char tokens, long paths/env values, 15-digit numbers injected into every leaf text node) found the shared template had no global wrap/shrink layer: topbar actions, headings, card labels/values and buttons pushed the document 900-1400px wide, and `.card .value{word-break:keep-all}` let big numbers overflow their cards. Fix is an "Overflow law" CSS layer at the end of style.css: `overflow-wrap:anywhere` on body/controls, `min-width:0` on all elements so flex/grid children can shrink, flex-wrap on bars/rows, search/list min-widths capped at 100%, big numbers/timers wrap anywhere inside their card, icon buttons nowrap+ellipsis. Tables keep their horizontal scroll wrapper (allowed).
- `tools/ui-smoke.js` now permanently runs this audit (document overflow <=1px, element bboxes inside the viewport, leaf text fits its container with ellipsis/scroll wrappers allowed, big numbers/timers inside their card) so the law cannot regress silently. Failure screenshots from the audit live in `~/workspace/desktop-overflow-audit-2026-12-17-shots/<app>/`.
- Audit honesty: this is stub-data Electron rendering under xvfb, not a real desktop session; frame-budget smoke checks are load-sensitive under parallel workers (idle p95 83-100ms) and must be re-run on a quiet machine before being called a regression.
- Env-specific risk confirmed: long variable values, PATH entries and editor text are exactly the unbreakable-token case; they now wrap anywhere instead of widening rows/panels.

- **Permanent-test audit group D 2026-12-17:** no main-process claim
  (concurrent confirms could both pass the unchanged-hash check and
  overwrite each other); variable (4096), environment.d file (100) and
  backup (200) caps were silent. Fix: claim before token consumption
  (busy refusal keeps the plan; stale kept plan refused honestly),
  truncated/total in snapshot+editor+UI. Whole-file read-back already
  existed. Regression: `tests/permanent-audit.test.mjs`.
