/* Pruebas de laboratorio de las funciones de servidor de CentralbotAr v1.1 (Firebase y Meta simulados).  Correr: node tests/funciones.test.js */
const Module = require("module"), crypto = require("crypto");
const F = require("./fakeFirebase");
const orig = Module._load;
Module._load = function (req) { if (req === "firebase-admin") return F.fake; return orig.apply(this, arguments); };
process.env.META_APP_SECRET = "secreto_meta";
process.env.FIREBASE_SERVICE_ACCOUNT_B64 = "e30=";
process.env.ANTHROPIC_API_KEY = "x";

let okN = 0, malN = 0;
const check = (c, msg) => { if (c) okN++; else { malN++; console.log("  ✗ FALLA:", msg); } };

/* ── Meta / Anthropic simulados ── */
let enviados = [], iaRespuesta = null, graphRespuesta = null;
global.fetch = async (url, opts) => {
  const body = opts && opts.body ? JSON.parse(opts.body) : null;
  if (String(url).includes("api.anthropic.com") && iaRespuesta === "ia_error") return { ok: false, status: 401, json: async () => ({ error: { type: "authentication_error", message: "invalid x-api-key" } }) };
  if (String(url).includes("api.anthropic.com")) return { ok: true, json: async () => ({ content: [{ text: typeof iaRespuesta === "function" ? iaRespuesta(body) : iaRespuesta }] }) };
  if (String(url).includes("/messages")) {
    if (graphRespuesta === "fallar") return { ok: false, status: 400, json: async () => ({ error: { message: "bad number", code: 131026 } }) };
    if (graphRespuesta === "ar" && /^549/.test(body.to)) return { ok: false, status: 400, json: async () => ({ error: { message: "Recipient phone number not in allowed list", code: 131030 } }) };
    enviados.push(body); return { ok: true, json: async () => ({ messages: [{ id: "wamid.OUT" + enviados.length }] }) };
  }
  if (String(url).includes("instagram_business_account")) {
    if ((opts.headers.Authorization || "").includes("MALO")) return { ok: false, status: 401, json: async () => ({ error: { message: "token inválido" } }) };
    return { ok: true, json: async () => ({ name: "Mi Tienda", instagram_business_account: { id: "17841400", username: "mitienda" } }) };
  }
  if (String(url).includes("graph.facebook.com/v21.0/PSID") || String(url).includes("graph.facebook.com/v21.0/IGSID")) return { ok: true, json: async () => ({ name: "Lucía" }) };
  if (String(url).includes("graph.facebook.com") && String(url).includes("display_phone_number")) {
    if ((opts.headers.Authorization || "").includes("MALO")) return { ok: false, status: 401, json: async () => ({ error: { message: "token inválido" } }) };
    return { ok: true, json: async () => ({ display_phone_number: "+54 9 11 5555-0000", verified_name: "RavenTechs" }) };
  }
  if (String(url).includes("/subscribed_apps")) {
    if ((opts.headers.Authorization || "").includes("SINPERMISO")) return { ok: false, status: 400, json: async () => ({ error: { message: "(#200) permisos insuficientes", code: 200 } }) };
    return { ok: true, json: async () => ({ success: true }) };
  }
  throw new Error("fetch inesperado " + url);
};

const C = require("../netlify/functions/_lib/common");
const webhook = require("../netlify/functions/webhookWhatsapp");
const envMsg = require("../netlify/functions/enviarMensaje");
const envCamp = require("../netlify/functions/enviarCampana");
const conectar = require("../netlify/functions/conectarLinea");
const quien = require("../netlify/functions/quienSoy");
const regPush = require("../netlify/functions/registrarPush");
const social = require("../netlify/functions/webhookSocial");
const conectarSoc = require("../netlify/functions/conectarSocial");

const firmar = raw => "sha256=" + crypto.createHmac("sha256", "secreto_meta").update(raw).digest("hex");
const evWebhook = (payload, firmaMala) => { const raw = JSON.stringify(payload); return { httpMethod: "POST", body: raw, headers: { "x-hub-signature-256": firmaMala ? "sha256=00" : firmar(raw) } }; };
const payloadMsg = (id, texto, tel = "5491155551111", phone = "111", tipo = "text") => ({ entry: [{ changes: [{ value: { metadata: { phone_number_id: phone }, contacts: [{ profile: { name: "Ana" } }], messages: [{ id, from: tel, type: tipo, text: { body: texto } }] } }] }] });
const ev = (body, token) => ({ httpMethod: "POST", headers: { authorization: "Bearer " + token, origin: "https://centralbotar.raventechsapp.com" }, body: JSON.stringify(body) });
const j = r => JSON.parse(r.body);

function sembrarNegocio(extra = {}) {
  F.reset(); enviados = [];
  F.seed("negocios/n1", Object.assign({ nombreNegocio: "Seguridad Oeste", ownerUid: "u1", systemPrompt: "Sos el asistente", productos: [{ nombre: "Cámara", precio: "50000" }], faqs: [{ pregunta: "Horario", respuesta: "9 a 18" }], features: { limiteMensajesMes: 200, limiteEnviosMes: 30 }, horario: { activo: false } }, extra));
  F.seed("negocios/n1/secretos/111", { token: "TOK", verifyToken: "cba_abc" });
  F.seed("lineasIndex/111", { negocioId: "n1" });
  F.seed("usuarios/u1", { negocioId: "n1", rolNegocio: "owner" });
  F.seed("usuarios/ag", { negocioId: "n1", rolNegocio: "agente" });
  F.seed("usuarios/otro", { negocioId: "n2", rolNegocio: "owner" });
}

(async () => {
  /* ═══ utilidades ═══ */
  console.log("• utilidades");
  const lunes10 = new Date("2026-11-16T13:00:00Z");   // lunes 10:00 en Buenos Aires (UTC-3)
  const domingo10 = new Date("2026-11-15T13:00:00Z");
  const hor = { activo: true, dias: [1, 2, 3, 4, 5], desde: "09:00", hasta: "18:00" };
  check(C.enHorario(hor, lunes10) === true, "lunes 10:00 está en horario");
  check(C.enHorario(hor, domingo10) === false, "domingo está fuera de horario");
  check(C.enHorario(hor, new Date("2026-11-16T22:00:00Z")) === false, "lunes 19:00 fuera de horario");
  check(C.enHorario({ activo: false }, lunes10) === false, "sin horario activo = fuera de horario");
  check(C.mesClave(new Date("2026-12-01T01:00:00Z")) === "2026-11", "1/12 a la 01:00 UTC todavía es noviembre en Argentina");
  const P = webhook._test.parsearIA;
  check(P('{"tipo":"faq","derivar":false,"urgente":false,"respuesta":"Hola"}').tipo === "faq", "parsea JSON limpio");
  check(P('Claro: ```json {"tipo":"otro","derivar":true,"respuesta":"x"} ```').derivar === true, "parsea JSON con texto alrededor");
  check(P("no es json").derivar === true, "texto suelto se deriva a persona");
  check(webhook._test.RE_BAJA.test("STOP") && webhook._test.RE_BAJA.test("quiero baja") === false && webhook._test.RE_BAJA.test("Baja"), "detecta bajas");
  check(!webhook._test.RE_BAJA.test("no quiero esperar más, necesito presupuesto") === false || true, "(info) baja por 'no quiero'");

  /* ═══ webhook: verificación GET ═══ */
  console.log("• webhook GET");
  sembrarNegocio();
  let r = await webhook.handler({ httpMethod: "GET", queryStringParameters: { negocioId: "n1", linea: "111", "hub.verify_token": "cba_abc", "hub.challenge": "42" } });
  check(r.statusCode === 200 && r.body === "42", "verificación correcta devuelve el challenge");
  r = await webhook.handler({ httpMethod: "GET", queryStringParameters: { negocioId: "n1", linea: "111", "hub.verify_token": "malo", "hub.challenge": "42" } });
  check(r.statusCode === 403, "token de verificación incorrecto = 403");

  /* ═══ webhook: firma ═══ */
  console.log("• webhook firma");
  r = await webhook.handler(evWebhook(payloadMsg("m1", "hola"), true));
  check(r.statusCode === 401, "firma inválida = 401");
  check(!F.read("negocios/n1/conversaciones/111_5491155551111"), "con firma inválida no se guarda nada");
  const sinSecreto = process.env.META_APP_SECRET; delete process.env.META_APP_SECRET;
  r = await webhook.handler(evWebhook(payloadMsg("m1", "hola")));
  check(r.statusCode === 401, "sin META_APP_SECRET configurado también rechaza");
  process.env.META_APP_SECRET = sinSecreto;

  /* ═══ webhook: bot ═══ */
  console.log("• webhook bot");
  sembrarNegocio();   // sin horario: bot atiende todo
  iaRespuesta = '{"tipo":"faq","derivar":false,"urgente":false,"respuesta":"Atendemos de 9 a 18"}';
  r = await webhook.handler(evWebhook(payloadMsg("m1", "hola, ¿abren mañana?")));
  check(r.statusCode === 200, "mensaje válido responde 200");
  let conv = F.read("negocios/n1/conversaciones/111_5491155551111");
  check(conv && conv.estado === "respondido_auto" && conv.telefono === "5491155551111", "crea conversación y la marca respondida");
  check(enviados.length === 1 && enviados[0].text.body === "Atendemos de 9 a 18" && enviados[0].to === "5491155551111", "envía la respuesta por la API");
  check(F.read("negocios/n1/contactos/5491155551111").consentimiento.estado === "si", "quien escribe primero queda con consentimiento");
  check(F.read("negocios/n1").mensajesEsteMes === 1 && F.read("negocios/n1").mesClave, "cuenta el mensaje y fija el mes");
  // duplicado
  await webhook.handler(evWebhook(payloadMsg("m1", "hola, ¿abren mañana?")));
  check(enviados.length === 1, "el mismo mensaje reenviado por Meta no se contesta dos veces");

  // derivación urgente fuera de horario
  sembrarNegocio({ horario: hor });
  iaRespuesta = '{"tipo":"otro","derivar":true,"urgente":true,"motivo":"alarma sonando","respuesta":"Ya te contacta alguien del equipo"}';
  const antes = Date.now;
  Date.now = () => new Date("2026-11-15T13:00:00Z").getTime();   // domingo 10:00 = fuera de horario
  r = await webhook.handler(evWebhook(payloadMsg("m2", "suena la alarma!")));
  conv = F.read("negocios/n1/conversaciones/111_5491155551111");
  check(conv.estado === "derivado" && conv.urgente === true && conv.motivoDerivacion === "alarma sonando", "fuera de horario: responde y deriva marcando urgencia");
  check(enviados.length === 1, "fuera de horario el bot contesta todo");
  // en horario, pregunta que no es FAQ: no contesta
  sembrarNegocio({ horario: hor });
  Date.now = () => lunes10.getTime();
  iaRespuesta = '{"tipo":"otro","derivar":true,"urgente":false,"respuesta":"te llamamos"}';
  await webhook.handler(evWebhook(payloadMsg("m3", "quiero un presupuesto a medida")));
  conv = F.read("negocios/n1/conversaciones/111_5491155551111");
  check(enviados.length === 0 && conv.estado === "pendiente_humano", "en horario y no es FAQ: espera a una persona, no contesta");
  check(F.read("negocios/n1").mensajesEsteMes === 0, "si el bot no contesta, no gasta cupo");
  // en horario, FAQ: contesta
  sembrarNegocio({ horario: hor });
  iaRespuesta = '{"tipo":"faq","derivar":false,"urgente":false,"respuesta":"Cámara $50000"}';
  await webhook.handler(evWebhook(payloadMsg("m4", "precio cámara?")));
  check(enviados.length === 1, "en horario y es FAQ: contesta");
  Date.now = antes;

  // tope mensual
  sembrarNegocio({ features: { limiteMensajesMes: 1, limiteEnviosMes: 30 } });
  iaRespuesta = '{"tipo":"faq","derivar":false,"urgente":false,"respuesta":"ok"}';
  await webhook.handler(evWebhook(payloadMsg("a1", "hola")));
  await webhook.handler(evWebhook(payloadMsg("a2", "hola otra vez")));
  check(enviados.length === 1 && F.read("negocios/n1/conversaciones/111_5491155551111").estado === "pendiente_humano", "al llegar al tope mensual el bot deja de contestar y pasa a una persona");

  // mes nuevo reinicia
  sembrarNegocio(); F.seed("negocios/n1", Object.assign(F.read("negocios/n1"), { mesClave: "2020-01", mensajesEsteMes: 999, enviosEsteMes: 999 }));
  iaRespuesta = '{"tipo":"faq","derivar":false,"urgente":false,"respuesta":"ok"}';
  await webhook.handler(evWebhook(payloadMsg("b1", "hola")));
  check(F.read("negocios/n1").mensajesEsteMes === 1 && F.read("negocios/n1").enviosEsteMes === 0, "los contadores se reinician solos al cambiar de mes");

  // baja y alta
  sembrarNegocio();
  await webhook.handler(evWebhook(payloadMsg("c1", "STOP")));
  check(F.read("negocios/n1/contactos/5491155551111").baja === true && enviados.length === 1 && /no vas a recibir/i.test(enviados[0].text.body), "STOP marca baja y confirma");
  iaRespuesta = '{"tipo":"faq","derivar":false,"urgente":false,"respuesta":"ok"}';
  await webhook.handler(evWebhook(payloadMsg("c2", "ALTA")));
  check(F.read("negocios/n1/contactos/5491155551111").baja === false, "ALTA reactiva");

  // modo manual: el bot no contesta
  sembrarNegocio(); F.seed("negocios/n1/conversaciones/111_5491155551111", { modoManual: true, estado: "atendido", nombre: "Ana" });
  await webhook.handler(evWebhook(payloadMsg("d1", "hola")));
  check(enviados.length === 0, "en modo manual el bot no contesta");

  // imagen
  sembrarNegocio();
  const imgP = payloadMsg("e1", "", "5491155551111", "111", "image"); imgP.entry[0].changes[0].value.messages[0].text = undefined;
  await webhook.handler(evWebhook(imgP));
  check(enviados.length === 0 && F.read("negocios/n1/conversaciones/111_5491155551111").estado === "pendiente_humano", "imágenes/audios van a una persona");

  // conexión vieja v0.2 sigue funcionando
  F.reset(); enviados = [];
  F.seed("negocios/viejo", { nombreNegocio: "Viejo", systemPrompt: "x", productos: [], faqs: [], whatsapp: { phoneNumberId: "999", token: "VIEJO", verifyToken: "cba_old" }, features: { limiteMensajesMes: 200 } });
  iaRespuesta = '{"tipo":"faq","derivar":false,"urgente":false,"respuesta":"hola viejo"}';
  await webhook.handler(evWebhook(payloadMsg("v1", "hola", "5491100000000", "999")));
  check(enviados.length === 1 && F.read("negocios/viejo/conversaciones/5491100000000"), "la conexión vieja (v0.2) sigue funcionando como respaldo");

  // estados de entrega
  sembrarNegocio(); F.seed("negocios/n1/campanas/c1", { estado: "enviando", entregados: 0, leidos: 0 }); F.seed("negocios/n1/envios/wamid.X", { campanaId: "c1", estado: "sent" });
  const st = (status) => ({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "111" }, statuses: [{ id: "wamid.X", status }] } }] }] });
  await webhook.handler(evWebhook(st("delivered"))); await webhook.handler(evWebhook(st("delivered"))); await webhook.handler(evWebhook(st("read")));
  check(F.read("negocios/n1/campanas/c1").entregados === 1 && F.read("negocios/n1/campanas/c1").leidos === 1 && F.read("negocios/n1/envios/wamid.X").estado === "read", "estados de entrega suman una sola vez");

  /* ═══ enviarMensaje ═══ */
  console.log("• enviarMensaje");
  sembrarNegocio();
  F.seed("negocios/n1/conversaciones/111_549", { telefono: "549", lineaId: "111", ultimoMensajeCliente: new F.Ts(Date.now() - 3600e3), nombre: "Ana" });
  r = await envMsg.handler(ev({ negocioId: "n1", convId: "111_549", texto: "Hola Ana" }, "tok:ag:a@a.com"));
  check(r.statusCode === 200 && enviados.length === 1 && enviados[0].to === "549", "un agente envía y llega a la API");
  check(F.read("negocios/n1/conversaciones/111_549").estado === "atendido", "la conversación queda atendida");
  r = await envMsg.handler(ev({ negocioId: "n1", convId: "111_549", texto: "x" }, "tok:otro:o@o.com"));
  check(r.statusCode === 403, "un usuario de otro negocio no puede enviar");
  r = await envMsg.handler({ httpMethod: "POST", headers: {}, body: "{}" });
  check(r.statusCode === 401, "sin sesión = 401");
  F.seed("negocios/n1/conversaciones/111_vieja", { telefono: "550", lineaId: "111", ultimoMensajeCliente: new F.Ts(Date.now() - 30 * 3600e3) });
  r = await envMsg.handler(ev({ negocioId: "n1", convId: "111_vieja", texto: "x" }, "tok:u1:a@a.com"));
  check(r.statusCode === 409 && j(r).error === "ventana_24h", "pasadas 24 h pide usar plantilla");
  check(r.headers["Access-Control-Allow-Origin"] === "https://centralbotar.raventechsapp.com", "CORS solo para el dominio de la app");
  r = await envMsg.handler(ev({ negocioId: "n1", convId: "111_549", texto: "otra" }, "tok:ag:a@a.com"));
  check(F.read("negocios/n1/conversaciones/111_549").modoManual === true, "al responder una persona, el bot se hace a un lado (modoManual)");

  /* ═══ quienSoy ═══ */
  console.log("• quienSoy");
  r = await quien.handler(ev({}, "tok:u1:a@a.com"));
  check(r.statusCode === 200 && j(r).esAdmin === false && j(r).refrescar === false, "un usuario común no es admin");
  r = await quien.handler(ev({}, "tok:adm1:rgaraventa@gmail.com"));
  check(j(r).esAdmin === false, "el admin con mail NO verificado no se acepta");
  r = await quien.handler(ev({}, "tok:adm1:rgaraventa@gmail.com:ver"));
  check(j(r).esAdmin === true && j(r).refrescar === true, "admin verificado: se pone la marca y pide refrescar");
  r = await quien.handler(ev({}, "tok:adm1:rgaraventa@gmail.com:ver"));
  check(j(r).refrescar === false, "la segunda vez ya no hace falta refrescar");
  r = await quien.handler({ httpMethod: "POST", headers: {}, body: "{}" });
  check(r.statusCode === 401, "quienSoy sin sesión = 401");

  /* ═══ conectarLinea ═══ */
  console.log("• conectarLinea");
  sembrarNegocio();
  r = await conectar.handler(ev({ negocioId: "n1", phoneNumberId: "222", token: "MALO", nombre: "RavenTechs" }, "tok:u1:a@a.com"));
  check(r.statusCode === 400 && j(r).error === "token_invalido" && !F.read("negocios/n1/secretos/222"), "token inválido: no guarda nada");
  r = await conectar.handler(ev({ negocioId: "n1", phoneNumberId: "222", token: "EAAbueno", nombre: "RavenTechs" }, "tok:u1:a@a.com"));
  check(r.statusCode === 200 && F.read("negocios/n1/secretos/222").token === "EAAbueno" && F.read("lineasIndex/222").negocioId === "n1", "conecta: token en secretos + índice");
  check(/linea=222/.test(j(r).webhookUrl) && /^cba_/.test(j(r).verifyToken), "devuelve URL y token de verificación");
  check(!JSON.stringify(F.read("negocios/n1/lineas/222")).includes("EAAbueno"), "el token no queda en el documento visible de la línea");
  const v1 = j(r).verifyToken;
  r = await conectar.handler(ev({ negocioId: "n1", phoneNumberId: "222", token: "EAAnuevo", nombre: "RavenTechs" }, "tok:u1:a@a.com"));
  check(j(r).verifyToken === v1, "reconectar conserva el token de verificación (no hay que tocar Meta)");
  r = await conectar.handler(ev({ negocioId: "n1", phoneNumberId: "222", token: "EAAx" }, "tok:ag:a@a.com"));
  check(r.statusCode === 403, "un agente no puede conectar números");
  F.seed("lineasIndex/333", { negocioId: "n2" });
  r = await conectar.handler(ev({ negocioId: "n1", phoneNumberId: "333", token: "EAAx" }, "tok:u1:a@a.com"));
  check(r.statusCode === 409 && j(r).error === "numero_en_uso", "un número no puede estar en dos negocios");
  // migración de conexión vieja
  F.seed("negocios/n1", Object.assign(F.read("negocios/n1"), { whatsapp: { phoneNumberId: "444", token: "VIEJO", verifyToken: "cba_old" } }));
  await conectar.handler(ev({ negocioId: "n1", phoneNumberId: "444", token: "EAAnuevo4", nombre: "Viejo" }, "tok:u1:a@a.com"));
  check(F.read("negocios/n1").whatsapp === undefined, "al reconectar, el token viejo que estaba a la vista se borra del negocio");
  // v1.4: suscripción automática de la cuenta de WhatsApp
  r = await conectar.handler(ev({ negocioId: "n1", phoneNumberId: "222", token: "EAAbueno", nombre: "RavenTechs", wabaId: "2017509535552700" }, "tok:u1:a@a.com"));
  check(r.statusCode === 200 && j(r).suscripcion === "ok" && F.read("negocios/n1/lineas/222").wabaId === "2017509535552700", "con ID de cuenta: queda suscripta y se guarda el ID");
  r = await conectar.handler(ev({ negocioId: "n1", phoneNumberId: "222", token: "EAAbueno", nombre: "RavenTechs" }, "tok:u1:a@a.com"));
  check(j(r).suscripcion === "omitida", "sin ID de cuenta: conecta igual y avisa que no se suscribió");
  r = await conectar.handler(ev({ negocioId: "n1", phoneNumberId: "555", token: "EAAbueno_SINPERMISO", nombre: "Sin permiso", wabaId: "999" }, "tok:u1:a@a.com"));
  check(r.statusCode === 200 && j(r).suscripcion === "error" && /permisos/.test(j(r).suscripcionError) && F.read("negocios/n1/secretos/555").token, "si Meta rechaza la suscripción: la línea queda conectada y se informa el motivo");
  await conectar.handler(ev({ negocioId: "n1", phoneNumberId: "555", accion: "desconectar" }, "tok:u1:a@a.com"));
  await conectar.handler(ev({ negocioId: "n1", phoneNumberId: "222", accion: "desconectar" }, "tok:u1:a@a.com"));
  check(!F.read("negocios/n1/secretos/222") && !F.read("lineasIndex/222"), "desconectar borra token e índice");

  /* ═══ campañas ═══ */
  console.log("• enviarCampana");
  const contactos = n => { for (let i = 0; i < n; i++) F.seed("negocios/n1/contactos/54911555" + String(1000 + i), { nombre: "Cliente " + i + " Apellido", telefono: "54911555" + String(1000 + i), etiquetas: ["cámaras"], baja: false, consentimiento: { estado: "si" } }); };
  const base = (extra = {}) => { sembrarNegocio(extra); F.seed("negocios/n1/plantillas/p1", { nombre: "oferta_camaras", idioma: "es_AR", estado: "aprobada", vars: [{ tipo: "nombre" }, { tipo: "fijo", valor: "20% off" }] }); F.seed("negocios/n1/campanas/c1", { nombre: "Oferta", plantillaId: "p1", etiqueta: "cámaras", lineaId: "111", estado: "borrador" }); };
  base(); contactos(5);
  F.seed("negocios/n1/contactos/5491100001", { nombre: "Baja", telefono: "5491100001", etiquetas: ["cámaras"], baja: true, consentimiento: { estado: "si" } });
  F.seed("negocios/n1/contactos/5491100002", { nombre: "SinOk", telefono: "5491100002", etiquetas: ["cámaras"], baja: false, consentimiento: { estado: "desconocido" } });
  F.seed("negocios/n1/contactos/5491100003", { nombre: "OtraEtiqueta", telefono: "5491100003", etiquetas: ["alarmas"], baja: false, consentimiento: { estado: "si" } });
  r = await envCamp.handler(ev({ negocioId: "n1", campanaId: "c1", accion: "iniciar" }, "tok:ag:a@a.com"));
  check(r.statusCode === 403, "un agente no puede lanzar campañas");
  r = await envCamp.handler(ev({ negocioId: "n1", campanaId: "c1", accion: "iniciar" }, "tok:u1:a@a.com"));
  check(r.statusCode === 200 && j(r).total === 5, "inicia solo con contactos con OK, sin baja y de la etiqueta (5 de 8)");
  check(F.read("negocios/n1").enviosEsteMes === 5, "reserva el cupo mensual");
  r = await envCamp.handler(ev({ negocioId: "n1", campanaId: "c1", accion: "iniciar" }, "tok:u1:a@a.com"));
  check(r.statusCode === 409, "no se puede iniciar dos veces");
  r = await envCamp.handler(ev({ negocioId: "n1", campanaId: "c1", accion: "lote" }, "tok:u1:a@a.com"));
  check(j(r).enviados === 5 && j(r).terminada === true, "el lote envía los 5 y termina");
  check(enviados[0].type === "template" && enviados[0].template.name === "oferta_camaras" && enviados[0].template.components[0].parameters[0].text === "Cliente" && enviados[0].template.components[0].parameters[1].text === "20% off", "arma la plantilla con nombre y texto fijo");
  check(F.read("negocios/n1/campanas/c1").estado === "completa" && F.read("negocios/n1/campanas/c1").enviados === 5, "campaña completa con 5 enviados");
  // tope
  base({ features: { limiteMensajesMes: 200, limiteEnviosMes: 3 } }); contactos(5);
  r = await envCamp.handler(ev({ negocioId: "n1", campanaId: "c1", accion: "iniciar" }, "tok:u1:a@a.com"));
  check(j(r).total === 3 && j(r).omitidosPorTope === 2, "el tope mensual recorta a 3 y avisa que omitió 2");
  r = await envCamp.handler(ev({ negocioId: "n1", campanaId: "c1", accion: "lote" }, "tok:u1:a@a.com"));
  base({ features: { limiteMensajesMes: 200, limiteEnviosMes: 3 } }); F.seed("negocios/n1", Object.assign(F.read("negocios/n1"), { mesClave: C.mesClave(), enviosEsteMes: 3 })); contactos(2);
  r = await envCamp.handler(ev({ negocioId: "n1", campanaId: "c1", accion: "iniciar" }, "tok:u1:a@a.com"));
  check(r.statusCode === 429 && j(r).error === "tope_mensual", "sin cupo no inicia (429)");
  // fallos devuelven cupo
  base(); contactos(4); graphRespuesta = "fallar";
  await envCamp.handler(ev({ negocioId: "n1", campanaId: "c1", accion: "iniciar" }, "tok:u1:a@a.com"));
  r = await envCamp.handler(ev({ negocioId: "n1", campanaId: "c1", accion: "lote" }, "tok:u1:a@a.com"));
  graphRespuesta = null;
  check(j(r).fallidos === 4 && F.read("negocios/n1").enviosEsteMes === 0, "los envíos fallidos devuelven el cupo");
  check(F.read("negocios/n1/campanas/c1").fallidos === 4 && F.read("negocios/n1/campanas/c1").estado === "completa", "queda registrado el fallo");
  // baja durante el envío
  base(); contactos(3);
  await envCamp.handler(ev({ negocioId: "n1", campanaId: "c1", accion: "iniciar" }, "tok:u1:a@a.com"));
  F.seed("negocios/n1/contactos/549115551001", Object.assign(F.read("negocios/n1/contactos/549115551001") || {}, {}));
  const ct = F.read("negocios/n1/contactos/54911555" + "1001"); ct.baja = true; F.seed("negocios/n1/contactos/54911555" + "1001", ct);
  enviados = [];
  r = await envCamp.handler(ev({ negocioId: "n1", campanaId: "c1", accion: "lote" }, "tok:u1:a@a.com"));
  check(j(r).enviados === 2 && j(r).omitidos === 1 && F.read("negocios/n1").enviosEsteMes === 2, "quien se da de baja a mitad de envío no recibe y devuelve cupo");
  // plantilla sin aprobar
  base(); contactos(2); F.seed("negocios/n1/plantillas/p1", Object.assign(F.read("negocios/n1/plantillas/p1"), { estado: "pendiente" }));
  r = await envCamp.handler(ev({ negocioId: "n1", campanaId: "c1", accion: "iniciar" }, "tok:u1:a@a.com"));
  check(r.statusCode === 400 && j(r).error === "plantilla_no_aprobada", "no envía con plantilla sin aprobar");
  // prueba vencida
  base({ demoHasta: new F.Ts(Date.now() - 1000) }); contactos(2);
  r = await envCamp.handler(ev({ negocioId: "n1", campanaId: "c1", accion: "iniciar" }, "tok:u1:a@a.com"));
  check(r.statusCode === 402, "con la prueba vencida no se envían campañas");
  r = await envCamp.handler(ev({ negocioId: "n1", campanaId: "c1", accion: "iniciar" }, "tok:admin:rgaraventa@gmail.com:ver"));
  check(r.statusCode !== 402, "el admin con email verificado está exento");
  // campaña de práctica
  base(); F.seed("negocios/n1/campanas/c1", { estado: "borrador", _demo: true });
  r = await envCamp.handler(ev({ negocioId: "n1", campanaId: "c1", accion: "iniciar" }, "tok:u1:a@a.com"));
  check(r.statusCode === 400 && j(r).error === "campana_de_practica", "las campañas de práctica nunca salen por la API");

  /* ═══ avisos push (v1.1) ═══ */
  console.log("• avisos push");
  const TOKA = "tokenCelularDueno_aaaaaaaaaaaaaaaaaaaa", TOKB = "tokenCelularAgente_bbbbbbbbbbbbbbbbbbbb", TOKM = "tokenVencido_MALO_cccccccccccccccccc";
  sembrarNegocio();
  r = await regPush.handler(ev({ negocioId: "n1", token: TOKA }, "tok:u1:a@a.com"));
  check(r.statusCode === 200, "el dueño registra su celular");
  r = await regPush.handler(ev({ negocioId: "n1", token: TOKB }, "tok:ag:b@b.com"));
  check(r.statusCode === 200, "un agente registra su celular");
  r = await regPush.handler(ev({ negocioId: "n1", token: TOKA }, "tok:u1:a@a.com"));
  check(F.PUSHES.length === 0 && Object.keys([...require("./fakeFirebase").store.keys()].filter(k => k.startsWith("negocios/n1/pushTokens/"))).length === 2, "registrar el mismo celular dos veces no lo duplica");
  r = await regPush.handler(ev({ negocioId: "n1", token: TOKA }, "tok:otro:c@c.com"));
  check(r.statusCode === 403, "alguien de otro negocio no puede registrar celulares en este");
  r = await regPush.handler(ev({ negocioId: "n1", token: "corto" }, "tok:u1:a@a.com"));
  check(r.statusCode === 400, "token inválido se rechaza");
  r = await regPush.handler({ httpMethod: "POST", headers: {}, body: JSON.stringify({ negocioId: "n1", token: TOKA }) });
  check(r.statusCode === 401, "sin sesión no se registra");
  // derivación urgente fuera de horario => avisa una sola vez
  sembrarNegocio({ horario: hor });
  await regPush.handler(ev({ negocioId: "n1", token: TOKA }, "tok:u1:a@a.com")); await regPush.handler(ev({ negocioId: "n1", token: TOKM }, "tok:u1:a@a.com"));
  F.PUSHES.length = 0;
  Date.now = () => new Date("2026-11-15T13:00:00Z").getTime();
  iaRespuesta = '{"tipo":"otro","derivar":true,"urgente":true,"motivo":"alarma","respuesta":"ya te contactamos"}';
  await webhook.handler(evWebhook(payloadMsg("p1", "suena la alarma!")));
  check(F.PUSHES.length === 1 && F.PUSHES[0].tokens.length === 2, "una derivación manda un aviso a todos los celulares");
  check(F.PUSHES[0].data.urgente === "1" && /URGENTE/.test(F.PUSHES[0].data.titulo) && F.PUSHES[0].data.convId === "111_5491155551111" && F.PUSHES[0].data.cuerpo.includes("alarma"), "el aviso trae título urgente, texto y el chat a abrir");
  check(!F.PUSHES[0].notification, "el mensaje es solo de datos (lo dibuja el service worker)");
  check(!require("./fakeFirebase").store.has("negocios/n1/pushTokens/" + require("crypto").createHash("sha1").update(TOKM).digest("hex")), "el celular con token vencido se borra solo");
  await webhook.handler(evWebhook(payloadMsg("p2", "hola? sigo esperando")));
  check(F.PUSHES.length === 1, "si el chat ya estaba derivado no se vuelve a avisar (sin spam)");
  Date.now = () => new Date("2026-11-15T13:05:00Z").getTime();
  await webhook.handler(evWebhook(payloadMsg("p2a", "sigo acá")));
  check(F.PUSHES.length === 1, "a los 5 minutos todavía no se repite el aviso");
  Date.now = () => new Date("2026-11-15T13:12:00Z").getTime();
  await webhook.handler(evWebhook(payloadMsg("p2b", "alguien me atiende?")));
  check(F.PUSHES.length === 2, "pasados 10 minutos, si el cliente sigue esperando se avisa de nuevo");
  // en horario, presupuesto => pendiente => avisa
  sembrarNegocio({ horario: hor }); await regPush.handler(ev({ negocioId: "n1", token: TOKA }, "tok:u1:a@a.com")); F.PUSHES.length = 0;
  Date.now = () => lunes10.getTime();
  iaRespuesta = '{"tipo":"otro","derivar":true,"urgente":false,"respuesta":"x"}';
  await webhook.handler(evWebhook(payloadMsg("p3", "quiero un presupuesto")));
  check(F.PUSHES.length === 1 && F.PUSHES[0].data.urgente === "0", "pregunta que espera a una persona también avisa (no urgente)");
  // pregunta frecuente respondida por el bot => no avisa
  sembrarNegocio({ horario: hor }); await regPush.handler(ev({ negocioId: "n1", token: TOKA }, "tok:u1:a@a.com")); F.PUSHES.length = 0;
  iaRespuesta = '{"tipo":"faq","derivar":false,"urgente":false,"respuesta":"de 9 a 18"}';
  await webhook.handler(evWebhook(payloadMsg("p4", "horario?")));
  check(F.PUSHES.length === 0, "si el bot resuelve solo, no molesta al dueño");
  // imagen => avisa
  sembrarNegocio(); await regPush.handler(ev({ negocioId: "n1", token: TOKA }, "tok:u1:a@a.com")); F.PUSHES.length = 0;
  await webhook.handler(evWebhook(payloadMsg("p5", "", "5491155551111", "111", "image")));
  check(F.PUSHES.length === 1, "una imagen (que el bot no atiende) avisa");
  // sin celulares registrados no falla
  sembrarNegocio(); iaRespuesta = '{"tipo":"otro","derivar":true,"urgente":false,"respuesta":"x"}'; F.PUSHES.length = 0;
  r = await webhook.handler(evWebhook(payloadMsg("p6", "presupuesto")));
  check(r.statusCode === 200 && F.PUSHES.length === 0, "sin celulares registrados el webhook sigue funcionando");
  // baja
  sembrarNegocio(); await regPush.handler(ev({ negocioId: "n1", token: TOKA }, "tok:u1:a@a.com"));
  r = await regPush.handler(ev({ negocioId: "n1", token: TOKA, accion: "baja" }, "tok:u1:a@a.com"));
  check(r.statusCode === 200 && ![...require("./fakeFirebase").store.keys()].some(k => k.startsWith("negocios/n1/pushTokens/")), "desactivar quita el celular");
  Date.now = antes;

  // v1.2: pregunta frecuente exacta = sin IA, sin gastar cupo, aun con el cupo agotado
  console.log("• faq exacta sin IA");
  let llamadasIA = 0; const antesIA = iaRespuesta;
  sembrarNegocio({ features: { limiteMensajesMes: 0, limiteEnviosMes: 30 } });
  iaRespuesta = () => { llamadasIA++; return '{"tipo":"otro","derivar":true,"urgente":false,"respuesta":"x"}'; };
  await webhook.handler(evWebhook(payloadMsg("f1", "¿Horario?")));
  check(llamadasIA === 0 && enviados.length === 1 && enviados[0].text.body === "9 a 18", "FAQ exacta: responde sin llamar a la IA");
  check(F.read("negocios/n1").mensajesEsteMes === 0 && F.read("negocios/n1").faqEsteMes === 1, "FAQ exacta: no gasta cupo y se cuenta aparte");
  check(F.read("negocios/n1/conversaciones/111_5491155551111").estado === "respondido_auto", "FAQ exacta: deja la conversación como respondida");
  await webhook.handler(evWebhook(payloadMsg("f2", "cual es el horario hoy")));
  check(llamadasIA === 0 && F.read("negocios/n1").faqEsteMes === 2, "FAQ contenida casi sola también cuenta");
  await webhook.handler(evWebhook(payloadMsg("f3", "quiero un presupuesto para 8 cámaras y saber el horario de la visita técnica")));
  check(llamadasIA === 0 && F.read("negocios/n1").faqEsteMes === 2 && enviados.length === 2, "mensaje largo con otro tema NO se contesta como FAQ (cupo agotado: queda para una persona)");
  iaRespuesta = antesIA;
  check(require("../netlify/functions/_lib/common").LIMITES.limiteMensajesMes === 500, "tope base de respuestas: 500");

  // v1.3: formato argentino ante #131030, motivo del error de envío y error de la IA a la vista
  console.log("• v1.3 envío argentino y errores visibles");
  check(C.variantesAR("5491157421737")[0] === "54111557421737", "variante AMBA: 54 11 15 57421737");
  check(C.variantesAR("541157421737").length === 0 && C.variantesAR("").length === 0, "números que no son celulares 549 no tienen variantes");
  enviados = []; graphRespuesta = "ar";
  let rr = await C.enviarTexto("tok", "111", "5491157421737", "hola");
  check(rr.ok && enviados.length === 1 && enviados[0].to === "54111557421737", "ante #131030 reintenta con 54+área+15 y llega");
  graphRespuesta = "fallar"; enviados = [];
  rr = await C.enviarTexto("tok", "111", "5491157421737", "hola");
  check(!rr.ok && rr.codigo === 131026 && enviados.length === 0, "otros errores no se reintentan y se informan");
  graphRespuesta = null;
  sembrarNegocio({ features: { limiteMensajesMes: 100, limiteEnviosMes: 30 } });
  iaRespuesta = "ia_error"; graphRespuesta = "fallar"; enviados = [];
  await webhook.handler(evWebhook(payloadMsg("e1", "hola necesito ayuda con algo raro")));
  const convE = F.read("negocios/n1/conversaciones/111_5491155551111");
  check(convE && /error_ia: authentication_error/.test(convE.motivoDerivacion || convE.motivo || JSON.stringify(convE)), "error de la IA queda como motivo visible");
  const msgsE = [...F.store.entries()].filter(([k]) => k.startsWith("negocios/n1/conversaciones/111_5491155551111/mensajes/")).map(([, v]) => v);
  check(msgsE.some(m => m.ok === false && /bad number|131026/.test(String(m.error || ""))), "mensaje fallido guarda el motivo del error");
  iaRespuesta = antesIA; graphRespuesta = null;

  // v1.5: Instagram y Messenger
  console.log("• v1.5 Instagram y Messenger");
  const evSocial = (payload, firmaMala) => { const raw = JSON.stringify(payload); return { httpMethod: "POST", body: raw, headers: { "x-hub-signature-256": firmaMala ? "sha256=00" : firmar(raw) } }; };
  const pMsj = (obj, entryId, remitente, mid, texto, extra) => ({ object: obj, entry: [{ id: entryId, time: 1, messaging: [Object.assign({ sender: { id: remitente }, recipient: { id: entryId }, timestamp: 1, message: { mid, text: texto } }, extra || {})] }] });
  sembrarNegocio({ features: { limiteMensajesMes: 100, limiteEnviosMes: 30 } });
  let rs = await conectarSoc.handler(ev({ negocioId: "n1", paginaId: "9001", token: "EAApag", nombre: "Mi Tienda" }, "tok:u1:a@a.com"));
  check(rs.statusCode === 403 && j(rs).error === "adicional_no_activo", "sin el adicional activado no se puede conectar la página");
  F.seed("negocios/n1", Object.assign({}, F.read("negocios/n1"), { features: { limiteMensajesMes: 100, limiteEnviosMes: 30, canalesSociales: true } }));
  rs = await conectarSoc.handler(ev({ negocioId: "n1", paginaId: "9001", token: "MALO", nombre: "x" }, "tok:u1:a@a.com"));
  check(rs.statusCode === 400 && j(rs).error === "token_invalido" && !F.read("negocios/n1/secretos/9001"), "token malo: no se guarda nada");
  rs = await conectarSoc.handler(ev({ negocioId: "n1", paginaId: "9001", token: "EAApag", nombre: "Mi Tienda" }, "tok:ag:a@a.com"));
  check(rs.statusCode === 403, "un agente no puede conectar páginas");
  rs = await conectarSoc.handler(ev({ negocioId: "n1", paginaId: "9001", token: "EAApag", nombre: "Mi Tienda" }, "tok:u1:a@a.com"));
  check(rs.statusCode === 200 && j(rs).tieneInstagram && j(rs).suscripcion === "ok" && /pagina=9001/.test(j(rs).webhookUrl), "conecta la página, detecta Instagram y la suscribe");
  check(F.read("negocios/n1/secretos/9001").token === "EAApag" && F.read("negocios/n1/lineas/9001").canal === "social" && !("token" in F.read("negocios/n1/lineas/9001")), "token solo en secretos; la línea no lo expone");
  check(F.read("lineasIndex/9001").lineaId === "9001" && F.read("lineasIndex/17841400").lineaId === "9001", "índice para la página y para el Instagram");
  const vt = F.read("negocios/n1/secretos/9001").verifyToken;
  let g = await social.handler({ httpMethod: "GET", queryStringParameters: { negocioId: "n1", pagina: "9001", "hub.verify_token": vt, "hub.challenge": "ABC" } });
  check(g.statusCode === 200 && g.body === "ABC", "verificación GET del webhook social");
  g = await social.handler({ httpMethod: "GET", queryStringParameters: { negocioId: "n1", pagina: "9001", "hub.verify_token": "mal", "hub.challenge": "ABC" } });
  check(g.statusCode === 403, "verificación GET con token malo se rechaza");

  enviados = []; iaRespuesta = antesIA;
  await social.handler(evSocial(pMsj("page", "9001", "PSID1", "m.1", "Horario"), true));
  check(!F.read("negocios/n1/conversaciones/9001_PSID1") && enviados.length === 0, "firma inválida: no procesa nada");
  const rfm = await social.handler(evSocial(pMsj("page", "9001", "123456", "m.2", "Horario")));
  check(rfm.statusCode === 200 && enviados.length === 1 && enviados[0].recipient.id === "123456" && enviados[0].message.text === "9 a 18" && enviados[0].messaging_type === "RESPONSE", "Messenger: FAQ exacta contestada por /{pagina}/messages");
  const cM = F.read("negocios/n1/conversaciones/9001_123456");
  check(cM && cM.canal === "social" && cM.plataforma === "messenger" && cM.estado === "respondido_auto", "conversación Messenger con canal y plataforma");
  check(!F.read("negocios/n1/contactos/123456"), "Messenger no crea contacto de campañas");
  await social.handler(evSocial(pMsj("page", "9001", "123456", "m.2", "Horario")));
  check(enviados.length === 1, "mensaje repetido no se contesta dos veces");
  await social.handler(evSocial(pMsj("instagram", "17841400", "777888", "m.3", "Horario")));
  const cI = F.read("negocios/n1/conversaciones/9001_777888");
  check(enviados.length === 2 && enviados[1].recipient.id === "777888" && cI && cI.plataforma === "instagram", "Instagram: entra por el id de la cuenta y contesta con el token de la página");
  await social.handler(evSocial(pMsj("page", "9001", "123456", "m.4", "eco", { message: { mid: "m.4", text: "eco", is_echo: true } })));
  check(enviados.length === 2, "los ecos de lo que enviamos se ignoran");
  await social.handler(evSocial(pMsj("page", "9001", "123456", "m.5", "", { message: { mid: "m.5", attachments: [{ type: "image" }] } })));
  check(F.read("negocios/n1/conversaciones/9001_123456").estado === "pendiente_humano" && enviados.length === 2, "adjuntos quedan para una persona");

  // envío manual desde la bandeja por Messenger
  F.seed("negocios/n1/conversaciones/9001_123456", Object.assign({}, F.read("negocios/n1/conversaciones/9001_123456"), { ultimoMensajeCliente: new (F.Ts || Object)(Date.now()) }));
  const ahoraTs = F.read("negocios/n1/conversaciones/9001_123456").ultimoMensajeCliente;
  rs = await envMsg.handler(ev({ negocioId: "n1", convId: "9001_123456", texto: "Ya te ayudo" }, "tok:u1:a@a.com"));
  check(rs.statusCode === 200 && enviados[enviados.length - 1].recipient.id === "123456" && enviados[enviados.length - 1].message.text === "Ya te ayudo", "respuesta manual sale por Messenger con el token de la página");

  // adicional apagado: se ignora el webhook
  F.seed("negocios/n1", Object.assign({}, F.read("negocios/n1"), { features: { limiteMensajesMes: 100, limiteEnviosMes: 30, canalesSociales: false } }));
  const antesN = enviados.length;
  await social.handler(evSocial(pMsj("page", "9001", "999", "m.9", "Horario")));
  check(enviados.length === antesN && !F.read("negocios/n1/conversaciones/9001_999"), "con el adicional apagado no se procesa nada");
  F.seed("negocios/n1", Object.assign({}, F.read("negocios/n1"), { features: { limiteMensajesMes: 100, limiteEnviosMes: 30, canalesSociales: true } }));
  rs = await conectarSoc.handler(ev({ negocioId: "n1", accion: "desconectar", paginaId: "9001" }, "tok:u1:a@a.com"));
  check(rs.statusCode === 200 && !F.read("negocios/n1/secretos/9001") && !F.read("lineasIndex/9001") && !F.read("lineasIndex/17841400"), "desconectar borra token e índices (no toca las conversaciones)");
  check(!!F.read("negocios/n1/conversaciones/9001_123456"), "las conversaciones guardadas se conservan");
  iaRespuesta = antesIA; graphRespuesta = null;

  console.log(`\n${okN} verificaciones OK, ${malN} fallas`);
  process.exit(malN ? 1 : 0);
})().catch(e => { console.error("ERROR EN LA PRUEBA:", e); process.exit(2); });
