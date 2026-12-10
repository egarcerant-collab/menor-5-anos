import "server-only";
import nodemailer from "nodemailer";

/**
 * Envío de correo por SMTP. Variables de entorno (se configuran en Vercel, nunca en el código):
 *   SMTP_HOST, SMTP_PORT (465 = SSL, 587 = STARTTLS), SMTP_USER, SMTP_PASS, SMTP_FROM (opcional)
 *
 * Con Google Workspace: SMTP_HOST=smtp.gmail.com, SMTP_PORT=465, SMTP_USER=<buzón remitente>,
 * SMTP_PASS=<contraseña de aplicación de 16 caracteres> (requiere verificación en dos pasos).
 */
const VARIABLES = ["SMTP_HOST", "SMTP_USER", "SMTP_PASS"] as const;
const leer = (n: string) => (process.env[n] ?? "").trim();

/** Variables SMTP obligatorias que faltan (solo nombres, nunca valores). */
export const variablesFaltantes = () => VARIABLES.filter(v => !leer(v));

export class CorreoNoConfigurado extends Error {
  constructor(faltan: readonly string[] = variablesFaltantes()) {
    super(`El envío de correo no está configurado en el servidor. Faltan en Vercel: ${faltan.join(", ") || "ninguna"}. Después de crearlas hay que hacer Redeploy.`);
    this.name = "CorreoNoConfigurado";
  }
}

export const correoConfigurado = () => variablesFaltantes().length === 0;

export interface Mensaje {
  para: string;
  asunto: string;
  texto: string;
  html: string;
}

export async function enviarCorreo(m: Mensaje): Promise<void> {
  if (!correoConfigurado()) {
    // Desarrollo: no hay SMTP, se deja el mensaje en la consola del servidor para poder probar el flujo
    if (process.env.NODE_ENV !== "production") {
      console.log(`[correo:dev] Para: ${m.para}\nAsunto: ${m.asunto}\n${m.texto}`);
      return;
    }
    throw new CorreoNoConfigurado();
  }
  const puerto = Number(leer("SMTP_PORT")) || 465;
  const transporte = nodemailer.createTransport({
    host: leer("SMTP_HOST"),
    port: puerto,
    secure: puerto === 465,
    // Google muestra la contraseña de aplicación en bloques separados por espacios: no forman parte de la clave
    auth: { user: leer("SMTP_USER"), pass: leer("SMTP_PASS").replace(/\s+/g, "") },
    connectionTimeout: 10_000,
    socketTimeout: 15_000,
  });
  await transporte.sendMail({
    from: leer("SMTP_FROM") || `Primera Infancia · Dusakawi EPSI <${leer("SMTP_USER")}>`,
    to: m.para,
    subject: m.asunto,
    text: m.texto,
    html: m.html,
  });
}
