// Downloads the DuckDB-Wasm extensions we use, verifies a pinned SHA-256, and stores them under
// public/extensions/<version>/<platform>/ so the browser never has to contact extensions.duckdb.org.
// Behind a TLS-inspecting proxy run with:  NODE_USE_SYSTEM_CA=1 npm run setup
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const lock = JSON.parse(readFileSync(join(root, "extensions.lock.json"), "utf8"));
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
let failed = false;

for (const [name, expected] of Object.entries(lock.extensions)) {
  if (!/^[a-z_]+$/.test(name) || !/^[0-9a-f]{64}$/.test(expected)) throw new Error(`Bad lock entry for ${name}`);
  const dir = join(root, "public", "extensions", lock.duckdbVersion, lock.platform);
  const file = join(dir, `${name}.duckdb_extension.wasm`);
  if (existsSync(file) && sha(readFileSync(file)) === expected) { console.log(`ok     ${name} (already present, checksum matches)`); continue; }
  const url = `https://extensions.duckdb.org/${lock.duckdbVersion}/${lock.platform}/${name}.duckdb_extension.wasm`;
  console.log(`fetch  ${url}`);
  const res = await fetch(url);
  if (!res.ok) { console.error(`FAILED ${name}: HTTP ${res.status}`); failed = true; continue; }
  const buf = Buffer.from(await res.arrayBuffer());
  if (sha(buf) !== expected) { console.error(`FAILED ${name}: checksum mismatch (got ${sha(buf)}). Not writing the file.`); failed = true; continue; }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, buf);
  console.log(`ok     ${name} (${(buf.length / 1e6).toFixed(2)} MB, checksum verified)`);
}
process.exit(failed ? 1 : 0);
