/**
 * Cargue masivo: separa una matriz con varias IPS (columna X = IPS de atención) en un grupo de
 * filas por IPS del catálogo. Código puro: se ejecuta en el navegador del administrador.
 */
import { FILA_INICIO } from "./snapshotMatriz";

type Fila = Record<string, unknown>;

const norm = (s: unknown) => String(s ?? "").toUpperCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/\s+/g, " ").trim();
const COMUNES = new Set(["IPSI", "IPS", "ESE", "SAS", "HOSPITAL", "SALUD", "DEL", "LOS", "LAS", "SANTA", "SAN"]);
const tokens = (s: string) => norm(s).split(/[^A-Z0-9]+/).filter(t => t.length >= 4 && !COMUNES.has(t));

export interface GrupoIps {
  /** Texto original de la columna X (el primero que apareció con esa escritura normalizada). */
  etiqueta: string;
  clave: string;
  filas: number;
  /** IPS del catálogo a la que se asigna automáticamente ("" si no hubo coincidencia única). */
  ips: string;
}

/** IPS del catálogo que corresponde al texto de la matriz: coincidencia exacta o por palabras distintivas, solo si es única. */
export function coincidirIps(valor: string, catalogo: string[]): string {
  const v = norm(valor);
  if (!v) return "";
  const exactas = catalogo.filter(c => norm(c) === v);
  if (exactas.length === 1) return exactas[0];
  const tv = new Set(tokens(v));
  const candidatas = catalogo
    .map(c => ({ c, t: tokens(c) }))
    .filter(x => x.t.length > 0 && x.t.every(t => tv.has(t)));
  if (candidatas.length === 0) return "";
  const mejor = Math.max(...candidatas.map(x => x.t.length));
  const top = candidatas.filter(x => x.t.length === mejor);
  return top.length === 1 ? top[0].c : "";
}

const esFilaDeNino = (row: Fila | undefined) => !!row && (String(row["G"] ?? "").trim() !== "" || String(row["H"] ?? "").trim() !== "");

/** Cuenta las filas de niños por cada escritura distinta de la columna X y propone la IPS del catálogo. */
export function agruparPorIps(rows: Fila[], catalogo: string[]): GrupoIps[] {
  const grupos = new Map<string, GrupoIps>();
  for (let i = FILA_INICIO; i < rows.length; i++) {
    if (!esFilaDeNino(rows[i])) continue;
    const etiqueta = String(rows[i]["X"] ?? "").trim();
    const clave = norm(etiqueta);
    let g = grupos.get(clave);
    if (!g) grupos.set(clave, (g = { etiqueta: etiqueta || "(sin IPS)", clave, filas: 0, ips: coincidirIps(etiqueta, catalogo) }));
    g.filas++;
  }
  return [...grupos.values()].sort((a, b) => b.filas - a.filas);
}

/** Filas de una IPS (encabezado de la matriz + las filas de sus grupos), en el orden original. */
export function filasDeIps(rows: Fila[], claves: Set<string>): Fila[] {
  const salida: Fila[] = rows.slice(0, FILA_INICIO);
  for (let i = FILA_INICIO; i < rows.length; i++) {
    if (esFilaDeNino(rows[i]) && claves.has(norm(rows[i]["X"]))) salida.push(rows[i]);
  }
  return salida;
}
