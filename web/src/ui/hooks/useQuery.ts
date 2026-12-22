import { useEffect, useState } from "react";
import type { QueryOptions } from "../../application/ports";
import type { QueryResult, SqlParam } from "../../domain/types";
import { useEngineState } from "../engine-context";

export interface QueryState {
  data: QueryResult | null;
  error: string | null;
  loading: boolean;
}

/** Runs a query when the engine is ready and re-runs when sql/params change. Ignores stale results. */
export function useQuery(sql: string | null, params: SqlParam[] = [], opts?: QueryOptions): QueryState {
  const engine = useEngineState();
  const [state, setState] = useState<QueryState>({ data: null, error: null, loading: true });
  const key = JSON.stringify([sql, params]);

  useEffect(() => {
    if (engine.phase !== "ready" || sql === null) return;
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    engine.engine
      .query(sql, params, opts)
      .then((data) => live && setState({ data, error: null, loading: false }))
      .catch((e: unknown) => live && setState({ data: null, error: e instanceof Error ? e.message : String(e), loading: false }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine.phase, key]);

  return state;
}
