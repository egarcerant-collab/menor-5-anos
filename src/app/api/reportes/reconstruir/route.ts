import { NextResponse } from "next/server";
import { getSesion } from "@/lib/auth/sesion";
import { reconstruirConsolidado, validarPeriodo } from "@/lib/auth/reportes";

export const dynamic = "force-dynamic";

/** Administrador: vuelve a generar el consolidado de un año desde los reportes aprobados (auto-reparación). */
export async function POST(req: Request) {
  const s = await getSesion();
  if (!s || s.debeCambiarClave || s.rol !== "admin") return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  try {
    const { anio } = validarPeriodo(((await req.json()) as { anio?: number }).anio, 1);
    const c = await reconstruirConsolidado(anio);
    return NextResponse.json({ ok: true, meses: Object.keys(c.meses) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
