import type { DatasetCatalog } from "../application/ports";
import type { DatasetManifest } from "../domain/types";

/** Dataset served as static files next to the app (public/data). */
export class StaticCatalog implements DatasetCatalog {
  constructor(private readonly base = `${import.meta.env.BASE_URL}data/`) {}

  async loadManifest(): Promise<DatasetManifest> {
    const res = await fetch(this.base + "manifest.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`Could not load dataset manifest (HTTP ${res.status}). Did you run the data pipeline?`);
    return (await res.json()) as DatasetManifest;
  }

  fileUrl(file: string): string {
    // `file` comes from our own manifest; still refuse anything that is not a plain file name.
    if (!/^[a-z_]+\.parquet$/.test(file)) throw new Error(`Unexpected dataset file name: ${file}`);
    return new URL(this.base + file, window.location.href).href;
  }
}
