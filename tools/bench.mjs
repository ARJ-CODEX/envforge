// EnvForge benchmark by A.R.J: JavaScript secret classification (the
// shipped core.js path) versus a Rust helper process, identical input and
// identical output required. Rust timing includes process spawn and stdin
// transfer, because that is how a helper would actually be used.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const core = createRequire(import.meta.url)('../core.js');
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const rustBin = path.join(root, 'rust/target/release/envforge-classify');

function jsClassify(text) {
  let total = 0, secret = 0, checksum = 0;
  for (const line of text.split('\n')) {
    if (!line) continue;
    const i = line.indexOf('=');
    const name = i >= 0 ? line.slice(0, i) : line;
    const value = i >= 0 ? line.slice(i + 1) : '';
    total++;
    const isSecret = core.isSecret(name, value);
    if (isSecret) secret++;
    checksum += name.length + (isSecret ? 0 : value.length);
  }
  return `${total} ${secret} ${checksum}`;
}
function makeEnv(count) {
  const lines = [];
  for (let i = 0; i < count; i++) {
    if (i % 7 === 0) lines.push(`SERVICE_${i}_API_TOKEN=value-${i}-abcdefghij`);
    else if (i % 11 === 0) lines.push(`DATABASE_URL_${i}=postgres://user:pass${i}@db.example/app`);
    else if (i % 5 === 0) lines.push(`PATH_LIKE_${i}=/usr/local/bin:/usr/bin:/bin`);
    else lines.push(`SETTING_${i}=some-value-${i}`);
  }
  return lines.join('\n') + '\n';
}
function bench(label, text, jsReps) {
  const expected = jsClassify(text);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < jsReps; i++) jsClassify(text);
  const jsMs = Number(process.hrtime.bigint() - t0) / 1e6 / jsReps;
  const t1 = process.hrtime.bigint();
  const out = execFileSync(rustBin, [], { input: text, encoding: 'utf8' }).trim();
  const rustMs = Number(process.hrtime.bigint() - t1) / 1e6;
  if (out !== expected) {
    console.error(`MISMATCH ${label}: js=${expected} rust=${out}`);
    process.exit(1);
  }
  console.log(`| ${label} | ${jsMs.toFixed(3)} ms | ${rustMs.toFixed(3)} ms | ${(jsMs / rustMs).toFixed(2)}x |`);
  return { jsMs, rustMs };
}
console.log('| Workload | JavaScript | Rust helper (incl. spawn) | Speedup |');
console.log('|---|---|---|---|');
bench('Realistic desktop environment, 80 variables', makeEnv(80), 2000);
bench('Large environment, 5,000 variables', makeEnv(5000), 200);
bench('Synthetic extreme, 100,000 variables', makeEnv(100000), 20);
console.log('Outputs identical for all workloads.');
