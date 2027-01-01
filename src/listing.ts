import service from "../service.json" with { type: "json" };
import animation from "../portfolio/1.0.0/motion.json" with { type: "json" };
import galleryAnimation from "../portfolio/1.1.0/motion.json" with { type: "json" };

const manifest = JSON.stringify(service, null, 2) + "\n";
const motion = JSON.stringify(animation, null, 2) + "\n";
const galleryMotion = JSON.stringify(galleryAnimation, null, 2) + "\n";

export async function listingResponse(path: string, method: string, env: { DEPLOYMENT?: { id: string } }) {
  const current = path === "/portfolio/1.1.0/motion.json";
  if (!current && path !== "/service.json" && path !== "/portfolio/1.0.0/motion.json") return null;
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  const body = path === "/service.json" ? manifest : current ? galleryMotion : motion;
  if (path === "/service.json") {
    const version = env.DEPLOYMENT?.id;
    if (!version) return new Response(null, { status: 503, headers });
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
    headers.set("X-Registry-SHA256", Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join(""));
    headers.set("X-Registry-Version", version);
  }
  return new Response(method === "HEAD" ? null : body, { headers });
}
