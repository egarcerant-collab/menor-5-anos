import "server-only";
import crypto from "crypto";
import { enviarCorreo } from "../correo";
import { firmarTexto } from "./secreto";
import { esSuperusuario, establecerClaveUsuario, listarUsuarios, normalizarUsuario } from "./usuarios";
import { establecerClavePrestador, listarPrestadores } from "./prestadores";

/**
 * Recuperación de contraseña por correo.
 *
 * El enlace lleva un token firmado (HMAC con SESSION_SECRET) que NO se guarda en ningún lado y que
 * queda ligado al hash de contraseña vigente: en cuanto la contraseña cambia, ese enlace (y cualquier
 * otro emitido antes) deja de servir. Caduca a los 30 minutos. Siempre se responde lo mismo, exista o
 * no la cuenta, para no revelar qué correos están registrados.
 */

const VIGENCIA_MIN = 30;
const MAX_SOLICITUDES = 3;
const VENTANA_MS = 15 * 60_000;
const ENLACE_INVALIDO = "El enlace no es válido o ya venció. Solicita uno nuevo.";

type Tipo = "u" | "p"; // usuario EPSI | prestador
interface Carga {
  t: Tipo;
  i: string; // id del usuario o nombre de la IPS
  e: number; // vence (epoch, segundos)
}

// ── Límite de solicitudes (en memoria del proceso; mismo límite conocido que el bloqueo de ingreso) ──
const g = globalThis as { __piRecuperaciones?: Map<string, number[]> };
const solicitudes = (g.__piRecuperaciones ??= new Map<string, number[]>());

function permitida(clave: string): boolean {
  const ahora = Date.now();
  const recientes = (solicitudes.get(clave) ?? []).filter(t => ahora - t < VENTANA_MS);
  if (recientes.length >= MAX_SOLICITUDES) {
    solicitudes.set(clave, recientes);
    return false;
  }
  solicitudes.set(clave, [...recientes, ahora]);
  return true;
}

// ── Token ──────────────────────────────────────────────────────────────────
const firma = (cuerpo: string, hashVigente: string) => firmarTexto(`recuperar|${cuerpo}|${hashVigente}`);

function crearToken(t: Tipo, id: string, hashVigente: string): string {
  const carga: Carga = { t, i: id, e: Math.floor(Date.now() / 1000) + VIGENCIA_MIN * 60 };
  const cuerpo = Buffer.from(JSON.stringify(carga)).toString("base64url");
  return `${cuerpo}.${firma(cuerpo, hashVigente)}`;
}

function leerCarga(token: string): { carga: Carga; cuerpo: string; firmaRecibida: string } | null {
  const [cuerpo, firmaRecibida] = String(token ?? "").split(".");
  if (!cuerpo || !firmaRecibida) return null;
  try {
    const carga = JSON.parse(Buffer.from(cuerpo, "base64url").toString("utf-8")) as Carga;
    if ((carga.t !== "u" && carga.t !== "p") || typeof carga.i !== "string" || typeof carga.e !== "number") return null;
    if (carga.e < Date.now() / 1000) return null;
    return { carga, cuerpo, firmaRecibida };
  } catch {
    return null;
  }
}

/** Valida el enlace contra la contraseña vigente de la cuenta. Devuelve la cuenta a la que corresponde, o null. */
export async function validarEnlace(token: string): Promise<{ tipo: Tipo; id: string; nombre: string } | null> {
  const leida = leerCarga(token);
  if (!leida) return null;
  const { carga, cuerpo, firmaRecibida } = leida;

  let hashVigente: string | undefined;
  let nombre = "";
  if (carga.t === "u") {
    const u = (await listarUsuarios()).find(x => x.id === carga.i);
    if (!u || u.pendiente || !u.activo || esSuperusuario(u.usuario)) return null;
    hashVigente = u.hash;
    nombre = u.nombre;
  } else {
    const p = (await listarPrestadores()).find(x => x.ips === carga.i);
    if (!p || !p.activo || !p.hash) return null;
    hashVigente = p.hash;
    nombre = p.ips;
  }
  const esperada = firma(cuerpo, hashVigente);
  const a = Buffer.from(firmaRecibida);
  const b = Buffer.from(esperada);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return { tipo: carga.t, id: carga.i, nombre };
}

/** Fija la contraseña nueva si el enlace sigue siendo válido. Lanza un mensaje apto para mostrar al usuario. */
export async function restablecerConEnlace(token: string, nueva: string): Promise<"epsi" | "prestador"> {
  const cuenta = await validarEnlace(token);
  if (!cuenta) throw new Error(ENLACE_INVALIDO);
  if (cuenta.tipo === "u") await establecerClaveUsuario(cuenta.id, nueva);
  else await establecerClavePrestador(cuenta.id, nueva);
  return cuenta.tipo === "u" ? "epsi" : "prestador";
}

// ── Solicitud ──────────────────────────────────────────────────────────────

/** Dirección pública de la app para armar el enlace. No se toma del encabezado Host (se podría falsificar). */
function urlBase(): string {
  const configurada = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
  if (configurada) return configurada.replace(/\/+$/, "");
  if (process.env.NODE_ENV !== "production") return "http://localhost:3000";
  throw new Error("Falta la variable APP_URL con la dirección pública de la aplicación");
}

const escapar = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function enviarEnlace(para: string, nombre: string, token: string) {
  const enlace = `${urlBase()}/restablecer?token=${encodeURIComponent(token)}`;
  const texto =
    `Hola ${nombre},\n\nRecibimos una solicitud para restablecer tu contraseña de Primera Infancia · Dusakawi EPSI.\n\n` +
    `Crea una contraseña nueva en este enlace (sirve una sola vez y vence en ${VIGENCIA_MIN} minutos):\n${enlace}\n\n` +
    `Si no fuiste tú, ignora este mensaje: tu contraseña actual sigue funcionando.`;
  const html =
    `<p>Hola ${escapar(nombre)},</p>` +
    `<p>Recibimos una solicitud para restablecer tu contraseña de <strong>Primera Infancia · Dusakawi EPSI</strong>.</p>` +
    `<p><a href="${escapar(enlace)}" style="display:inline-block;background:#7c3aed;color:#fff;padding:10px 18px;border-radius:10px;text-decoration:none;font-weight:600">Crear contraseña nueva</a></p>` +
    `<p style="color:#555;font-size:13px">El enlace sirve una sola vez y vence en ${VIGENCIA_MIN} minutos. Si el botón no funciona, copia esta dirección en tu navegador:<br>${escapar(enlace)}</p>` +
    `<p style="color:#555;font-size:13px">Si no fuiste tú, ignora este mensaje: tu contraseña actual sigue funcionando.</p>`;
  await enviarCorreo({ para, asunto: "Restablecer tu contraseña · Primera Infancia", texto, html });
}

export type Solicitud = { modo: "epsi"; correo: string } | { modo: "prestador"; ips: string; correo: string };

/**
 * Procesa la solicitud sin revelar si la cuenta existe. Solo propaga errores de infraestructura
 * (correo sin configurar, SMTP caído) para que la pantalla pueda avisar que no se pudo enviar.
 */
export async function solicitarRecuperacion(s: Solicitud): Promise<void> {
  // El usuario siempre ve la misma respuesta; el motivo real queda solo en los logs del servidor
  // (sin correos ni nombres) para que el administrador pueda diagnosticar por qué no llegó el mensaje.
  const omitido = (motivo: string) => console.info(`[recuperacion] No se envió enlace (${s.modo}): ${motivo}`);
  const correo = s.correo.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(correo) && s.modo === "prestador") return omitido("correo con formato inválido");

  if (s.modo === "epsi") {
    const usuario = normalizarUsuario(correo);
    if (!usuario) return omitido("usuario vacío");
    if (!permitida(`u:${usuario}`)) return omitido("límite de 3 solicitudes en 15 minutos");
    const u = (await listarUsuarios()).find(x => x.usuario === usuario);
    if (!u) return omitido("no existe un funcionario con ese usuario");
    if (u.pendiente) return omitido("la solicitud de registro aún está pendiente de aprobación");
    if (!u.activo) return omitido("la cuenta está desactivada");
    if (esSuperusuario(u.usuario)) return omitido("es el superusuario: su clave se cambia con ADMIN_PASSWORD");
    await enviarEnlace(u.correo ?? `${u.usuario}@dusakawiepsi.com`, u.nombre, crearToken("u", u.id, u.hash));
    console.info("[recuperacion] Enlace enviado (epsi)");
    return;
  }

  if (!s.ips) return omitido("no se indicó la IPS");
  if (!permitida(`p:${s.ips}:${correo}`)) return omitido("límite de 3 solicitudes en 15 minutos");
  const p = (await listarPrestadores()).find(x => x.ips === s.ips);
  if (!p) return omitido("IPS no encontrada");
  if (!p.activo) return omitido("la IPS no está habilitada");
  if (!p.hash) return omitido("la IPS aún no creó su contraseña personal (primer ingreso con el NIT)");
  // Solo a los correos que la propia IPS registró en su pre-registro
  if (!p.contacto?.correos.map(c => c.toLowerCase()).includes(correo)) return omitido("el correo no está entre los registrados en el pre-registro de la IPS");
  await enviarEnlace(correo, p.ips, crearToken("p", p.ips, p.hash));
  console.info("[recuperacion] Enlace enviado (prestador)");
}
