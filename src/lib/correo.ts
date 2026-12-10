import "server-only";
import nodemailer from "nodemailer";

/**
 * Envío de correo por SMTP. Variables de entorno (se configuran en Vercel, nunca en el código):
 *   SMTP_HOST, SMTP_PORT (465 = SSL, 587 = STARTTLS), SMTP_USER, SMTP_PASS, SMTP_FROM (opcional)
 *
 * Con Google Workspace: SMTP_HOST=smtp.gmail.com, SMTP_PORT=465, SMTP_USER=<buzón remitente>,
 * SMTP_PASS=<contraseña de aplicación de 16 caracteres> (requiere verificación en dos pasos).
 */
export class CorreoNoConfigurado extends Error {
  constructor() {
    super("El envío de correo no está configurado en el servidor");
    this.name = "CorreoNoConfigurado";
  }
}

export const correoConfigurado = () => !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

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
  const puerto = Number(process.env.SMTP_PORT) || 465;
  const transporte = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: puerto,
    secure: puerto === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 10_000,
    socketTimeout: 15_000,
  });
  await transporte.sendMail({
    from: process.env.SMTP_FROM || `Primera Infancia · Dusakawi EPSI <${process.env.SMTP_USER}>`,
    to: m.para,
    subject: m.asunto,
    text: m.texto,
    html: m.html,
  });
}
