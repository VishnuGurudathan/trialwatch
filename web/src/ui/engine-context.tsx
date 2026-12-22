// Composition root: the only UI file allowed to import adapters. Everything else uses the ports.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { DuckDBWasmEngine } from "../adapters/duckdb/engine";
import { StaticCatalog } from "../adapters/static-catalog";
import type { QueryEngine } from "../application/ports";
import type { DatasetManifest } from "../domain/types";

export type EngineState =
  | { phase: "loading"; detail: string }
  | { phase: "ready"; engine: QueryEngine; manifest: DatasetManifest }
  | { phase: "error"; error: string };

const Ctx = createContext<EngineState>({ phase: "loading", detail: "Starting" });
export const useEngineState = () => useContext(Ctx);

// One engine for the whole page lifetime. (A module-level singleton also survives React StrictMode's double effects.)
type Listener = (s: EngineState) => void;
let current: EngineState = { phase: "loading", detail: "Starting DuckDB-Wasm" };
const listeners = new Set<Listener>();
const publish = (s: EngineState) => { current = s; listeners.forEach((l) => l(s)); };
let started = false;

function start(): void {
  if (started) return;
  started = true;
  const catalog = new StaticCatalog();
  const engine = new DuckDBWasmEngine(catalog, (s, detail) => {
    // A restart after Cancel/timeout is a background event: keep the page, queries wait for the new engine.
    if (s === "loading" && current.phase !== "ready") publish({ phase: "loading", detail: detail ?? "Loading" });
    if (s === "error") publish({ phase: "error", error: detail ?? "Unknown error" });
  });
  engine.whenReady()
    .then(async () => publish({ phase: "ready", engine, manifest: await catalog.loadManifest() }))
    .catch(() => { /* already published through onStatus */ });
}

export function EngineProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<EngineState>(current);
  useEffect(() => {
    start();
    listeners.add(setState);
    setState(current);
    return () => { listeners.delete(setState); };
  }, []);
  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}
