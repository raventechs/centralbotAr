/* CentralbotAr — utilidades comunes de las funciones de servidor — v1.0 — 2026-11-17
   (carpeta _lib: no es una función, solo la usan las demás) */
const admin = require("firebase-admin");
const crypto = require("crypto");

const TZ = "America/Argentina/Buenos_Aires";
const ADMIN_EMAIL = "rgaraventa@gmail.com";
const GRAPH = "https://graph.facebook.com/v21.0";

// Límites por defecto (si el negocio no tiene los suyos en features)
const LIMITES = { limiteMensajesMes: 500, limiteEnviosMes: 30 };

function init() {
  if (!admin.apps.length) {
    const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_B64 || "").replace(/\s/g, "");
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(Buffer.from(raw, "base64").toString("utf8"))) });
  }
  return admin;
}

/* ───────── CORS (solo para las funciones que llama el panel) ───────── */
function origenesPermitidos() {
  const extra = (process.env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  return ["https://centralbotar.raventechsapp.com", "https://magnificent-jalebi-8408d5.netlify.app", "http://localhost:8888"].concat(extra);
}
function corsHeaders(event) {
  const origin = (event.headers && (event.headers.origin || event.headers.Origin)) || "";
  const h = {
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  if (origenesPermitidos().includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}
function resp(event, status, obj) {
  return { statusCode: status, headers: Object.assign({ "Content-Type": "application/json" }, corsHeaders(event)), body: JSON.stringify(obj) };
}

/* ───────── Autenticación del panel ───────── */
// Devuelve { uid, email, esAdmin, negocioId, rol } o lanza { status, error }
async function verificarUsuario(event, negocioIdPedido) {
  const h = event.headers || {};
  const auth = h.authorization || h.Authorization || "";
  const m = auth.match(/^Bearer (.+)$/);
  if (!m) throw { status: 401, error: "sin_sesion" };
  let dec;
  try { dec = await admin.auth().verifyIdToken(m[1]); } catch (e) { throw { status: 401, error: "sesion_invalida" }; }
  const esAdmin = !!(dec.email && dec.email.toLowerCase() === ADMIN_EMAIL && dec.email_verified === true);
  const uSnap = await admin.firestore().collection("usuarios").doc(dec.uid).get();
  const u = uSnap.exists ? uSnap.data() : {};
  const negocioId = u.negocioId || null;
  if (negocioIdPedido && negocioId !== negocioIdPedido && !esAdmin) throw { status: 403, error: "negocio_ajeno" };
  return { uid: dec.uid, email: dec.email || "", esAdmin, negocioId: negocioIdPedido || negocioId, rol: u.rolNegocio || null };
}

/* ───────── Fechas y contadores mensuales ───────── */
function partesAR(fecha) {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour12: false, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const o = {};
  f.formatToParts(fecha || new Date(Date.now())).forEach(p => { o[p.type] = p.value; });
  const dias = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { anio: o.year, mes: o.month, dia: o.day, hora: parseInt(o.hour, 10) % 24, min: parseInt(o.minute, 10), diaSemana: dias[o.weekday] };
}
function mesClave(fecha) { const p = partesAR(fecha); return p.anio + "-" + p.mes; }

// ¿Estamos dentro del horario de atención del negocio? (horario = {activo, dias:[0-6], desde:"09:00", hasta:"18:00"})
function enHorario(horario, fecha) {
  if (!horario || !horario.activo) return false;      // sin horario cargado: se considera "fuera de horario" (el bot atiende todo)
  const p = partesAR(fecha);
  if (Array.isArray(horario.dias) && horario.dias.length && !horario.dias.includes(p.diaSemana)) return false;
  const aMin = s => { const m = String(s || "").match(/^(\d{1,2}):(\d{2})$/); return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null; };
  const d = aMin(horario.desde), h = aMin(horario.hasta), ahora = p.hora * 60 + p.min;
  if (d === null || h === null) return false;
  return ahora >= d && ahora < h;
}

// Reserva "cantidad" de un contador mensual (mensajesEsteMes / enviosEsteMes). Reinicia solo al cambiar de mes.
async function reservarContador(negRef, campo, cantidad, limiteDefault) {
  const db = admin.firestore();
  return db.runTransaction(async tx => {
    const s = await tx.get(negRef);
    const n = s.data() || {};
    const mes = mesClave();
    let mensajes = n.mensajesEsteMes || 0, envios = n.enviosEsteMes || 0, faqs = n.faqEsteMes || 0;
    if (n.mesClave !== mes) { mensajes = 0; envios = 0; faqs = 0; }
    const limiteCampo = campo === "mensajesEsteMes" ? "limiteMensajesMes" : "limiteEnviosMes";
    const limite = (n.features && n.features[limiteCampo]) != null ? n.features[limiteCampo] : limiteDefault;
    const actual = campo === "mensajesEsteMes" ? mensajes : envios;
    const disponible = Math.max(0, limite - actual);
    const reservado = Math.min(cantidad, disponible);
    const nuevo = actual + reservado;
    const upd = { mesClave: mes, mensajesEsteMes: mensajes, enviosEsteMes: envios };
    if (faqs || n.faqEsteMes !== undefined) upd.faqEsteMes = faqs;
    upd[campo] = nuevo;
    tx.update(negRef, upd);
    return { reservado, disponible, limite, usado: nuevo };
  });
}
// Cuenta (aparte, sin gastar cupo) las respuestas dadas por pregunta frecuente exacta. Reinicia solo al cambiar de mes.
async function sumarFaq(negRef) {
  const db = admin.firestore();
  return db.runTransaction(async tx => {
    const s = await tx.get(negRef), n = s.data() || {}, mes = mesClave();
    const mismo = n.mesClave === mes;
    tx.update(negRef, { mesClave: mes, mensajesEsteMes: mismo ? (n.mensajesEsteMes || 0) : 0, enviosEsteMes: mismo ? (n.enviosEsteMes || 0) : 0, faqEsteMes: (mismo ? (n.faqEsteMes || 0) : 0) + 1 });
  });
}
async function devolverContador(negRef, campo, cantidad) {
  if (!cantidad) return;
  await negRef.update({ [campo]: admin.firestore.FieldValue.increment(-cantidad) });
}

/* ───────── Meta (WhatsApp Cloud API) ───────── */
// Argentina: Meta devuelve los celulares como 549<área><número>, pero la lista de destinatarios del número de prueba
// los guarda como 54<área>15<número>. Si Meta rechaza con #131030 (destinatario no permitido), se reintenta con ese formato.
function variantesAR(to) {
  const t = String(to || "").replace(/\D/g, "");
  if (!/^549\d{10}$/.test(t)) return [];
  const resto = t.slice(3);
  return [2, 3, 4].map(n => "54" + resto.slice(0, n) + "15" + resto.slice(n));
}
async function graphPost(token, phoneNumberId, payload) {
  const r = await graphPostUno(token, phoneNumberId, payload);
  if (r.ok || r.codigo !== 131030) return r;
  for (const v of variantesAR(payload && payload.to)) {
    const r2 = await graphPostUno(token, phoneNumberId, Object.assign({}, payload, { to: v }));
    if (r2.ok) return r2;
  }
  return r;
}
async function graphPostUno(token, phoneNumberId, payload) {
  try {
    const r = await fetch(`${GRAPH}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(Object.assign({ messaging_product: "whatsapp" }, payload)),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, error: (j.error && (j.error.message || j.error.code)) || ("http_" + r.status), codigo: j.error && j.error.code };
    return { ok: true, id: j.messages && j.messages[0] && j.messages[0].id };
  } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
}
function enviarTexto(token, phoneNumberId, to, texto) {
  return graphPost(token, phoneNumberId, { to, type: "text", text: { body: texto } });
}
// v1.5 — Messenger e Instagram (Messenger Platform): mismo token de página y mismo endpoint para los dos canales.
// El destinatario es el PSID (Messenger) o el IGSID (Instagram) que llegó en el webhook; solo dentro de las 24 h desde su último mensaje.
async function enviarSocial(token, paginaId, destinatarioId, texto) {
  try {
    const r = await fetch(`${GRAPH}/${paginaId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ recipient: { id: String(destinatarioId) }, messaging_type: "RESPONSE", message: { text: String(texto).slice(0, 1900) } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, error: (j.error && (j.error.message || j.error.code)) || ("http_" + r.status), codigo: j.error && j.error.code };
    return { ok: true, id: j.message_id };
  } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
}
// Envía un texto por la línea que corresponda: WhatsApp (teléfono) o página de Facebook/Instagram (id del cliente).
function enviarPorLinea(linea, destino, texto) {
  if (linea && linea.canal === "social") return enviarSocial(linea.token, linea.phoneNumberId, destino, texto);
  return enviarTexto(linea.token, linea.phoneNumberId, destino, texto);
}
function enviarPlantilla(token, phoneNumberId, to, nombre, idioma, parametros) {
  const template = { name: nombre, language: { code: idioma || "es_AR" } };
  if (parametros && parametros.length) template.components = [{ type: "body", parameters: parametros.map(t => ({ type: "text", text: String(t).slice(0, 1000) })) }];
  return graphPost(token, phoneNumberId, { to, type: "template", template });
}
function firmaValida(rawBody, header, secreto) {
  if (!secreto || !header) return false;
  const esperado = "sha256=" + crypto.createHmac("sha256", secreto).update(rawBody).digest("hex");
  const a = Buffer.from(esperado), b = Buffer.from(String(header));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ───────── Líneas (números de WhatsApp) ───────── */
// Busca la línea por phoneNumberId. Primero el índice nuevo; si no está, la conexión vieja (v0.2: negocio.whatsapp).
async function buscarLineaPorPhone(phoneNumberId) {
  const db = admin.firestore();
  const idx = await db.collection("lineasIndex").doc(String(phoneNumberId)).get();
  if (idx.exists) return cargarLinea(idx.data().negocioId, String(idx.data().lineaId || phoneNumberId));
  const q = await db.collection("negocios").where("whatsapp.phoneNumberId", "==", String(phoneNumberId)).limit(1).get();
  if (q.empty) return null;
  const d = q.docs[0], n = d.data();
  return { negocioId: d.id, negRef: d.ref, neg: n, lineaId: String(phoneNumberId), phoneNumberId: String(phoneNumberId), token: n.whatsapp.token, verifyToken: n.whatsapp.verifyToken, appSecret: null, legacy: true };
}
async function cargarLinea(negocioId, lineaId) {
  const db = admin.firestore();
  const negRef = db.collection("negocios").doc(negocioId);
  const negSnap = await negRef.get();
  if (!negSnap.exists) return null;
  const neg = negSnap.data();
  if (lineaId) {
    const sec = await negRef.collection("secretos").doc(String(lineaId)).get();
    if (sec.exists) {
      const s = sec.data();
      return { negocioId, negRef, neg, lineaId: String(lineaId), phoneNumberId: String(lineaId), token: s.token, verifyToken: s.verifyToken, appSecret: s.appSecret || null, legacy: false, canal: s.canal === "social" ? "social" : "whatsapp" };
    }
  }
  // conexión vieja (v0.2) como respaldo
  if (neg.whatsapp && neg.whatsapp.token && (!lineaId || String(neg.whatsapp.phoneNumberId) === String(lineaId))) {
    return { negocioId, negRef, neg, lineaId: String(neg.whatsapp.phoneNumberId), phoneNumberId: String(neg.whatsapp.phoneNumberId), token: neg.whatsapp.token, verifyToken: neg.whatsapp.verifyToken, appSecret: null, legacy: true };
  }
  return null;
}


/* ───────── Avisos push al equipo (v1.1) ─────────
   Los tokens viven en negocios/{id}/pushTokens/{hash} (solo el servidor los lee y escribe; las reglas no los exponen).
   Mensaje "solo datos": el service worker del panel arma la notificación. Los tokens vencidos se borran solos. */
async function avisarEquipo(negRef, aviso) {
  try {
    const snap = await negRef.collection("pushTokens").get();
    if (snap.empty) return { enviados: 0 };
    const docs = snap.docs, tokens = docs.map(d => d.data().token).filter(Boolean);
    if (!tokens.length) return { enviados: 0 };
    const data = { titulo: String(aviso.titulo || "CentralbotAr").slice(0, 80), cuerpo: String(aviso.cuerpo || "").slice(0, 160), convId: String(aviso.convId || ""), urgente: aviso.urgente ? "1" : "0", tag: "conv_" + String(aviso.convId || "x") };
    const r = await admin.messaging().sendEachForMulticast({ tokens, data, android: { priority: "high" }, webpush: { headers: { Urgency: "high", TTL: "86400" } } });
    let malos = 0;
    for (let i = 0; i < r.responses.length; i++) {
      const x = r.responses[i];
      if (!x.success && x.error && /registration-token-not-registered|invalid-registration-token|invalid-argument/.test(String(x.error.code))) { await docs[i].ref.delete(); malos++; }
    }
    return { enviados: r.successCount, borrados: malos };
  } catch (e) { console.error("avisarEquipo:", e && e.message || e); return { enviados: 0, error: String(e && e.message || e) }; }
}

function limpiarTelefono(t) { return String(t || "").replace(/\D/g, ""); }

module.exports = {
  admin, init, TZ, ADMIN_EMAIL, LIMITES, corsHeaders, resp, verificarUsuario, partesAR, mesClave, enHorario,
  reservarContador, devolverContador, sumarFaq, enviarTexto, enviarSocial, enviarPorLinea, enviarPlantilla, graphPost, firmaValida,
  buscarLineaPorPhone, cargarLinea, limpiarTelefono, avisarEquipo, variantesAR,
};
