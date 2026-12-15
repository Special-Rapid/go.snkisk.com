export interface DirectTrace {
  v: 1;
  start: number;
  steps: ("validate"|"read"|"active"|"unlocked"|"public"|"unlimited"|"redirect"|"write"|"outbound")[];
}
export interface Observation {
  request: string;
  measurement: string;
  resource: string;
  target: "go" | "sinkaisoku";
  deployment: string;
  method: "GET";
  status: 302;
  at: number;
  trace: DirectTrace;
}
export interface Receiver {
  observeRedirect(event: Observation): Promise<void>;
}

const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
async function digest(value: string) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}

// Called only for an unchanged direct link after normal access checks.
export function correlate(request: Request, response: Response, receiver: Receiver | undefined,
  deployment: string | undefined, ctx: Pick<ExecutionContext, "waitUntil">, trace: DirectTrace): Response {
  if (!ctx || !receiver || !deployment || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(deployment)) return response;
  const url = request.url;
  const target = url === "https://go.snkisk.com/snkisk-status-check" ? "go" :
    url === "https://sinkaisoku.com/snkisk-status-check" ? "sinkaisoku" : undefined;
  if (!target || request.method !== "GET" || response.status !== 302 ||
    response.headers.get("Location") !== "https://snkisk.com/" ||
    response.headers.get("Cache-Control") !== "no-store" || response.headers.has("Set-Cookie")) return response;
  try {
    const at = Date.now();
    const nonce = hex(crypto.getRandomValues(new Uint8Array(32)));
    const deliver = async () => {
      const resource = await digest(url);
      const id = (await digest("request-v1:" + nonce)).slice(0, 32);
      const measurement = (await digest("measurement-v1:" + nonce + ":" + resource)).slice(0, 32);
      await receiver.observeRedirect({request: id, measurement, target, resource, deployment, method:"GET", status:302, at, trace});
    };
    ctx.waitUntil(deliver().catch(() => {}));
    response.headers.set("X-Snkisk-Audit-Receipt", nonce);
  } catch { /* Optional telemetry must never retry or replace a redirect. */ }
  return response;
}
