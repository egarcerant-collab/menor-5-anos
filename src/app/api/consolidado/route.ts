import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { esEpsi, getSesion } from "@/lib/auth/sesion";
import { getStore } from "@/lib/auth/store";
import { leerConsolidado } from "@/lib/auth/reportes";
import { MESES_ES } from "@/lib/contadorControles";

export const dynamic = "force-dynamic";

const ORDEN_MESES = MESES_ES.map(m => m.charAt(0) + m.slice(1).toLowerCase());
const anioActual = () => new Date().getFullYear();

/** Matrices mensuales históricas (job de GitHub Actions). El año sale del nombre del archivo ("AGOSTO 2026"). */
async function leerHistorico(): Promise<Record<number, Record<string, any>>> {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(process.cwd(), "src", "data", "drive-sync-latest.json"), "utf-8"));
    const porAnio: Record<number, Record<string, any>> = {};
    for (const [mes, datos] of Object.entries<any>(raw.meses ?? {})) {
      const anio = Number(/\b(20\d{2})\b/.exec(String(datos.filename))?.[1] ?? 2026);
      (porAnio[anio] ??= {})[mes] = { ...datos, origen: "matriz-historica", periodo: `${anio}-${String(ORDEN_MESES.indexOf(mes) + 1).padStart(2, "0")}` };
    }
    return porAnio;
  } catch {
    return {};
  }
}

/**
 * Fuente de datos del dashboard. Desde ahora la verdad es el consolidado que arman los
 * reportes aprobados de las IPS; las matrices históricas solo completan los meses
 * que todavía no tienen reportes de prestadores.
 */
export async function GET(req: Request) {
  const s = await getSesion();
  if (!s || s.debeCambiarClave || !esEpsi(s.rol)) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const anio = Number(new URL(req.url).searchParams.get("anio")) || anioActual();
  const historico = await leerHistorico();
  let consolidado = null;
  let aniosConsolidados: number[] = [];
  let aviso: string | undefined;
  try {
    consolidado = await leerConsolidado(anio);
    aniosConsolidados = (await getStore().listar("consolidado-")).map(n => Number(/consolidado-(\d{4})\.json/.exec(n)?.[1])).filter(Boolean);
  } catch (e) {
    console.error("[consolidado]", e);
    aviso = (e as Error).message;
  }

  const meses: Record<string, any> = { ...(historico[anio] ?? {}), ...(consolidado?.meses ?? {}) };
  const ordenMeses = Object.keys(meses).sort((a, b) => ORDEN_MESES.indexOf(b) - ORDEN_MESES.indexOf(a));
  const aniosDisponibles = [...new Set([anioActual(), ...Object.keys(historico).map(Number), ...aniosConsolidados])].sort((a, b) => b - a);

  return NextResponse.json({
    configured: true,
    found: ordenMeses.length > 0,
    anio,
    aniosDisponibles,
    ordenMeses,
    ultimoMes: ordenMeses[0],
    meses,
    aviso,
  });
}
