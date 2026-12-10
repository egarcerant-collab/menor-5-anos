import { NextResponse } from "next/server";
import { getSesion } from "@/lib/auth/sesion";
import { puedeCargueMasivo } from "@/lib/auth/usuarios";
import { IPS_CATALOGO } from "@/lib/auth/prestadores";
import { cargarReporteMasivo, reconstruirConsolidado, validarPeriodo } from "@/lib/auth/reportes";

export const dynamic = "force-dynamic";
const MAX_BYTES = 3_000_000; // un reporte de IPS por petición (límite de Vercel ~4,5 MB)

const error = (mensaje: string, status = 400) => NextResponse.json({ error: mensaje }, { status });

async function autorizar() {
  const s = await getSesion();
  if (!s || s.debeCambiarClave || s.rol !== "admin" || !puedeCargueMasivo(s.usuario)) return null;
  return s;
}

/**
 * Cargue masivo (solo cuentas autorizadas). Dos usos:
 *  - { anio, mes, ips, snapshot, calidad, archivo, reemplazar }: guarda el reporte APROBADO de una IPS.
 *  - { reconstruir: anio }: regenera el consolidado del año (se llama una vez al terminar el lote).
 */
export async function POST(req: Request) {
  const s = await autorizar();
  if (!s) return error("No autorizado para cargues masivos", 403);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return error("El reporte es demasiado grande", 413);
  let b: Record<string, unknown>;
  try {
    b = await req.json();
  } catch {
    return error("Cuerpo de la solicitud inválido");
  }
  try {
    if (b.reconstruir !== undefined) {
      const { anio } = validarPeriodo(b.reconstruir, 1);
      const c = await reconstruirConsolidado(anio);
      return NextResponse.json({ ok: true, meses: Object.keys(c.meses) });
    }
    const ips = String(b.ips ?? "");
    if (!IPS_CATALOGO.includes(ips)) return error(`IPS no reconocida: ${ips.slice(0, 80)}`);
    const r = await cargarReporteMasivo(ips, s.usuario, b as unknown as Parameters<typeof cargarReporteMasivo>[2], b.reemplazar === true);
    console.info(`[cargue-masivo] ${r.resultado}: ${ips} ${b.anio}-${b.mes}`);
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    return error((e as Error).message);
  }
}
