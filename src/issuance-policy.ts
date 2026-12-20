export async function issuancePolicy(db: D1Database) {
  const policy = await db.prepare("SELECT go_only, revision FROM issuance_policy WHERE id=1")
    .first<{go_only: number; revision: number}>();
  if (!policy || ![0,1].includes(policy.go_only) || !Number.isSafeInteger(policy.revision)) {
    throw new Error("Missing issuance policy");
  }
  return policy;
}

export async function updatePolicy(request: Request, db: D1Database, admin: {subject:string; email:string|null}) {
  if (request.method !== "POST") return new Response(null, {status:405, headers:{Allow:"POST"}});
  if (request.headers.get("Origin") !== new URL(request.url).origin) return new Response(null, {status:403});
  const data = await request.formData();
  const revision = data.get("revision");
  const next = data.get("go_only");
  if (typeof revision !== "string" || !/^\d+$/.test(revision) || !Number.isSafeInteger(Number(revision)) ||
    (next !== "0" && next !== "1") || data.getAll("go_only").length !== 1 || data.getAll("revision").length !== 1)
    return new Response(null, {status:400});
  const change = crypto.randomUUID();
  const [result] = await db.batch([
    db.prepare("UPDATE issuance_policy SET go_only=?, revision=revision+1, change_id=? WHERE id=1 AND revision=? AND go_only<>?")
      .bind(Number(next), change, Number(revision), Number(next)),
    db.prepare(`INSERT INTO admin_audit_events(actor_subject, actor_email, action, detail)
      SELECT ?, ?, 'issuance.domain', ? FROM issuance_policy WHERE id=1 AND change_id=?`)
      .bind(admin.subject, admin.email, next === "1" ? "go-only" : "both", change),
  ]);
  const stale = result?.meta.changes !== 1;
  return new Response(null, {status:303, headers:{
    Location: stale ? "/admin/?domain=stale" : "/admin/?domain=saved", "Cache-Control":"no-store",
  }});
}

export async function policyForm(db: D1Database, result: string | null) {
  const policy = await issuancePolicy(db);
  const enabled = policy.go_only === 1;
  const message = result === "stale" ? "別の画面で設定が変更されました。現在の設定を確認してください。" :
    result === "saved" ? "発行先を変更しました。" : "";
  return `<section class="card"><h2>新しいリンクの発行先</h2>
    ${message ? `<p role="status">${message}</p>` : ""}
    <p><strong>${enabled ? "go.snkisk.com のみ" : "両方のドメイン"}</strong></p>
    <p class="hint">変更後に発行するリンクだけに適用します。限定中に発行したリンクは、設定を戻しても go.snkisk.com 専用です。</p>
    <form method="post" action="/admin/issuance">
      <input type="hidden" name="revision" value="${policy.revision}">
      <button type="submit" name="go_only" value="${enabled ? 0 : 1}">${enabled ? "両方のドメインに戻す" : "go.snkisk.com に限定する"}</button>
    </form></section>`;
}
