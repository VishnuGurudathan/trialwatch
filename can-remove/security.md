# Security notes

**Draft engineering summary. This is not a security assessment, audit or attestation of record, and it does not claim conformance to any standard or framework.** It describes the controls we built and the tests we ran, so a reviewer can check them. Have it reviewed by your security team before relying on it.

## What is being protected

TrialWatch serves **public** registry data. There are no accounts, no user data stored, no cookies and no backend that accepts input. So the realistic risks are:

1. A user (or a link someone sends them) running hostile SQL in the in-browser engine.
2. Cross-site scripting through data fields or URLs.
3. Supply chain: a bad dependency, build step or downloaded file.
4. A weakly configured web server or container.
5. Leaking sensitive fields that were in the raw data.

Anything shipped to the browser is readable by the user. This design is only appropriate for public data.

## Controls and evidence

| Risk | Control | Where | How we checked |
|---|---|---|---|
| Hostile SQL | The real boundary is the engine: `memory_limit`, `allowed_paths` (our Parquet files and one export file), `autoinstall_known_extensions=false`, `autoload_known_extensions=false`, `enable_external_access=false`, `lock_configuration=true`, applied in that order | [web/src/adapters/duckdb/engine.ts](../web/src/adapters/duckdb/engine.ts) | End-to-end test sends `read_parquet('https://...')`, a CSV URL and `SELECT * FROM '/etc/passwd'`. DuckDB itself refuses the URLs ("file system operations are disabled by configuration"); the local path is not read either (it is resolved as a table name and fails as "does not exist") |
| Hostile SQL (courtesy layer) | SQL guard: one statement, first-keyword allowlist, deny-list, comments and strings ignored. Defence in depth only | [web/src/domain/sqlGuard.ts](../web/src/domain/sqlGuard.ts) | Unit tests, and end-to-end checks that DROP, COPY, ATTACH, SET and multi-statement input are rejected |
| SQL injection via filters | Every user value is a bound parameter. Sort columns come from an allowlist. LIKE wildcards are escaped. NCT IDs validated with a regex | [web/src/application/queries.ts](../web/src/application/queries.ts) | Unit test pushes `x'; DROP TABLE trials; --` through all filters. It appears only in the parameter list |
| XSS | React escapes output. No `dangerouslySetInnerHTML`. External links use `rel="noopener noreferrer"`. Strict CSP: `script-src 'self' 'wasm-unsafe-eval'` (needed to compile WebAssembly, does not allow JS `eval`), `connect-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'` | [deploy/security-headers.inc](../deploy/security-headers.inc), [web/vite.config.ts](../web/vite.config.ts) | Production build under the CSP in real Chrome: zero violations, zero requests to other origins |
| CSV formula injection | Cells starting with `=`, `+`, `-`, `@`, tab or CR get a leading apostrophe so spreadsheets do not run them | [web/src/domain/csv.ts](../web/src/domain/csv.ts) | Unit test |
| Third-party code at runtime | None. DuckDB-Wasm, its worker and the Parquet extension are self-hosted. This was found, not planned: the engine tried to fetch the Parquet extension from extensions.duckdb.org and the CSP blocked it | [web/extensions.lock.json](../web/extensions.lock.json), [web/scripts/fetch-extension.mjs](../web/scripts/fetch-extension.mjs) | Extension pinned by SHA-256 and verified at `npm run setup` |
| Data tampering in transit or at rest | The app checks each Parquet file against the SHA-256 in `manifest.json` before using it | [web/src/adapters/duckdb/engine.ts](../web/src/adapters/duckdb/engine.ts) | End-to-end tests. Note: the manifest comes from the same server, so this catches corruption and partial deploys, not a compromised host |
| Python supply chain | `requirements.txt` has hashes and is installed with `--require-hashes`; pipeline runs with `python -I` | [requirements.txt](../requirements.txt) | Built in container |
| npm supply chain | `npm ci --ignore-scripts` in the image build; `npm audit` and Dependabot in CI | [deploy/web.Dockerfile](../deploy/web.Dockerfile), [.github/](../.github/) | CI never run yet (see below) |
| Container | Non-root (nginx-unprivileged, uid 101; pipeline uid 10001), read-only root filesystem, `cap_drop: ALL`, `no-new-privileges`, pids and memory limits, ports bound to loopback | [docker-compose.yml](../docker-compose.yml), [deploy/](../deploy/) | Verified in a running container: read-only FS, CapEff 0, NoNewPrivs 1, pids 128, memory 256m |
| Web server | GET and HEAD only (others get 405), no directory listing, path traversal returns 400, correct wasm MIME type, security headers on every response including static assets | [deploy/nginx.conf](../deploy/nginx.conf) | Checked with curl against the container |
| Data fetch isolation | In compose, only the `fetch` service has network access. The `transform` service has `network_mode: none` and the raw file mounted read-only | [docker-compose.yml](../docker-compose.yml) | Transform run with no network produced identical output; a DNS lookup from inside failed as expected |
| Sensitive fields | Contact names, emails and phone numbers are not in the declared schema, so they never reach the Parquet files | [scripts/transform_data.py](../scripts/transform_data.py) | Pytest asserts contacts are not carried; `manifest.json` lists the exclusion |
| TLS inspection proxies | Verification stays on. Python uses the OS trust store (truststore), Node uses `NODE_USE_SYSTEM_CA=1`, containers take an optional CA build secret | [README.md](../README.md) | Container fetch failed without the CA and worked with it |

## What was downloaded and treated as untrusted

The raw JSONL from the registry is untrusted input. It is read only by DuckDB with a declared schema and a maximum object size, by a script run with `python -I`, and the transform stage has no network.

## Not done or not verified

- The GitHub Actions workflow (including hadolint, trivy and gitleaks jobs) has **never been run**. Those tools were not installed locally.
- Containers were tested with Podman, not Docker.
- No third-party penetration test or formal review.
- The CSP uses `style-src 'unsafe-inline'` because the charting and editor libraries set inline styles. Scripts are not affected.
- Single-origin hosting is assumed. If you host the files elsewhere, revisit CORS, CSP and the extension repository setting.
- Rate limiting, logging and TLS termination are the responsibility of whatever sits in front of the container.
- Chrome 159 only.

## Reporting a problem

Open an issue on the repository where you found this project. Do not include secrets in it.
