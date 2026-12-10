/* CentralbotAr — conectar / desconectar una página de Facebook (Messenger + Instagram) — v1.0 — 2026-12-10
   Una sola conexión por página sirve para Messenger y para el Instagram vinculado a esa página.
   El token de la página se guarda en negocios/{id}/secretos/{paginaId} (solo lo lee el servidor). Antes de guardar se prueba contra Meta.
   Solo disponible si el negocio tiene el adicional (features.canalesSociales), que activa el admin con un botón. */
const C = require("./_lib/common");

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: C.corsHeaders(event), body: "" };
  if (event.httpMethod !== "POST") return C.resp(event, 405, { error: "metodo" });
  C.init();
  const db = C.admin.firestore(), F = C.admin.firestore.FieldValue;
  let b; try { b = JSON.parse(event.body || "{}"); } catch (e) { return C.resp(event, 400, { error: "json" }); }
  try {
    const u = await C.verificarUsuario(event, b.negocioId);
    if (!u.esAdmin && u.rol !== "owner") return C.resp(event, 403, { error: "solo_dueño" });
    const negRef = db.collection("negocios").doc(u.negocioId);
    const negSnap = await negRef.get();
    if (!negSnap.exists) return C.resp(event, 404, { error: "negocio_no_existe" });
    const feat = (negSnap.data().features) || {};
    if (feat.canalesSociales !== true) return C.resp(event, 403, { error: "adicional_no_activo" });
    const paginaId = String(b.paginaId || "").replace(/\D/g, "");
    if (!paginaId) return C.resp(event, 400, { error: "falta_pagina_id" });
    const base = process.env.URL || "https://magnificent-jalebi-8408d5.netlify.app";
    const urlWebhook = `${base}/.netlify/functions/webhookSocial?negocioId=${u.negocioId}&pagina=${paginaId}`;

    if (b.accion === "desconectar") {
      const lin = await negRef.collection("lineas").doc(paginaId).get();
      const igId = lin.exists ? lin.data().igId : null;
      await negRef.collection("secretos").doc(paginaId).delete();
      await negRef.collection("lineas").doc(paginaId).delete();
      for (const id of [paginaId, igId].filter(Boolean)) {
        const idx = await db.collection("lineasIndex").doc(String(id)).get();
        if (idx.exists && idx.data().negocioId === u.negocioId) await idx.ref.delete();
      }
      return C.resp(event, 200, { ok: true });
    }

    if (b.accion === "datos") {
      const sec = await negRef.collection("secretos").doc(paginaId).get();
      if (!sec.exists) return C.resp(event, 404, { error: "linea_no_existe" });
      return C.resp(event, 200, { ok: true, webhookUrl: urlWebhook, verifyToken: sec.data().verifyToken });
    }

    const token = String(b.token || "").trim();
    const nombre = String(b.nombre || "").trim().slice(0, 60) || "Mi página";
    if (!token) return C.resp(event, 400, { error: "falta_token" });
    const idx = await db.collection("lineasIndex").doc(paginaId).get();
    if (idx.exists && idx.data().negocioId !== u.negocioId) return C.resp(event, 409, { error: "pagina_en_uso" });

    // probar el token y descubrir el Instagram vinculado
    let paginaNombre = "", igId = "", igUsuario = "";
    try {
      const r = await fetch(`https://graph.facebook.com/v21.0/${paginaId}?fields=name,instagram_business_account{id,username}`, { headers: { Authorization: `Bearer ${token}` } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return C.resp(event, 400, { error: "token_invalido", detalle: (j.error && j.error.message) || ("http_" + r.status) });
      paginaNombre = j.name || "";
      if (j.instagram_business_account) { igId = String(j.instagram_business_account.id || ""); igUsuario = j.instagram_business_account.username || ""; }
    } catch (e) { return C.resp(event, 502, { error: "meta_no_responde" }); }

    const secRef = negRef.collection("secretos").doc(paginaId);
    const secSnap = await secRef.get();
    const verifyToken = secSnap.exists && secSnap.data().verifyToken ? secSnap.data().verifyToken : "cba_" + require("crypto").randomBytes(9).toString("hex");
    await secRef.set({ token, verifyToken, canal: "social", actualizado: F.serverTimestamp() }, { merge: true });
    await negRef.collection("lineas").doc(paginaId).set({ nombre, phoneNumberId: paginaId, canal: "social", display: paginaNombre + (igUsuario ? " · @" + igUsuario : ""), verificado: paginaNombre, igId: igId || null, creadoEn: F.serverTimestamp() }, { merge: true });
    await db.collection("lineasIndex").doc(paginaId).set({ negocioId: u.negocioId, lineaId: paginaId });
    if (igId) await db.collection("lineasIndex").doc(igId).set({ negocioId: u.negocioId, lineaId: paginaId });

    // suscribir la página para que Meta avise los mensajes entrantes
    let suscripcion = "ok", suscripcionError = "";
    try {
      const r = await fetch(`https://graph.facebook.com/v21.0/${paginaId}/subscribed_apps?subscribed_fields=messages,messaging_postbacks`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      const j = await r.json().catch(() => ({}));
      if (!(r.ok && j.success !== false)) { suscripcion = "error"; suscripcionError = String((j.error && (j.error.message || j.error.code)) || ("http_" + r.status)).slice(0, 200); }
    } catch (e) { suscripcion = "error"; suscripcionError = "meta_no_responde"; }

    return C.resp(event, 200, { ok: true, paginaNombre, igUsuario, tieneInstagram: !!igId, suscripcion, suscripcionError, webhookUrl: urlWebhook, verifyToken });
  } catch (e) {
    if (e && e.status) return C.resp(event, e.status, { error: e.error });
    console.error("conectarSocial:", e);
    return C.resp(event, 500, { error: "interno" });
  }
};
