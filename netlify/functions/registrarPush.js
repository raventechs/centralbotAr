/* CentralbotAr — alta / baja de avisos push de un celular — v1.1 — 2026-12-08
   El panel manda el token de ese celular (FCM). Se guarda en negocios/{id}/pushTokens/{hash}: solo lo lee el servidor.
   Pueden registrarse el dueño, los agentes y el admin. accion "alta" (por defecto) o "baja". */
const C = require("./_lib/common");
const crypto = require("crypto");

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: C.corsHeaders(event), body: "" };
  if (event.httpMethod !== "POST") return C.resp(event, 405, { error: "metodo" });
  C.init();
  let b; try { b = JSON.parse(event.body || "{}"); } catch (e) { return C.resp(event, 400, { error: "json" }); }
  try {
    const u = await C.verificarUsuario(event, b.negocioId);
    if (!u.esAdmin && !["owner", "agente"].includes(u.rol)) return C.resp(event, 403, { error: "sin_permiso" });
    const token = String(b.token || "").trim();
    if (token.length < 20 || token.length > 4096) return C.resp(event, 400, { error: "token_invalido" });
    const negRef = C.admin.firestore().collection("negocios").doc(u.negocioId);
    if (!(await negRef.get()).exists) return C.resp(event, 404, { error: "negocio_no_existe" });
    const ref = negRef.collection("pushTokens").doc(crypto.createHash("sha1").update(token).digest("hex"));
    if (b.accion === "baja") { await ref.delete(); return C.resp(event, 200, { ok: true }); }
    // un celular se registra una sola vez por negocio; máximo 10 por negocio para que nadie llene la base
    const todos = await negRef.collection("pushTokens").get();
    if (!todos.docs.some(d => d.id === ref.id) && todos.size >= 10) return C.resp(event, 429, { error: "demasiados_celulares" });
    await ref.set({ token, uid: u.uid, rol: u.rol || (u.esAdmin ? "admin" : null), actualizado: C.admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    return C.resp(event, 200, { ok: true });
  } catch (e) {
    if (e && e.status) return C.resp(event, e.status, { error: e.error });
    console.error("registrarPush:", e);
    return C.resp(event, 500, { error: "interno" });
  }
};
