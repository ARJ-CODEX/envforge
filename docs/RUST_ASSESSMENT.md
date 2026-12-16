# Rust Assessment — EnvForge

Owner: A.R.J. Rule: Rust only where a measured benefit exists, with a safe fallback.

## Hot path assessed

Secret classification of environment variables: segmenting each name,
matching secret segments and fused forms, and checking values for embedded
URL credentials. This runs once per snapshot over the process environment
(typically 30–100 variables) and over editor-file entries (a handful). The
other candidate paths are not hot: PATH analysis is dominated by directory
listing and `stat` calls (filesystem work a helper would still pay), and
file parsing operates on files capped at 1 MB with a few dozen lines.

## Measurement

`cargo build --release --manifest-path rust/Cargo.toml`, then
`node tools/bench.mjs`. Identical input for both implementations, identical
output required (the benchmark fails on any mismatch of total, secret
count, or checksum). Rust timing includes process spawn and stdin transfer,
because that is how a helper would actually be used. The build machine was
under heavy shared load from parallel builds (load average above 17), so
absolute times are pessimistic; the comparison is what matters.

| Workload | JavaScript | Rust helper (incl. spawn) | Speedup |
|---|---|---|---|
| Realistic desktop environment, 80 variables | 1.263 ms | 82.503 ms | 0.02x |
| Large environment, 5,000 variables | 100.904 ms | 103.587 ms | 0.97x |
| Synthetic extreme, 100,000 variables | 1759.551 ms | 589.812 ms | 2.98x |

An earlier run of the same benchmark measured 3.389 ms vs 101.404 ms at 80
variables (0.03x) and 2248.710 ms vs 237.740 ms at 100,000 variables
(9.46x). The direction is consistent across runs.

## Decision

Defer Rust; do not ship a helper. At realistic environment sizes, process
spawn alone costs roughly fifty times the entire JavaScript classification,
so a Rust helper would make every snapshot slower. Rust only wins on a
synthetic 100,000-variable input that no desktop produces (EnvForge caps
display at 4,096 variables regardless). The JavaScript classifier in
`core.js` is therefore the shipped path.

The benchmark source is kept in `rust/` so the decision can be re-measured
if the refresh model or input sizes change. Revisit if a future feature
classifies sustained high-volume data, where a long-lived Rust process
could amortise spawn cost.
