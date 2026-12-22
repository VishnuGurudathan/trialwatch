# Included in every location (nginx add_header is NOT inherited once a location sets its own).
# The CSP must stay in sync with web/vite.config.ts (used for `vite preview`).
#  - 'wasm-unsafe-eval' is required to compile WebAssembly (DuckDB-Wasm). It does not allow JS eval().
#  - worker-src blob: is required by DuckDB-Wasm's web worker.
#  - connect-src 'self': the app talks only to its own origin. No CDN, no telemetry.
add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "no-referrer" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" always;
add_header Cross-Origin-Opener-Policy "same-origin" always;
add_header Cross-Origin-Resource-Policy "same-origin" always;
