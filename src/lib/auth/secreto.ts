import "server-only";
import crypto from "crypto";

/**
 * Secreto de firma de la aplicación (SESSION_SECRET) y firma HMAC-SHA256.
 * Lo comparten la sesión (cookie) y los enlaces de recuperación de contraseña.
 */
const g = globalThis as { __piSecreto?: string };

function secreto(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (process.env.NODE_ENV === "production") throw new Error("Falta la variable SESSION_SECRET en el servidor");
  return (g.__piSecreto ??= crypto.randomBytes(32).toString("hex")); // desarrollo: un secreto por proceso
}

export const firmarTexto = (valor: string) => crypto.createHmac("sha256", secreto()).update(valor).digest("base64url");
