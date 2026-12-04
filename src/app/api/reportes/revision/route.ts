import { NextResponse } from "next/server";
import { esEpsi, getSesion } from "@/lib/auth/sesion";
import { IPS_CATALOGO } from "@/lib/auth/prestadores";
import { revisarReporte, validarPeriodo } from "@/lib/auth/reportes";

export const dynamic = "force-dynamic";

/** La EPSI aprueba o devuelve un reporte; al hacerlo se reconstruye el consolidado del año. */
export async function POST(req: Request) {
  const s = await getSesion();
  if (!s || s.debeCambiarClave || !esEpsi(s.rol)) return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  try {
    const b = (await req.json()) as { ips?: string; anio?: number; mes?: number; decision?: string; comentario?: string };
    if (!b.ips || !IPS_CATALOGO.includes(b.ips)) throw new Error("IPS no reconocida");
    if (b.decision !== "aprobado" && b.decision !== "devuelto") throw new Error("Decisión inválida");
    const { anio, mes } = validarPeriodo(b.anio, b.mes);
    const reporte = await revisarReporte(b.ips, anio, mes, b.decision, String(b.comentario ?? ""), s.usuario);
    return NextResponse.json({ ok: true, reporte });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
