const images = new Map<string, [string, number, string, string]>([
  ["/portfolio/1.1.0/617c589a678d1b7a2c3c29b66200c063922dfd97d17779b683d58b44e2484843.jpeg", [
    "https://images.snkisk.com/snkisk.com/images/617c589a678d1b7a2c3c29b66200c063922dfd97d17779b683d58b44e2484843.jpg",
    86744, "image/jpeg", "617c589a678d1b7a2c3c29b66200c063922dfd97d17779b683d58b44e2484843",
  ]],
]);

export async function galleryImage(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const image = images.get(url.pathname);
  if (!image || url.origin !== "https://go.snkisk.com" || !["GET", "HEAD"].includes(request.method)) return null;
  const [source, size, type, digest] = image;
  const unavailable = () => new Response(null, { status: 502, headers: { "Cache-Control": "no-store" } });
  try {
    const upstream = await fetch(source, { redirect: "manual", signal: AbortSignal.timeout(5000) });
    if (upstream.status !== 200 || upstream.headers.get("content-type") !== type ||
        upstream.headers.get("content-length") !== String(size)) {
      await upstream.body?.cancel();
      return unavailable();
    }
    if (!upstream.body) return unavailable();
    const reader = upstream.body.getReader();
    const bytes = new Uint8Array(size);
    let offset = 0;
    try {
      for (;;) {
        const result = await reader.read();
        if (result.done) break;
        const value: unknown = result.value;
        if (!(value instanceof Uint8Array) || value.byteLength > size - offset) {
          await reader.cancel();
          return unavailable();
        }
        bytes.set(value, offset);
        offset += value.byteLength;
      }
    } finally {
      reader.releaseLock();
    }
    if (offset !== size) return unavailable();
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    if (Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("") !== digest) return unavailable();
    return new Response(request.method === "HEAD" ? null : bytes, { headers: {
      "Content-Type": type,
      "Content-Length": String(size),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=3600",
    } });
  } catch {
    return unavailable();
  }
}
