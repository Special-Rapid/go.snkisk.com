import files from "./distribution.json" with { type: "json" };

export function statusAsset(path: string, method: string): Response | undefined {
  const prefix = "/assets/status/";
  if (!path.startsWith(prefix)) return;
  const key = path.slice(prefix.length);
  if (key !== "widget-1.1.0.js" && key !== "widget-1.0.0.js" && key !== "widget-1.0.0.css") return;
  return new Response(method === "HEAD" ? null : files[key], { headers: {
    "Content-Type": key.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8",
    "Cache-Control": "public, max-age=86400, immutable",
    "X-Content-Type-Options": "nosniff",
  } });
}
