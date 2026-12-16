type AdminSearchText = Extract<FormDataEntryValue, string>;

(() => {
  const form = document.querySelector<HTMLFormElement>("form[data-admin-filter]");
  const results = document.querySelector<HTMLElement>("[data-admin-results]");
  const status = document.querySelector<HTMLElement>("[data-admin-filter-status]");
  const query = form?.querySelector<HTMLInputElement>("#q");
  const state = form?.querySelector<HTMLSelectElement>("#state");
  const times = results ?? document.querySelector<HTMLElement>("[data-admin-link-meta]");
  if (!times) return;
  const formatDates = () => {
    const language = document.documentElement.lang === "en" ? "en" : "ja";
    const format = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" });
    let offset: Intl.DateTimeFormat | undefined;
    try {
      offset = new Intl.DateTimeFormat("en", { timeZoneName: "shortOffset" });
    } catch {
      // Older engines can still show the local zone without a numeric offset.
    }
    const zone = format.resolvedOptions().timeZone;
    for (const time of times.querySelectorAll<HTMLElement>("time[data-local-time]")) {
      const date = new Date(time.dataset['localTime'] ?? "");
      if (!Number.isFinite(date.getTime())) continue;
      const suffix = offset?.formatToParts(date).find(part => part.type === "timeZoneName")?.value;
      const localZone = suffix ? zone + " / " + suffix : zone;
      time.textContent = format.format(date) + (language === "en"
        ? " (Local time · " + localZone + ")" : "（現地時間・" + localZone + "）");
    }
  };
  // Both admin pages precede the shared locale script. Only the list page
  // registers extra vocabulary and translates the labels of the filter options.
  window.addEventListener("DOMContentLoaded", () => {
    document.addEventListener("go:localechange", formatDates);
    formatDates();
  }, { once: true });
  if (!form || !results || !status || !query || !state) return;
  window.addEventListener("DOMContentLoaded", () => {
    window.goRegisterTranslationWords?.({
      "リンクを強制削除しました。短縮パスは再利用できません。": "Link deleted. Its short path cannot be reused.",
      "管理リンク一覧": "Manage links", "管理ダッシュボード": "Admin dashboard", "リンク一覧": "Links",
      "短縮パス・転送先URLを検索": "Search by short path or destination URL",
      "状態": "Status", "すべて": "All", "有効": "Active", "公開前": "Scheduled", "期限切れ": "Expired",
      "上限到達": "Limit reached", "強制停止中": "Paused", "削除済み": "Deleted",
      "絞り込む": "Filter", "転送先": "Destination", "入口": "Entries", "更新": "Updated",
      "検索中…": "Searching…", "検索結果を更新しました。": "Search results updated.",
      "該当するリンクはありません。": "No matching links.",
      "自動更新できませんでした。絞り込むボタンで再試行してください。": "Could not update the results. Select Filter to try again.",
    });
    const labels = [...state.options].map(option => ({ option, label: option.text }));
    const refresh = () => {
      for (const { option, label } of labels) option.text = window.goTranslateText?.(label) ?? label;
    };
    document.addEventListener("go:localechange", refresh);
    refresh();
  }, { once: true });
  let generation = 0, timer: ReturnType<typeof setTimeout> | undefined, controller: AbortController | undefined;
  let composing = false;
  const invalidate = () => { generation++; clearTimeout(timer); controller?.abort(); };
  const isSearchText = (value: FormDataEntryValue): value is AdminSearchText => typeof value === "string";
  const update = async () => {
    const current = generation;
    const url = new URL(form.action);
    const params = new URLSearchParams();
    for (const [key, value] of new FormData(form)) {
      if (isSearchText(value)) params.append(key, value);
    }
    url.search = params.toString();
    controller = new AbortController();
    status.textContent = "検索中…";
    results.setAttribute("aria-busy", "true");
    try {
      const response = await fetch(url, { credentials: "same-origin", signal: controller.signal });
      if (!response.ok || response.redirected) throw new Error("Search failed");
      const doc = new DOMParser().parseFromString(await response.text(), "text/html");
      const next = doc.querySelector<HTMLElement>("[data-admin-results]");
      if (!next) throw new Error("Missing results");
      if (current !== generation) return;
      results.replaceChildren(...Array.from(next.childNodes).map(node => document.importNode(node, true)));
      formatDates();
      history.replaceState(null, "", url.pathname + url.search);
      status.textContent = "検索結果を更新しました。";
    } catch (error) {
      if (current !== generation) return;
      status.textContent = "自動更新できませんでした。絞り込むボタンで再試行してください。";
    } finally {
      if (current === generation) results.removeAttribute("aria-busy");
    }
  };
  const schedule = (delay: number) => { invalidate(); timer = setTimeout(() => void update(), delay); };
  query.addEventListener("compositionstart", () => { composing = true; invalidate(); });
  query.addEventListener("compositionend", () => { composing = false; schedule(350); });
  query.addEventListener("input", () => { if (!composing) schedule(350); });
  state.addEventListener("change", () => schedule(0));
  window.addEventListener("popstate", () => {
    const url = new URL(location.href);
    query.value = url.searchParams.get("q") || "";
    state.value = url.searchParams.get("state") || "all";
    schedule(0);
  });
})();
