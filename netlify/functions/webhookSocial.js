/* CentralbotAr — webhook de Messenger e Instagram — v1.0 — 2026-12-10
   Meta manda aquí los mensajes de la página de Facebook (object "page") y de la cuenta de Instagram vinculada (object "instagram").
   Reutiliza TODO el cerebro del bot de WhatsApp (preguntas frecuentes exactas sin IA, cupo mensual, horario, derivación, avisos push):
   solo cambia cómo llega el mensaje y cómo se contesta (token de página y endpoint /{pagina}/messages).
   - Firma de Meta (X-Hub-Signature-256) con META_APP_SECRET, igual que WhatsApp. Sin firma válida no se procesa nada.
   - Solo funciona si el negocio tiene el adicional activado (features.canalesSociales, lo prende el admin con un botón).
   - Sin campañas ni lista de contactos: Messenger e Instagram solo permiten contestar dentro de las 24 h desde el último mensaje del cliente.
   - Imágenes, audios, etc. quedan para una persona (igual que en WhatsApp). */
const C = require("./_lib/common");
const W = require("./webhookWhatsapp");

exports.handler = async (event) => {
  C.init();
  const db = C.admin.firestore();

  /* ── Verificación inicial del webhook (Meta hace un GET) ── */
  if (event.httpMethod === "GET") {
    const p = event.queryStringParameters || {};
    // Meta tiene una sola URL por app: si no trae negocio/página, se valida con el token general de la app (META_VERIFY_TOKEN)
    if (!p.negocioId || !p.pagina) {
      const gral = process.env.META_VERIFY_TOKEN;
      if (gral && p["hub.verify_token"] === gral) return { statusCode: 200, body: p["hub.challenge"] };
      return { statusCode: 400, body: "Faltan datos en la URL" };
    }
    const negSnap = await db.collection("negocios").doc(p.negocioId).get();
    if (!negSnap.exists) return { statusCode: 404, body: "Negocio no encontrado" };
    const sec = await negSnap.ref.collection("secretos").doc(String(p.pagina)).get();
    const esperado = sec.exists ? sec.data().verifyToken : null;
    if (esperado && p["hub.verify_token"] === esperado) return { statusCode: 200, body: p["hub.challenge"] };
    return { statusCode: 403, body: "Verificación fallida" };
  }
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "Método no permitido" };

  const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : (event.body || "");
  let body;
  try { body = JSON.parse(raw || "{}"); } catch (e) { return { statusCode: 400, body: "JSON inválido" }; }
  if (body.object !== "page" && body.object !== "instagram") return { statusCode: 200, body: "ok" };
  const plataforma = body.object === "instagram" ? "instagram" : "messenger";

  try {
    const firma = (event.headers && (event.headers["x-hub-signature-256"] || event.headers["X-Hub-Signature-256"])) || "";
    for (const entry of body.entry || []) {
      const id = entry && entry.id;
      if (!id) continue;
      const base = await C.buscarLineaPorPhone(String(id));
      if (!base || base.canal !== "social") { console.error("Página/cuenta no encontrada para", id); continue; }
      const secreto = base.appSecret || process.env.META_APP_SECRET || "";
      if (!C.firmaValida(raw, firma, secreto)) {
        console.error("Firma inválida o META_APP_SECRET sin configurar. Página:", id);
        return { statusCode: 401, body: "firma inválida" };
      }
      const feat = (base.neg && base.neg.features) || {};
      if (feat.canalesSociales !== true) { console.warn("Negocio", base.negocioId, "sin el adicional de Instagram y Messenger activado"); continue; }
      const linea = Object.assign({}, base, { plataforma });
      for (const ev of entry.messaging || []) {
        try { await procesarEvento(linea, ev); }
        catch (e) { console.error("Error procesando mensaje social", e); }
      }
    }
  } catch (e) { console.error("Error en webhookSocial:", e); }
  return { statusCode: 200, body: "ok" };     // siempre 200 para que Meta no reintente en bucle
};

async function procesarEvento(linea, ev) {
  const m = ev && ev.message;
  const post = ev && ev.postback;
  const remitente = ev && ev.sender && ev.sender.id ? String(ev.sender.id) : "";
  if (!remitente || (!m && !post)) return;                   // lecturas, reacciones, etc.
  if (m && m.is_echo) return;                                // eco de lo que enviamos nosotros
  if (remitente === String(linea.lineaId) || remitente === String(linea.igId || "")) return;

  let msg;
  if (m) {
    const adj = m.attachments && m.attachments[0];
    const hayTexto = typeof m.text === "string" && m.text.length > 0;
    msg = { id: String(m.mid || (remitente + "_" + (ev.timestamp || Date.now()))), from: remitente, type: hayTexto ? "text" : (adj && adj.type) || "adjunto", text: { body: m.text || "" } };
  } else {
    msg = { id: String("pb_" + remitente + "_" + (ev.timestamp || Date.now())), from: remitente, type: "text", text: { body: String(post.title || post.payload || "[botón]") } };
  }
  const tel = C.limpiarTelefono(remitente);
  const convRef = linea.negRef.collection("conversaciones").doc(linea.lineaId + "_" + tel);
  const previa = await convRef.get();
  let nombre = previa.exists && previa.data().nombre ? previa.data().nombre : "";
  if (!nombre) nombre = await nombrePerfil(linea, remitente);
  await W.procesarMensaje(C.admin.firestore(), linea, { contacts: [{ profile: { name: nombre } }] }, msg);
}

// El webhook no trae el nombre: se pide una vez al crear la conversación. Si Meta no lo da, queda un nombre genérico.
async function nombrePerfil(linea, id) {
  const generico = linea.plataforma === "instagram" ? "Cliente de Instagram" : "Cliente de Messenger";
  try {
    const campos = linea.plataforma === "instagram" ? "name,username" : "name";
    const r = await fetch(`https://graph.facebook.com/v21.0/${id}?fields=${campos}`, { headers: { Authorization: `Bearer ${linea.token}` } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return generico;
    return String(j.name || (j.username ? "@" + j.username : "") || generico).slice(0, 80);
  } catch (e) { return generico; }
}
