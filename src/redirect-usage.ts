export function redirectTotal(total: number | null | undefined): string {
  return total == null ? "" : `<p class="redirect-usage"><span>転送成功回数（累計）</span> <strong>${total.toLocaleString("ja-JP")}</strong></p>`;
}

export async function redirectReport(db: D1Database): Promise<string> {
  const { results } = await db.prepare(`
    SELECT day, go_count, sink_count FROM redirect_days
    WHERE day BETWEEN date('now','+9 hours','-29 days') AND date('now','+9 hours')
    ORDER BY day DESC LIMIT 30`).all<{day: string; go_count: number; sink_count: number}>();
  let go = 0, sink = 0;
  const rows = results.map(row => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.day) ||
        ![row.go_count,row.sink_count].every(n => Number.isSafeInteger(n) && n >= 0)) {
      throw new Error("Invalid daily total");
    }
    go += row.go_count;
    sink += row.sink_count;
    return `<tr><th scope="row">${row.day}</th><td>${row.go_count}</td><td>${row.sink_count}</td></tr>`;
  });
  const total = go + sink;
  const share = (n: number) => total ? (100 * n / total).toFixed(1) + "%" : "—";
  const details = total ? `<details><summary>日別の転送回数</summary>
    <div style="overflow:auto"><table class="redirect-days"><thead><tr><th scope="col">日付</th><th scope="col">go</th><th scope="col">sinkaisoku</th></tr></thead>
    <tbody>${rows.join("")}</tbody></table></div></details>` : "<p>この期間に記録された転送はありません。</p>";
  return `<section class="card redirect-usage"><h2>ドメイン別の転送</h2>
    <p class="hint">直近30日間（日本時間）。定期監視を除き、転送を記録した日だけを表示します。</p>
    <dl class="meta"><div><dt>go.snkisk.com</dt><dd>${go} (${share(go)})</dd></div>
    <div><dt>sinkaisoku.com</dt><dd>${sink} (${share(sink)})</dd></div></dl>${details}</section>`;
}
