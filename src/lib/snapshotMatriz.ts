/**
 * Cálculo de la "foto" (snapshot) de una matriz de seguimiento: indicadores,
 * grupos de edad, controles por mes y por visita, por municipio.
 *
 * Es código puro (sin acceso a disco ni red) y se comparte entre:
 *  - el navegador del prestador (calcula su reporte mensual antes de enviarlo),
 *  - el servidor (une los reportes aprobados en el consolidado mensual),
 *  - el script histórico de GitHub Actions.
 * Así los tres calculan exactamente igual.
 *
 * Solo contiene agregados: nunca nombres, documentos ni direcciones.
 */
import { MUNICIPIOS } from "../components/pi/sampleData";
import { detectarColumnaMunicipio } from "./municipioDetect";
import { calcularGruposEdadDesdeExcel, type GrupoConteoExcel } from "./gruposEdadExcel";
import { calcularIndicadoresDesdeExcel, sumGrupos, type IndPorGrupo } from "./indicadoresExcel";
import { contarControlesPorMes, contarControlesPorVisita, MESES_ES, type ConteoMes, type ConteoVisita } from "./contadorControles";

export const FILA_INICIO = 4;

export interface SnapshotMatriz {
  rowsCount: number;
  colMunicipio: string;
  grupos: GrupoConteoExcel;
  indicadores: IndPorGrupo;
  indPorMunicipio: Record<string, IndPorGrupo>;
  gruposPorMunicipio: Record<string, GrupoConteoExcel>;
  controlesPorMes: ConteoMes[];
  controlesPorVisita: ConteoVisita[];
  mesPrincipal: string | null;
}

const normalizar = (s: string) => s.toUpperCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
const capitalizar = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

/** Nombre del mes en español con mayúscula inicial (1 = "Enero"). */
export const nombreMes = (mes: number) => capitalizar(MESES_ES[mes - 1] ?? "");

/** Último instante del mes: fecha contra la que se calcula la edad de cada niño en ese período. */
export const fechaCorteDePeriodo = (anio: number, mes: number) => new Date(anio, mes, 0, 23, 59, 59);

function mesPrincipalDe(controlesPorMes: ConteoMes[]): string | null {
  const mejor = controlesPorMes.reduce((a, b) => (b.conteo > a.conteo ? b : a), controlesPorMes[0]);
  return mejor && mejor.conteo > 0 ? capitalizar(mejor.mes) : null;
}

/** Calcula el snapshot completo de una matriz. `fechaReferencia`: fecha de corte para las edades. */
export function calcularSnapshot(rawRows: Record<string, unknown>[], fechaReferencia: Date, startRow = FILA_INICIO): SnapshotMatriz {
  const colMunicipio = detectarColumnaMunicipio(rawRows, startRow, MUNICIPIOS);
  const grupos = calcularGruposEdadDesdeExcel(rawRows, startRow, fechaReferencia);
  const indicadores = calcularIndicadoresDesdeExcel(rawRows, startRow, undefined, colMunicipio, fechaReferencia);

  const indPorMunicipio: Record<string, IndPorGrupo> = {};
  const gruposPorMunicipio: Record<string, GrupoConteoExcel> = {};
  for (const mun of MUNICIPIOS) {
    const nombreNorm = normalizar(mun.nombre);
    indPorMunicipio[mun.id] = calcularIndicadoresDesdeExcel(rawRows, startRow, [nombreNorm], colMunicipio, fechaReferencia);
    const filas = rawRows.filter((row, i) => {
      if (i < startRow) return false;
      const val = normalizar(String(row?.[colMunicipio] ?? "").trim());
      return !!val && val.length >= 3 && (val === nombreNorm || val.includes(nombreNorm));
    });
    gruposPorMunicipio[mun.id] = calcularGruposEdadDesdeExcel([...rawRows.slice(0, startRow), ...filas], startRow, fechaReferencia);
  }

  const controlesPorMes = contarControlesPorMes(rawRows, startRow, fechaReferencia.getFullYear());
  return {
    rowsCount: Math.max(0, rawRows.length - startRow),
    colMunicipio,
    grupos,
    indicadores,
    indPorMunicipio,
    gruposPorMunicipio,
    controlesPorMes,
    controlesPorVisita: contarControlesPorVisita(rawRows, startRow),
    mesPrincipal: mesPrincipalDe(controlesPorMes),
  };
}

/** Quita los municipios sin niños para que el reporte guardado en Drive sea liviano. */
export function compactarSnapshot(s: SnapshotMatriz): SnapshotMatriz {
  const indPorMunicipio: Record<string, IndPorGrupo> = {};
  const gruposPorMunicipio: Record<string, GrupoConteoExcel> = {};
  for (const id of Object.keys(s.gruposPorMunicipio)) {
    if ((s.gruposPorMunicipio[id]?.total ?? 0) === 0 && (s.indPorMunicipio[id]?.todos.total ?? 0) === 0) continue;
    gruposPorMunicipio[id] = s.gruposPorMunicipio[id];
    indPorMunicipio[id] = s.indPorMunicipio[id];
  }
  return { ...s, indPorMunicipio, gruposPorMunicipio };
}

// ── Unión de snapshots (consolidación de varias IPS en un mismo período) ────

const GRUPOS_EDAD = ["0-6m", "7-12m", "13-24m", "25-59m", "60m+"] as const;

const gruposVacio = (): GrupoConteoExcel => calcularGruposEdadDesdeExcel([], FILA_INICIO);
const indVacio = (): IndPorGrupo => calcularIndicadoresDesdeExcel([], FILA_INICIO);

export function sumarGruposEdad(lista: GrupoConteoExcel[]): GrupoConteoExcel {
  const r = gruposVacio();
  for (const g of lista) {
    for (const k of [...GRUPOS_EDAD, "sinFecha", "total"] as const) r[k] += g[k] ?? 0;
  }
  return r;
}

export function sumarIndPorGrupo(lista: IndPorGrupo[]): IndPorGrupo {
  if (lista.length === 0) return indVacio();
  const r = {} as IndPorGrupo;
  for (const k of GRUPOS_EDAD) r[k] = sumGrupos(lista.map(x => x[k]));
  r.todos = sumGrupos(GRUPOS_EDAD.map(k => r[k]));
  return r;
}

/** Suma los snapshots de varias IPS del mismo período. Todos los municipios quedan presentes (con ceros si no hay niños). */
export function combinarSnapshots(lista: SnapshotMatriz[]): SnapshotMatriz {
  const indPorMunicipio: Record<string, IndPorGrupo> = {};
  const gruposPorMunicipio: Record<string, GrupoConteoExcel> = {};
  for (const mun of MUNICIPIOS) {
    indPorMunicipio[mun.id] = sumarIndPorGrupo(lista.map(s => s.indPorMunicipio?.[mun.id]).filter((x): x is IndPorGrupo => !!x));
    gruposPorMunicipio[mun.id] = sumarGruposEdad(lista.map(s => s.gruposPorMunicipio?.[mun.id]).filter((x): x is GrupoConteoExcel => !!x));
  }

  const controlesPorMes: ConteoMes[] = MESES_ES.map((mes, i) => ({
    mes,
    numero: i + 1,
    conteo: lista.reduce((t, s) => t + (s.controlesPorMes?.find(c => c.numero === i + 1)?.conteo ?? 0), 0),
  }));

  const base = lista[0]?.controlesPorVisita ?? [];
  const controlesPorVisita: ConteoVisita[] = base.map(v => ({
    ...v,
    conteo: lista.reduce((t, s) => t + (s.controlesPorVisita?.find(c => c.col === v.col)?.conteo ?? 0), 0),
  }));

  return {
    rowsCount: lista.reduce((t, s) => t + s.rowsCount, 0),
    colMunicipio: lista[0]?.colMunicipio ?? "M",
    grupos: sumarGruposEdad(lista.map(s => s.grupos)),
    indicadores: sumarIndPorGrupo(lista.map(s => s.indicadores)),
    indPorMunicipio,
    gruposPorMunicipio,
    controlesPorMes,
    controlesPorVisita,
    mesPrincipal: mesPrincipalDe(controlesPorMes),
  };
}
