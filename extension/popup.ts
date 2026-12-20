type PopupLocale = "ja" | "en";
type PopupTheme = "light" | "system" | "dark";
type CopyKey = keyof typeof copy.ja;
interface CreationResponse { error?: unknown; shortUrl?: unknown; qrSvg?: unknown; manageUrl?: unknown }
interface BridgeMessage { source?: unknown; type?: unknown; targetUrl?: unknown; turnstileToken?: unknown; message?: string }

const SERVICE_ORIGIN = "https://sinkaisoku.com";
const copy = {
  ja: { countNotice: "作成したリンクの転送成功回数を集計します。", loading: "短縮URLを作成中…", sourceLabel: "短縮するURL", shortLabel: "短縮URL", copy: "コピー", copied: "コピーしました", retry: "このURLで作り直す", manage: "管理URLを開く", downloadQr: "QRコードを保存", downloadPng: "PNG", downloadJpg: "JPG", downloadSvg: "SVG", downloadFailed: "QRコードを保存できませんでした。", invalid: "このページのURLは短縮できません。URLを入力して作り直してください。", failed: "作成できませんでした。もう一度お試しください。", verifying: "安全確認中…", light: "ライトテーマ", system: "システムテーマ", dark: "ダークテーマ" },
  en: { countNotice: "We count successful redirects for the link you create.", loading: "Creating your short URL…", sourceLabel: "URL to shorten", shortLabel: "Short URL", copy: "Copy", copied: "Copied", retry: "Create again with this URL", manage: "Open management URL", downloadQr: "Save QR code", downloadPng: "PNG", downloadJpg: "JPG", downloadSvg: "SVG", downloadFailed: "Could not save the QR code.", invalid: "This page cannot be shortened. Enter a URL and try again.", failed: "Could not create the short URL. Please try again.", verifying: "Verifying…", light: "Light theme", system: "System theme", dark: "Dark theme" },
};
let locale: PopupLocale = "ja";
let theme: PopupTheme = "system";
let pendingUrl = "";
let bridgeReady = false;
let submitted = false;
let qrSvg = "";
let statusKey: CopyKey | "" = "loading";
const statusElement = document.querySelector<HTMLParagraphElement>("#status")!;
const sourceUrl = document.querySelector<HTMLInputElement>("#source-url")!;
const result = document.querySelector<HTMLElement>("#result")!;
const shortUrl = document.querySelector<HTMLInputElement>("#short-url")!;
const copyButton = document.querySelector<HTMLButtonElement>("#copy")!;
const retry = document.querySelector<HTMLButtonElement>("#retry")!;
const bridge = document.querySelector<HTMLIFrameElement>("#bridge")!;
const qr = document.querySelector<HTMLImageElement>("#qr")!;
const manage = document.querySelector<HTMLAnchorElement>("#manage")!;
const downloadButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-qr-download]")];
const text = (key: CopyKey) => copy[locale][key];
function setStatus(message: string) { statusKey = ""; statusElement.textContent = message; }
function setStatusKey(key: CopyKey) { statusKey = key; statusElement.textContent = text(key); }
function isTheme(value: unknown): value is PopupTheme {
  return value === "light" || value === "system" || value === "dark";
}
function isCopyKey(value: string | undefined): value is CopyKey {
  return value !== undefined && Object.prototype.hasOwnProperty.call(copy.ja, value);
}
function applyLocale() {
  document.documentElement.lang = locale;
  document.querySelectorAll<HTMLButtonElement>("[data-locale]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset['locale'] === locale)));
  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((element) => { const key = element.dataset['i18n']; if (isCopyKey(key)) element.textContent = text(key); });
  if (statusKey) statusElement.textContent = text(statusKey);
  document.querySelector(".qr-downloads")?.setAttribute("aria-label", text("downloadQr"));
  if (qr.src) qr.alt = locale === "en" ? "QR code for the romanized short URL" : "ローマ字の短縮URLを開くQRコード";
}
function applyTheme() {
  document.body.dataset['theme'] = theme;
  const resolvedDark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", resolvedDark ? "#1d1713" : "#fffaf4");
  document.querySelectorAll<HTMLButtonElement>("button[data-theme]").forEach((button) => {
    const selected = button.dataset['theme'] === theme;
    button.setAttribute("aria-pressed", String(selected));
    const key = button.dataset['theme'];
    if (isTheme(key)) button.setAttribute("aria-label", copy[locale][key]);
  });
}
async function loadPreferences(): Promise<Record<string, unknown>> { try { return await chrome.storage.local.get({ popupLocale: "ja", popupTheme: "system" }); } catch { return { popupLocale: "ja", popupTheme: "system" }; } }
async function savePreferences(values: Record<string, unknown>) { try { await chrome.storage.local.set(values); } catch { /* The popup remains usable when extension storage is unavailable. */ } }
function isWebUrl(value: string) { try { const url = new URL(value); return url.protocol === "http:" || url.protocol === "https:"; } catch { return false; } }
function requestCreation(force: boolean | Event = false) {
  const nextUrl = sourceUrl.value.trim();
  if (!force && nextUrl === pendingUrl && (submitted || !result.hidden)) return;
  pendingUrl = nextUrl;
  result.hidden = true; retry.hidden = true; submitted = false;
  if (!isWebUrl(pendingUrl)) { setStatusKey("invalid"); retry.hidden = false; return; }
  setStatusKey("verifying");
  if (bridgeReady) { bridgeReady = false; bridge.src = bridge.src; }
}
function submitToBridge() {
  if (!pendingUrl) return;
  bridge.contentWindow!.postMessage({ source: "go-extension-popup", targetUrl: pendingUrl }, SERVICE_ORIGIN);
}
async function createWithToken(turnstileToken: string) {
  if (submitted || !turnstileToken) return;
  submitted = true; setStatusKey("loading");
  try {
    const response = await fetch(`${SERVICE_ORIGIN}/extension/create`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ targetUrl: pendingUrl, turnstileToken }) });
    const payload: CreationResponse = await response.json();
    if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : text("failed"));
    showCreated(payload);
  } catch (error) { showError(error instanceof Error ? error.message : text("failed")); }
}
function showError(message?: string) { message ? setStatus(message) : setStatusKey("failed"); retry.hidden = false; }
async function showCreated(payload: CreationResponse) {
  if (typeof payload.shortUrl !== "string" || typeof payload.qrSvg !== "string") return showError();
  shortUrl.value = payload.shortUrl;
  qrSvg = payload.qrSvg;
  qr.src = `data:image/svg+xml,${encodeURIComponent(qrSvg)}`;
  qr.alt = locale === "en" ? "QR code for the romanized short URL" : "ローマ字の短縮URLを開くQRコード";
  manage.href = typeof payload.manageUrl === "string" ? payload.manageUrl : "#";
  await savePreferences({ [`manage:${payload.shortUrl}`]: payload.manageUrl });
  setStatus(""); result.hidden = false;
}
async function copyShortUrl() {
  try { await navigator.clipboard.writeText(shortUrl.value); copyButton.textContent = text("copied"); setTimeout(() => { copyButton.textContent = text("copy"); }, 1600); } catch { shortUrl.focus(); shortUrl.select(); document.execCommand("copy"); }
}
function qrFilename(format: string) {
  let slug = "short-url";
  try { slug = new URL(shortUrl.value).pathname.split("/").filter(Boolean).at(-1) || slug; } catch { /* Keep the safe fallback. */ }
  return `sinkaisoku-${slug.replace(/[^a-zA-Z0-9_-]/g, "-")}-qr.${format}`;
}
function downloadBlob(blob: Blob, filename: string) {
  const anchor = document.createElement("a");
  const objectUrl = URL.createObjectURL(blob);
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
}
function rasterizeQr(mimeType: string) {
  return new Promise<Blob>((resolve, reject) => {
    const image = new Image();
    const sourceUrl = URL.createObjectURL(new Blob([qrSvg], { type: "image/svg+xml;charset=utf-8" }));
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 1024;
      canvas.height = 1024;
      const context = canvas.getContext("2d");
      if (!context) { URL.revokeObjectURL(sourceUrl); reject(new Error("canvas unavailable")); return; }
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingEnabled = false;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(sourceUrl);
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("image encoding failed")), mimeType, mimeType === "image/jpeg" ? 0.95 : undefined);
    };
    image.onerror = () => { URL.revokeObjectURL(sourceUrl); reject(new Error("QR image unavailable")); };
    image.src = sourceUrl;
  });
}
async function downloadQr(event: Event) {
  const button = event.currentTarget as HTMLButtonElement;
  const format = button.dataset['qrDownload'];
  if (!qrSvg || !format) return;
  button.disabled = true;
  try {
    const blob = format === "svg"
      ? new Blob([qrSvg], { type: "image/svg+xml;charset=utf-8" })
      : await rasterizeQr(format === "jpg" ? "image/jpeg" : "image/png");
    downloadBlob(blob, qrFilename(format));
  } catch { setStatusKey("downloadFailed"); } finally { button.disabled = false; }
}
document.querySelectorAll<HTMLButtonElement>("[data-locale]").forEach((button) => button.addEventListener("click", () => { const next = button.dataset['locale']; if (next !== "en" && next !== "ja") return; locale = next; applyLocale(); applyTheme(); savePreferences({ popupLocale: locale }); }));
document.querySelectorAll<HTMLButtonElement>("button[data-theme]").forEach((button) => button.addEventListener("click", () => { const next = button.dataset['theme']; if (!isTheme(next)) return; theme = next; applyTheme(); savePreferences({ popupTheme: theme }); }));
copyButton.addEventListener("click", copyShortUrl);
downloadButtons.forEach((button) => button.addEventListener("click", downloadQr));
retry.addEventListener("click", () => requestCreation(true));
sourceUrl.addEventListener("change", requestCreation);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (theme === "system") applyTheme(); });
window.addEventListener("message", async (event: MessageEvent<BridgeMessage | null>) => {
  if (event.origin !== SERVICE_ORIGIN || event.source !== bridge.contentWindow || !event.data || event.data.source !== "go-extension-create") return;
  if (event.data.type === "ready") { bridgeReady = true; submitToBridge(); return; }
  if (event.data.type === "error") { showError(event.data.message); return; }
  if (event.data.type === "token" && event.data.targetUrl === pendingUrl && typeof event.data.turnstileToken === "string") createWithToken(event.data.turnstileToken);
});
(async () => {
  const preferences = await loadPreferences();
  locale = preferences['popupLocale'] === "en" ? "en" : "ja";
  theme = isTheme(preferences['popupTheme']) ? preferences['popupTheme'] : "system";
  applyLocale();
  applyTheme();
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  sourceUrl.value = tab?.url || "";
  requestCreation();
})();
