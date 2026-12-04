import { NextResponse } from "next/server";
import { esEpsi, getSesion } from "@/lib/auth/sesion";
import { enviarReporte, listarReportes } from "@/lib/auth/reportes";

export const dynamic = "force-dynamic";
const MAX_BYTES = 3_000_000; // Vercel limita el cuerpo de la petición a ~4,5 MB

const error = (mensaje: string, status = 400) => NextResponse.json({ error: mensaje }, { status });

/** Lista de reportes: la IPS ve solo los suyos; la EPSI ve todos (filtrados por año y mes). */
export async function GET(req: Request) {
  const s = await getSesion();
  if (!s || s.debeCambiarClave) return error("No autorizado", 401);
  const q = new URL(req.url).searchParams;
  const anio = Number(q.get("anio")) || undefined;
  const mes = Number(q.get("mes")) || undefined;
  try {
    if (s.rol === "prestador") {
      if (!s.ips) return error("Sesión sin IPS", 403);
      return NextResponse.json({ reportes: await listarReportes({ ips: s.ips, anio, mes }) });
    }
    if (!esEpsi(s.rol)) return error("No autorizado", 403);
    return NextResponse.json({ reportes: await listarReportes({ anio: anio ?? new Date().getFullYear(), mes }) });
  } catch (e) {
    console.error("[reportes] GET", e);
    return error((e as Error).message, 500);
  }
}

/** La IPS envía el reporte de un período (totales calculados en su navegador + informe de calidad). */
export async function POST(req: Request) {
  const s = await getSesion();
  if (!s || s.debeCambiarClave || s.rol !== "prestador" || !s.ips) return error("Solo las IPS pueden enviar reportes", 403);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return error("El reporte es demasiado grande", 413);
  let cuerpo: unknown;
  try {
    cuerpo = await req.json();
  } catch {
    return error("Cuerpo de la solicitud inválido");
  }
  try {
    const reporte = await enviarReporte(s.ips, s.usuario, cuerpo as Parameters<typeof enviarReporte>[2]);
    return NextResponse.json({ ok: true, reporte });
  } catch (e) {
    return error((e as Error).message);
  }
}
