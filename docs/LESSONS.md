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
