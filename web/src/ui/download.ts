/** Trigger a browser download for in-memory data. */
export function downloadBlob(data: string | Uint8Array, filename: string, mime: string): void {
  // Copy typed arrays into a fresh buffer (the engine may hand back a view onto Wasm memory).
  const part: BlobPart = typeof data === "string" ? data : new Uint8Array(data);
  const url = URL.createObjectURL(new Blob([part], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
