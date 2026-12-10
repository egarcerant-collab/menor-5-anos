import "server-only";
import { actualizarJson, getStore } from "./store";
import { listarPrestadores, slugIps } from "./prestadores";
import { puntajeDesdeHallazgos, semaforoDe, UMBRAL_AMARILLO, type Hallazgo, type ResultadoCalidad, type TotalesDigitados } from "../calidad";
import { combinarSnapshots, compactarSnapshot, nombreMes, type SnapshotMatriz } from "../snapshotMatriz";

/**
 * Reportes mensuales de las IPS y consolidado por período.
 *
 * Un archivo JSON por IPS + año + mes (`reporte-<ips>-AAAA-MM.json`, carpeta REPORTES de Drive):
 * así dos IPS que envían al mismo tiempo nunca se pisan. El consolidado de cada año
 * (`consolidado-AAAA.json`) NO se edita: se RECONSTRUYE completo desde los reportes
 * aprobados, de modo que cualquier fallo parcial se corrige con la siguiente reconstrucción.
 *
 * Solo se guardan agregados (sin datos personales). Los hallazgos de calidad llevan
 * únicamente número de fila y columna.
 */

export type EstadoReporte = "enviado" | "devuelto" | "aprobado";

export interface EventoReporte {
  evento: "enviado" | "reenviado" | "aprobado" | "devuelto";
  por: string;
  en: string;
  detalle?: string;
}

export interface Reporte {
  ips: string;
  anio: number;
  mes: number;
  /** "AAAA-MM": el período queda siempre explícito en el dato para evitar confusiones entre años y meses. */
  periodo: string;
  estado: EstadoReporte;
  version: number;
  snapshot: SnapshotMatriz;
  calidad: ResultadoCalidad;
  archivo: { nombre: string; filas: number };
  digitados?: TotalesDigitados;
  enviadoPor: string;
  enviadoEn: string;
  revision?: { por: string; en: string; decision: "aprobado" | "devuelto"; comentario: string };
  historial: EventoReporte[];
}

export type ResumenReporte = Omit<Reporte, "snapshot">;

export interface EnvioReporte {
  anio: number;
  mes: number;
  snapshot: SnapshotMatriz;
  calidad: ResultadoCalidad;
  archivo: { nombre: string; filas: number };
  digitados?: TotalesDigitados;
}

const ANIO_MINIMO = 2024;
export const periodoDe = (anio: number, mes: number) => `${anio}-${String(mes).padStart(2, "0")}`;
const nombreArchivo = (ips: string, anio: number, mes: number) => `reporte-${slugIps(ips)}-${periodoDe(anio, mes)}.json`;
const nombreConsolidado = (anio: number) => `consolidado-${anio}.json`;
const PATRON = /^reporte-.+-(\d{4})-(\d{2})\.json$/;

const esNum = (v: unknown): v is number => typeof v === "number" && isFinite(v) && v >= 0;

/** Período válido: año razonable, mes 1-12 y que no sea un mes que aún no ha comenzado. */
export function validarPeriodo(anio: unknown, mes: unknown, ahora = new Date()): { anio: number; mes: number } {
  const a = Number(anio), m = Number(mes);
  if (!Number.isInteger(a) || !Number.isInteger(m) || m < 1 || m > 12) throw new Error("Indica un año y un mes válidos");
  if (a < ANIO_MINIMO) throw new Error(`El año debe ser ${ANIO_MINIMO} o posterior`);
  if (new Date(a, m - 1, 1) > ahora) throw new Error("No se puede reportar un mes que aún no ha comenzado");
  return { anio: a, mes: m };
}

/** Revisa que el envío tenga la forma esperada y sea coherente; el cliente no es de fiar. */
function validarEnvio(d: EnvioReporte, minimoCalidad = UMBRAL_AMARILLO): EnvioReporte {
  const { anio, mes } = validarPeriodo(d?.anio, d?.mes);
  const s = d.snapshot;
  if (!s?.grupos || !s.indicadores?.todos || !s.indPorMunicipio || !Array.isArray(s.controlesPorMes) || s.controlesPorMes.length !== 12) {
    throw new Error("El reporte no tiene el formato esperado. Vuelve a generarlo desde el archivo.");
  }
  const g = s.grupos;
  const suma = g["0-6m"] + g["7-12m"] + g["13-24m"] + g["25-59m"] + g["60m+"];
  if (![g["0-6m"], g["7-12m"], g["13-24m"], g["25-59m"], g["60m+"], g.total, g.sinFecha].every(esNum) || suma !== g.total) {
    throw new Error("Los grupos de edad del reporte no suman el total de niños");
  }
  if (s.indicadores.todos.total !== g.total) throw new Error("Los indicadores no coinciden con el total de niños del reporte");
  if (g.total < 1) throw new Error("El reporte no tiene niños");

  const c = d.calidad;
  if (!c || !Array.isArray(c.hallazgos) || !esNum(c.filasEvaluadas) || c.filasEvaluadas < 1) throw new Error("Falta el informe de calidad del reporte");
  const hallazgos: Hallazgo[] = c.hallazgos.slice(0, 60).map(h => ({
    id: String(h.id).slice(0, 8),
    dimension: h.dimension,
    severidad: h.severidad,
    descripcion: String(h.descripcion).slice(0, 300),
    columna: h.columna ? String(h.columna).slice(0, 4) : undefined,
    filas: esNum(h.filas) ? h.filas : 0,
    tasa: esNum(h.tasa) ? Math.min(1, h.tasa) : 0,
    ejemplos: (Array.isArray(h.ejemplos) ? h.ejemplos : []).filter(esNum).slice(0, 10),
  }));
  // El puntaje y el semáforo se recalculan en el servidor a partir de los hallazgos
  const puntaje = puntajeDesdeHallazgos(hallazgos, c.filasEvaluadas);
  if (puntaje < minimoCalidad) {
    throw new Error(`El reporte tiene puntaje de calidad ${puntaje}/100 (mínimo ${minimoCalidad}). Corrige los hallazgos y vuelve a cargar el archivo.`);
  }

  const dig = d.digitados;
  const digitados = dig && {
    totalNinos: esNum(dig.totalNinos) ? dig.totalNinos : undefined,
    totalControles: esNum(dig.totalControles) ? dig.totalControles : undefined,
    vacunacionCompleta: esNum(dig.vacunacionCompleta) ? dig.vacunacionCompleta : undefined,
  };

  return {
    anio,
    mes,
    snapshot: compactarSnapshot(s),
    calidad: { puntaje, semaforo: semaforoDe(puntaje), filasEvaluadas: c.filasEvaluadas, hallazgos },
    archivo: { nombre: String(d.archivo?.nombre ?? "").slice(0, 120), filas: esNum(d.archivo?.filas) ? d.archivo.filas : 0 },
    digitados,
  };
}

async function enLotes<T, R>(items: T[], tamano: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const salida: R[] = [];
  for (let i = 0; i < items.length; i += tamano) salida.push(...(await Promise.all(items.slice(i, i + tamano).map(fn))));
  return salida;
}

// ── Envío por la IPS ───────────────────────────────────────────────────────

/** La IPS envía (o corrige y reenvía) su reporte de un período. Uno aprobado solo se reabre si la EPSI lo devuelve. */
export async function enviarReporte(ips: string, usuario: string, datos: EnvioReporte): Promise<ResumenReporte> {
  const v = validarEnvio(datos);
  const ahora = new Date().toISOString();
  const doc = await actualizarJson<Partial<Reporte>>(nombreArchivo(ips, v.anio, v.mes), () => ({ historial: [] }), actual => {
    if (actual.estado === "aprobado") {
      throw new Error("Este período ya fue aprobado por la EPSI. Solicita que lo devuelvan si necesitas corregirlo.");
    }
    const reenvio = !!actual.estado;
    Object.assign(actual, {
      ips,
      anio: v.anio,
      mes: v.mes,
      periodo: periodoDe(v.anio, v.mes),
      estado: "enviado" as const,
      version: (actual.version ?? 0) + 1,
      snapshot: v.snapshot,
      calidad: v.calidad,
      archivo: v.archivo,
      digitados: v.digitados,
      enviadoPor: usuario,
      enviadoEn: ahora,
      revision: undefined,
    });
    actual.historial = [
      ...(actual.historial ?? []),
      { evento: reenvio ? "reenviado" : "enviado", por: usuario, en: ahora, detalle: `v${actual.version} · calidad ${v.calidad.puntaje}/100` },
    ];
  });
  return resumen(doc as Reporte);
}

/**
 * Cargue masivo hecho por un administrador autorizado: el reporte de la IPS queda APROBADO de una vez,
 * sin el mínimo de calidad (el puntaje real sí queda registrado) y con el cargue anotado en el historial.
 * Si el período ya estaba aprobado solo se reemplaza cuando `reemplazar` es true; si no, se omite.
 */
export async function cargarReporteMasivo(
  ips: string,
  actor: string,
  datos: EnvioReporte,
  reemplazar: boolean,
): Promise<{ resultado: "cargado" | "reemplazado" | "omitido"; reporte?: ResumenReporte }> {
  const v = validarEnvio(datos, 0);
  const ahora = new Date().toISOString();
  const salida: { resultado: "cargado" | "reemplazado" | "omitido" } = { resultado: "cargado" };
  const doc = await actualizarJson<Partial<Reporte>>(nombreArchivo(ips, v.anio, v.mes), () => ({ historial: [] }), actual => {
    if (actual.estado === "aprobado" && !reemplazar) {
      salida.resultado = "omitido";
      return;
    }
    if (actual.estado) salida.resultado = "reemplazado";
    Object.assign(actual, {
      ips,
      anio: v.anio,
      mes: v.mes,
      periodo: periodoDe(v.anio, v.mes),
      estado: "aprobado" as const,
      version: (actual.version ?? 0) + 1,
      snapshot: v.snapshot,
      calidad: v.calidad,
      archivo: v.archivo,
      digitados: undefined,
      enviadoPor: actor,
      enviadoEn: ahora,
      revision: { por: actor, en: ahora, decision: "aprobado" as const, comentario: "Cargue masivo por administrador" },
    });
    actual.historial = [
      ...(actual.historial ?? []),
      { evento: "aprobado" as const, por: actor, en: ahora, detalle: `Cargue masivo v${actual.version} · calidad ${v.calidad.puntaje}/100` },
    ];
  });
  return { resultado: salida.resultado, reporte: salida.resultado === "omitido" ? undefined : resumen(doc as Reporte) };
}

const resumen = ({ snapshot: _s, ...r }: Reporte): ResumenReporte => r;

// ── Consultas ──────────────────────────────────────────────────────────────

export async function leerReporte(ips: string, anio: number, mes: number): Promise<Reporte | null> {
  return getStore().leer<Reporte>(nombreArchivo(ips, anio, mes));
}

/** Lista reportes (sin el snapshot) de una IPS o de todas, opcionalmente de un año/mes. */
export async function listarReportes(filtro: { ips?: string; anio?: number; mes?: number } = {}): Promise<ResumenReporte[]> {
  const store = getStore();
  const prefijo = filtro.ips ? `reporte-${slugIps(filtro.ips)}-` : "reporte-";
  const nombres = (await store.listar(prefijo)).filter(n => {
    const m = PATRON.exec(n);
    if (!m) return false;
    if (filtro.anio && Number(m[1]) !== filtro.anio) return false;
    if (filtro.mes && Number(m[2]) !== filtro.mes) return false;
    return true;
  });
  const docs = await enLotes(nombres, 8, n => store.leer<Reporte>(n));
  return docs
    .filter((d): d is Reporte => !!d)
    .map(resumen)
    .sort((a, b) => b.periodo.localeCompare(a.periodo) || a.ips.localeCompare(b.ips, "es"));
}

// ── Revisión de la EPSI ────────────────────────────────────────────────────

export async function revisarReporte(
  ips: string,
  anio: number,
  mes: number,
  decision: "aprobado" | "devuelto",
  comentario: string,
  actor: string,
): Promise<ResumenReporte> {
  const nota = comentario.trim().slice(0, 500);
  if (decision === "devuelto" && nota.length < 5) throw new Error("Escribe el motivo de la devolución para que la IPS sepa qué corregir");
  const ahora = new Date().toISOString();
  const doc = await actualizarJson<Partial<Reporte>>(nombreArchivo(ips, anio, mes), () => ({ historial: [] }), actual => {
    if (!actual.estado) throw new Error("No existe ese reporte");
    if (decision === "aprobado" && actual.estado !== "enviado") throw new Error("Solo se pueden aprobar reportes en estado 'enviado'");
    if (decision === "devuelto" && actual.estado === "devuelto") throw new Error("El reporte ya está devuelto");
    actual.estado = decision;
    actual.revision = { por: actor, en: ahora, decision, comentario: nota };
    actual.historial = [...(actual.historial ?? []), { evento: decision, por: actor, en: ahora, detalle: nota || undefined }];
  });
  await reconstruirConsolidado(anio);
  return resumen(doc as Reporte);
}

// ── Consolidado (la "base de datos" mensual) ───────────────────────────────

export interface CoberturaMes {
  esperadas: number;
  enviadas: number;
  aprobadas: number;
  devueltas: number;
}

export interface MesConsolidado extends SnapshotMatriz {
  origen: "prestadores";
  periodo: string;
  filename: string;
  modifiedTime: string;
  generadoEn: string;
  ipsAprobadas: string[];
  cobertura: CoberturaMes;
  calidadPromedio: number;
}

export interface ConsolidadoAnio {
  anio: number;
  actualizadoEn: string;
  /** Clave = nombre del mes ("Agosto"), igual que usa el dashboard. */
  meses: Record<string, MesConsolidado>;
}

export async function leerConsolidado(anio: number): Promise<ConsolidadoAnio | null> {
  return getStore().leer<ConsolidadoAnio>(nombreConsolidado(anio));
}

/**
 * Reconstruye `consolidado-AAAA.json` desde todos los reportes del año: suma los APROBADOS
 * de cada mes y deja la cobertura (cuántas IPS enviaron, cuántas están aprobadas).
 */
export async function reconstruirConsolidado(anio: number): Promise<ConsolidadoAnio> {
  const store = getStore();
  const nombres = (await store.listar("reporte-")).filter(n => {
    const m = PATRON.exec(n);
    return !!m && Number(m[1]) === anio;
  });
  const reportes = (await enLotes(nombres, 8, n => store.leer<Reporte>(n))).filter((r): r is Reporte => !!r);
  const esperadas = (await listarPrestadores()).filter(p => p.activo).length;
  const ahora = new Date().toISOString();

  const meses: Record<string, MesConsolidado> = {};
  for (let mes = 1; mes <= 12; mes++) {
    const delMes = reportes.filter(r => r.mes === mes);
    const aprobados = delMes.filter(r => r.estado === "aprobado");
    if (aprobados.length === 0) continue;
    const snap = combinarSnapshots(aprobados.map(r => r.snapshot));
    meses[nombreMes(mes)] = {
      ...snap,
      origen: "prestadores",
      periodo: periodoDe(anio, mes),
      filename: `Consolidado de prestadores · ${aprobados.length} IPS aprobada${aprobados.length === 1 ? "" : "s"}`,
      modifiedTime: aprobados.map(r => r.revision?.en ?? r.enviadoEn).sort().at(-1) ?? ahora,
      generadoEn: ahora,
      ipsAprobadas: aprobados.map(r => r.ips).sort((a, b) => a.localeCompare(b, "es")),
      cobertura: {
        esperadas,
        enviadas: delMes.length,
        aprobadas: aprobados.length,
        devueltas: delMes.filter(r => r.estado === "devuelto").length,
      },
      calidadPromedio: Math.round(aprobados.reduce((t, r) => t + r.calidad.puntaje, 0) / aprobados.length),
    };
  }

  const nuevo: ConsolidadoAnio = { anio, actualizadoEn: ahora, meses };
  // Se sobrescribe todo el contenido: el consolidado es derivado, no se edita campo a campo.
  await actualizarJson<ConsolidadoAnio>(nombreConsolidado(anio), () => ({}) as ConsolidadoAnio, datos => {
    for (const k of Object.keys(datos)) delete (datos as unknown as Record<string, unknown>)[k];
    Object.assign(datos, nuevo);
  });
  return nuevo;
}
