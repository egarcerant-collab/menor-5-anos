import "server-only";
import crypto from "crypto";
import { actualizarJson, getStore } from "./store";

/** Funcionarios de la EPSI y administradores. Los prestadores (IPS) se manejan en prestadores.ts. */
export type RolUsuario = "admin" | "epsi";

export interface Usuario {
  id: string;
  usuario: string;
  nombre: string;
  rol: RolUsuario;
  hash: string;
  activo: boolean;
  creadoEn: string;
  /** Registro hecho por el propio funcionario, pendiente de aprobación del administrador. */
  pendiente?: boolean;
  correo?: string;
  cargo?: string;
  /** Un administrador le asignó una clave temporal: debe crear la suya en el próximo ingreso. */
  debeCambiarClave?: boolean;
}

export type UsuarioPublico = Omit<Usuario, "hash">;

const ARCHIVO = "usuarios.json";
const ITERACIONES = 210_000; // PBKDF2-SHA512, recomendación OWASP
const DOMINIO = "@dusakawiepsi.com";
const MAX_PENDIENTES = 50;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.pbkdf2Sync(password, salt, ITERACIONES, 64, "sha512").toString("hex");
  return `pbkdf2$${ITERACIONES}$${salt}$${hash}`;
}

export function verificarPassword(password: string, almacenado: string): boolean {
  const [alg, iter, salt, hash] = almacenado.split("$");
  if (alg !== "pbkdf2" || !salt || !hash) return false;
  const intento = crypto.pbkdf2Sync(password, salt, Number(iter), 64, "sha512");
  const esperado = Buffer.from(hash, "hex");
  return intento.length === esperado.length && crypto.timingSafeEqual(intento, esperado);
}

/** Acepta 'usuario' o 'usuario@dusakawiepsi.com'. */
export const normalizarUsuario = (u: string) => u.trim().toLowerCase().replace(/@dusakawiepsi\.com$/, "");

/** Superusuario: la cuenta definida en ADMIN_USUARIO. No se puede desactivar ni degradar. */
/**
 * Cargue masivo: solo las cuentas listadas en CARGUE_MASIVO_USUARIOS (separadas por coma) o, si la
 * variable no existe, el superusuario. Así el permiso no depende de un nombre escrito en el código.
 */
export const puedeCargueMasivo = (usuario: string) => {
  const lista = (process.env.CARGUE_MASIVO_USUARIOS ?? "").split(",").map(normalizarUsuario).filter(Boolean);
  const u = normalizarUsuario(usuario);
  return lista.length > 0 ? lista.includes(u) : esSuperusuario(usuario);
};

export const esSuperusuario = (usuario: string) => {
  const su = process.env.ADMIN_USUARIO?.trim();
  return !!su && normalizarUsuario(usuario) === normalizarUsuario(su);
};

// Hash del superusuario ya comprobado contra ADMIN_PASSWORD en este proceso
// (evita repetir un PBKDF2 de 210k iteraciones en cada lectura).
const gSu = globalThis as { __piSuVerificado?: string };
const huella = (hash: string, password: string) => crypto.createHash("sha256").update(hash).update("|").update(password).digest("hex");

/**
 * Carga usuarios y mantiene sincronizado al superusuario con las variables de entorno
 * ADMIN_USUARIO / ADMIN_PASSWORD (nunca en el código): si no existe se crea; si está
 * inactivo, pendiente o sin rol admin se corrige; si cambió la contraseña en Vercel,
 * se actualiza. Así el superusuario siempre está listo para ingresar.
 */
export async function listarUsuarios(): Promise<Usuario[]> {
  const store = getStore();
  const usuarios = (await store.leer<Usuario[]>(ARCHIVO)) ?? [];
  // trim: al pegar en Vercel suelen colarse espacios o saltos de línea al final
  const adminUsuario = process.env.ADMIN_USUARIO?.trim();
  const adminPassword = process.env.ADMIN_PASSWORD?.trim();
  if (!adminUsuario || !adminPassword) return usuarios;

  const usuario = normalizarUsuario(adminUsuario);
  const su = usuarios.find(u => u.usuario === usuario);
  let cambio = false;

  if (!su) {
    usuarios.push({
      id: crypto.randomUUID(),
      usuario,
      nombre: process.env.ADMIN_NOMBRE || usuario,
      rol: "admin",
      hash: hashPassword(adminPassword),
      activo: true,
      creadoEn: new Date().toISOString(),
    });
    cambio = true;
  } else {
    if (su.rol !== "admin" || !su.activo || su.pendiente) {
      Object.assign(su, { rol: "admin", activo: true, pendiente: false });
      cambio = true;
    }
    if (gSu.__piSuVerificado !== huella(su.hash, adminPassword) && !verificarPassword(adminPassword, su.hash)) {
      su.hash = hashPassword(adminPassword);
      cambio = true;
    }
  }

  if (cambio) await store.escribir(ARCHIVO, usuarios);
  const actual = usuarios.find(u => u.usuario === usuario);
  if (actual) gSu.__piSuVerificado = huella(actual.hash, adminPassword);
  return usuarios;
}

export const sinHash = ({ hash: _hash, ...u }: Usuario): UsuarioPublico => u;

const CLAVES_OBVIAS = /^(\d)\1+$|^(0?123456789?|12345678|password|contrase[nñ]a|dusakawi\d*)$/i;

/** Reglas mínimas de una contraseña nueva de funcionario (las mismas del registro, más lista de claves obvias). */
export function validarClaveNueva(password: string) {
  if (password.length < 8) throw new Error("La contraseña debe tener al menos 8 caracteres");
  if (CLAVES_OBVIAS.test(password.trim())) throw new Error("Elige una contraseña que no sea una secuencia ni una palabra común");
}

/**
 * Recuperación por correo: fija una contraseña nueva a un funcionario activo. El superusuario queda
 * excluido porque su clave se gobierna con ADMIN_PASSWORD en Vercel (cualquier cambio se revertiría).
 */
export async function establecerClaveUsuario(id: string, nueva: string) {
  validarClaveNueva(nueva);
  let usuario = "";
  await actualizarJson<Usuario[]>(ARCHIVO, () => [], usuarios => {
    const u = usuarios.find(x => x.id === id);
    if (!u || u.pendiente || !u.activo) throw new Error("La cuenta no está disponible");
    if (esSuperusuario(u.usuario)) throw new Error("La contraseña del superusuario se cambia en la configuración del servidor");
    if (verificarPassword(nueva, u.hash)) throw new Error("La nueva contraseña debe ser diferente a la anterior");
    u.hash = hashPassword(nueva);
    delete u.debeCambiarClave;
    usuario = u.usuario;
  });
  limpiarIntentos(usuario); // si estaba bloqueado por intentos fallidos, queda libre
}

/**
 * Administrador: asigna una clave TEMPORAL a un funcionario. La persona debe cambiarla en su próximo
 * ingreso, así la clave que conoce el administrador deja de servir. El superusuario no se toca
 * (su clave es ADMIN_PASSWORD).
 */
export async function restablecerClaveUsuario(id: string, temporal: string) {
  validarClaveNueva(temporal);
  let usuario = "";
  await actualizarJson<Usuario[]>(ARCHIVO, () => [], usuarios => {
    const u = usuarios.find(x => x.id === id);
    if (!u) throw new Error("Usuario no encontrado");
    if (u.pendiente) throw new Error("Primero aprueba o rechaza la solicitud de registro");
    if (esSuperusuario(u.usuario)) throw new Error("La contraseña del superusuario se cambia en Vercel (variable ADMIN_PASSWORD)");
    u.hash = hashPassword(temporal);
    u.debeCambiarClave = true;
    usuario = u.usuario;
  });
  limpiarIntentos(usuario);
}

// ── Bloqueo por intentos fallidos (en memoria del proceso) ─────────────
// Limitación conocida: en serverless cada instancia lleva su propia cuenta.
const MAX_INTENTOS = 5;
const BLOQUEO_MS = 5 * 60_000;
const g = globalThis as { __piIntentos?: Map<string, { n: number; hasta: number }> };
const intentos = (g.__piIntentos ??= new Map());

export const estaBloqueado = (clave: string) => (intentos.get(clave)?.hasta ?? 0) > Date.now();
export function registrarFallo(clave: string) {
  const n = (intentos.get(clave)?.n ?? 0) + 1;
  intentos.set(clave, { n, hasta: n >= MAX_INTENTOS ? Date.now() + BLOQUEO_MS : 0 });
}
export const limpiarIntentos = (clave: string) => intentos.delete(clave);

export type ResultadoLogin = { ok: true; usuario: Usuario } | { ok: false; motivo: "credenciales" | "bloqueado" | "inactivo" | "pendiente" };

export async function autenticar(usuario: string, password: string): Promise<ResultadoLogin> {
  const clave = normalizarUsuario(usuario);
  if (estaBloqueado(clave)) return { ok: false, motivo: "bloqueado" };

  const u = (await listarUsuarios()).find(x => x.usuario === clave);
  // Se verifica siempre un hash para no revelar si el usuario existe por el tiempo de respuesta
  const valido = verificarPassword(password, u?.hash ?? "pbkdf2$210000$00$00");
  if (!u || !valido) {
    registrarFallo(clave);
    return { ok: false, motivo: "credenciales" };
  }
  limpiarIntentos(clave);
  if (u.pendiente) return { ok: false, motivo: "pendiente" };
  if (!u.activo) return { ok: false, motivo: "inactivo" };
  return { ok: true, usuario: u };
}

/**
 * Autorregistro de funcionarios EPSI: solo correo institucional. La cuenta queda inactiva
 * y pendiente hasta que un administrador la apruebe.
 */
export async function registrarSolicitud(datos: { correo: string; nombre: string; cargo: string; password: string }) {
  const correo = datos.correo.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}@dusakawiepsi\.com$/.test(correo)) throw new Error(`Usa tu correo institucional ${DOMINIO}`);
  const nombre = datos.nombre.trim().replace(/\s+/g, " ");
  if (nombre.length < 5 || nombre.length > 100) throw new Error("Escribe tu nombre completo");
  if (datos.password.length < 8) throw new Error("La contraseña debe tener al menos 8 caracteres");

  const usuario = normalizarUsuario(correo);
  await actualizarJson<Usuario[]>(ARCHIVO, () => [], usuarios => {
    // Mensaje genérico para no revelar qué correos ya tienen cuenta
    if (usuarios.some(u => u.usuario === usuario)) throw new Error("No fue posible registrar la solicitud con ese correo");
    if (usuarios.filter(u => u.pendiente).length >= MAX_PENDIENTES) throw new Error("Hay demasiadas solicitudes pendientes. Intenta más tarde.");
    usuarios.push({
      id: crypto.randomUUID(),
      usuario,
      nombre,
      rol: "epsi",
      hash: hashPassword(datos.password),
      activo: false,
      pendiente: true,
      correo,
      cargo: datos.cargo.trim().slice(0, 100),
      creadoEn: new Date().toISOString(),
    });
  });
}

/** Administrador: aprueba (con rol) o rechaza (elimina) una solicitud de registro. */
export async function resolverSolicitud(id: string, decision: { aprobar: true; rol: RolUsuario } | { aprobar: false }, actor: string) {
  if (decision.aprobar && decision.rol === "admin" && !esSuperusuario(actor)) {
    throw new Error("Solo el superusuario puede aprobar administradores");
  }
  await actualizarJson<Usuario[]>(ARCHIVO, () => [], usuarios => {
    const i = usuarios.findIndex(u => u.id === id && u.pendiente);
    if (i < 0) throw new Error("Solicitud no encontrada");
    if (!decision.aprobar) {
      usuarios.splice(i, 1);
      return;
    }
    Object.assign(usuarios[i], { pendiente: false, activo: true, rol: decision.rol });
  });
}

/**
 * Cambios sobre un usuario hechos por `actor`:
 *  - El superusuario no puede ser desactivado ni degradado.
 *  - Solo el superusuario cambia roles o modifica a otros administradores.
 */
export async function actualizarUsuario(id: string, cambios: { activo?: boolean; rol?: RolUsuario }, actor: string) {
  const actorEsSuper = esSuperusuario(actor);
  await actualizarJson<Usuario[]>(ARCHIVO, () => [], usuarios => {
    const u = usuarios.find(x => x.id === id);
    if (!u) throw new Error("Usuario no encontrado");
    const objetivoEsSuper = esSuperusuario(u.usuario);
    if (objetivoEsSuper && (cambios.activo === false || (cambios.rol && cambios.rol !== "admin"))) {
      throw new Error("El superusuario no se puede desactivar ni cambiar de rol");
    }
    if (u.rol === "admin" && !objetivoEsSuper && !actorEsSuper) throw new Error("Solo el superusuario puede modificar a otros administradores");
    if (cambios.rol && !actorEsSuper) throw new Error("Solo el superusuario puede cambiar roles");
    if (cambios.activo !== undefined) u.activo = cambios.activo;
    if (cambios.rol) u.rol = cambios.rol;
  });
}
