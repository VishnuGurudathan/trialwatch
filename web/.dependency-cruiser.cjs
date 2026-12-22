// Enforces the hexagonal dependency direction. Run: npm run lint:arch
module.exports = {
  forbidden: [
    { name: "domain-is-pure", severity: "error", comment: "domain imports nothing from other layers or libraries",
      from: { path: "^src/domain" }, to: { path: "^src/(application|adapters|ui)|node_modules" } },
    { name: "application-only-needs-domain", severity: "error",
      from: { path: "^src/application" }, to: { path: "^src/(adapters|ui)|node_modules" } },
    { name: "ui-never-touches-duckdb-directly", severity: "error", comment: "UI talks to the QueryEngine port, not the DuckDB adapter (except the composition root)",
      from: { path: "^src/ui", pathNot: "^src/ui/engine-context" }, to: { path: "^src/adapters|@duckdb" } },
    { name: "adapters-do-not-import-ui", severity: "error",
      from: { path: "^src/adapters" }, to: { path: "^src/ui" } },
  ],
  options: { tsConfig: { fileName: "tsconfig.json" }, doNotFollow: { path: "node_modules" } },
};
