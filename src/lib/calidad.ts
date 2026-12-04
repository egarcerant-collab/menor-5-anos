/**
 * Motor de calidad del dato para el reporte mensual de las IPS.
 *
 * Evalúa las filas de la matriz de seguimiento (rawRows con claves = letra de
 * columna) y devuelve un puntaje 0-100, un semáforo y la lista de hallazgos.
 * Los hallazgos solo llevan NÚMERO DE FILA y columna, nunca datos del niño,
 * para que el informe pueda circular sin exponer información personal.
 *
 * Código puro: corre en el navegador del prestador (antes de enviar) y se
 * vuelve a usar en el servidor para recalcular puntaje y semáforo.
 */
import { C, CONTROLES_POR_GRUPO } from "./indicadoresExcel";
import { COLS_FECHA } from "./contadorControles";
import { MUNICIPIOS } from "../components/pi/sampleData";
import { FILA_INICIO, fechaCorteDePeriodo, type SnapshotMatriz } from "./snapshotMatriz";

export type Dimension = "completitud" | "validez" | "consistencia" | "unicidad" | "territorial" | "oportunidad";
export type Severidad = "critico" | "alto" | "medio" | "bajo";
export type Semaforo = "verde" | "amarillo" | "rojo";

export interface Hallazgo {
  id: string;
  dimension: Dimension;
  severidad: Severidad;
  descripcion: string;
  columna?: string;
  /** Filas afectadas (0 en reglas globales como la oportunidad o el cruce de totales). */
  filas: number;
  /** Proporción de filas afectadas sobre las evaluadas (1 en reglas globales). */
  tasa: number;
  /** Hasta 10 números de fila de Excel como ejemplo. */
  ejemplos: number[];
}

export interface ResultadoCalidad {
  puntaje: number;
  semaforo: Semaforo;
  filasEvaluadas: number;
  hallazgos: Hallazgo[];
}

export interface TotalesDigitados {
  totalNinos?: number;
  totalControles?: number;
  vacunacionCompleta?: number;
}

export interface ParametrosCalidad {
  anio: number;
  mes: number;
  ips: string;
  startRow?: number;
  /** Fecha de la evaluación (por defecto, ahora). Se parametriza para pruebas. */
  ahora?: Date;
  /** Día del mes siguiente hasta el cual la entrega es oportuna. */
  diaLimite?: number;
  digitados?: TotalesDigitados;
  /** Para el cruce de totales digitados contra los calculados. */
  snapshot?: SnapshotMatriz;
}

// ── Parámetros de la evaluación (ajustables) ───────────────────────────────
export const UMBRAL_VERDE = 95;
export const UMBRAL_AMARILLO = 85;
export const DIA_LIMITE_ENTREGA = 10;
/** Hasta esta proporción de filas con error no se penaliza (ruido normal de digitación). */
const TOLERANCIA = 0.01;
/** A partir de esta proporción la regla resta su peso completo. */
const SATURACION = 0.1;
const PESO: Record<Severidad, number> = { critico: 30, alto: 15, medio: 8, bajo: 3 };

export const semaforoDe = (puntaje: number): Semaforo => (puntaje >= UMBRAL_VERDE ? "verde" : puntaje >= UMBRAL_AMARILLO ? "amarillo" : "rojo");

/** Puntaje a partir de los hallazgos (se usa igual en navegador y servidor). */
export function puntajeDesdeHallazgos(hallazgos: Pick<Hallazgo, "severidad" | "tasa">[], filasEvaluadas: number): number {
  if (filasEvaluadas <= 0) return 0;
  let penalizacion = 0;
  for (const h of hallazgos) {
    const factor = Math.min(1, Math.max(0, (h.tasa - TOLERANCIA) / (SATURACION - TOLERANCIA)));
    penalizacion += (PESO[h.severidad] ?? 0) * factor;
  }
  return Math.max(0, Math.round(100 - penalizacion));
}

// ── Utilidades de lectura de celdas ────────────────────────────────────────
const norm = (v: unknown) => String(v ?? "").toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
const vacio = (v: unknown) => norm(v) === "";
const SIN_DATO = new Set(["", "NO REPORTA", "N/A", "NA", "SIN DATO", "NO APLICA", "NINGUNO", "0"]);

function numero(v: unknown): number | null {
  if (typeof v === "number") return isFinite(v) ? v : null;
  if (typeof v === "string") {
    const n = parseFloat(v.replace(",", "."));
    return isNaN(n) ? null : n;
  }
  return null;
}

function fecha(v: unknown): Date | null {
  if (v == null) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  const serial = typeof v === "number" ? v : typeof v === "string" && !isNaN(Number(v.replace(",", "."))) ? Number(v.replace(",", ".")) : null;
  if (serial !== null) {
    if (serial <= 1) return null;
    const d = new Date(Math.round((serial - 25569) * 86400 * 1000));
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof v === "string") {
    const limpio = v.replace(/[\x00-\x1F]/g, "").trim();
    if (!limpio) return null;
    const d = new Date(limpio);
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function mesesEntre(desde: Date, hasta: Date): number {
  let m = (hasta.getFullYear() - desde.getFullYear()) * 12 + (hasta.getMonth() - desde.getMonth());
  if (hasta.getDate() < desde.getDate()) m--;
  return m;
}

/** Edad (en meses) permitida al momento de cada control, con la tolerancia de 1 mes ya incluida. */
const RANGO_EDAD_CONTROL: Record<string, [number, number]> = {
  AM: [0, 2], AX: [1, 4], BG: [3, 6], BP: [5, 9], CA: [8, 12], CL: [11, 19],
  CW: [18, 24], DH: [23, 30], DS: [29, 36], ED: [35, 48], EO: [47, 60], EZ: [59, 72],
};

/** Valores válidos de la columna Y (esquema de vacunación completo para la edad). */
const CATALOGO_VACUNACION = new Set(["SI", "S", "NO", "N", "SUSCEPTIBLE", "RENUENTE", "RENUENTES", "NO REPORTA"]);

const CONTROLES = Object.values(CONTROLES_POR_GRUPO).flat();
const MUNICIPIOS_NORM = new Set(MUNICIPIOS.map(m => norm(m.nombre)));
const PALABRAS_COMUNES = new Set(["IPSI", "IPS", "ESE", "SALUD", "HOSPITAL", "CENTRO", "DEL", "DE", "LA", "LOS", "LAS"]);
const tokensIps = (s: string) => norm(s).split(/[^A-Z0-9]+/).filter(t => t.length >= 4 && !PALABRAS_COMUNES.has(t));

// ── Definición de reglas ───────────────────────────────────────────────────
interface Regla {
  id: string;
  dimension: Dimension;
  severidad: Severidad;
  descripcion: string;
  columna?: string;
}

const REGLAS: Regla[] = [
  { id: "C1", dimension: "completitud", severidad: "critico", columna: "H", descripcion: "Fecha de nacimiento vacía o ilegible" },
  { id: "C2", dimension: "completitud", severidad: "alto", columna: "G", descripcion: "Número de documento del menor vacío o 'NO REPORTA'" },
  { id: "C3", dimension: "completitud", severidad: "medio", columna: "K", descripcion: "Sexo vacío o diferente de M/F" },
  { id: "C4", dimension: "completitud", severidad: "alto", columna: "M", descripcion: "Municipio de residencia vacío" },
  { id: "C5", dimension: "completitud", severidad: "medio", columna: "Y", descripcion: "Estado del esquema de vacunación sin reportar (vacío o 'NO REPORTA')" },
  { id: "V1", dimension: "validez", severidad: "alto", columna: "H", descripcion: "Fecha de nacimiento posterior al cierre del período" },
  { id: "V2", dimension: "validez", severidad: "alto", columna: "H", descripcion: "Edad fuera de la población objetivo (6 años o más)" },
  { id: "V3", dimension: "validez", severidad: "alto", descripcion: "Fecha de un control anterior a la fecha de nacimiento" },
  { id: "V4", dimension: "validez", severidad: "alto", descripcion: "Fecha de un control posterior al cierre del período reportado" },
  { id: "V5", dimension: "validez", severidad: "medio", descripcion: "Peso (0,5-30 kg) o talla (30-125 cm) fuera de rango plausible" },
  { id: "V6", dimension: "validez", severidad: "medio", columna: "Y", descripcion: "Esquema de vacunación fuera del catálogo (SI, NO, SUSCEPTIBLE, RENUENTES, NO REPORTA)" },
  { id: "K1", dimension: "consistencia", severidad: "medio", descripcion: "Control registrado que no corresponde a la edad del niño en esa fecha" },
  { id: "K2", dimension: "consistencia", severidad: "medio", columna: "AV", descripcion: "Meses de lactancia exclusiva mayores que la edad del niño" },
  { id: "K3", dimension: "consistencia", severidad: "medio", descripcion: "Clasificación nutricional sin peso o talla en el mismo control" },
  { id: "K4", dimension: "consistencia", severidad: "bajo", columna: "AO", descripcion: "Peso al nacer fuera de rango plausible (0,5-6 kg)" },
  { id: "U1", dimension: "unicidad", severidad: "alto", columna: "G", descripcion: "Documento repetido dentro del mismo archivo" },
  { id: "T1", dimension: "territorial", severidad: "medio", columna: "M", descripcion: "Municipio no reconocido en el catálogo del territorio" },
  { id: "T2", dimension: "territorial", severidad: "bajo", columna: "X", descripcion: "IPS de atención no coincide con la IPS que reporta" },
];
const REGLA = Object.fromEntries(REGLAS.map(r => [r.id, r])) as Record<string, Regla>;

// ── Evaluación ─────────────────────────────────────────────────────────────
export function evaluarCalidad(rawRows: Record<string, unknown>[], p: ParametrosCalidad): ResultadoCalidad {
  const inicio = p.startRow ?? FILA_INICIO;
  const corte = fechaCorteDePeriodo(p.anio, p.mes);
  const ahora = p.ahora ?? new Date();
  const colMun = p.snapshot?.colMunicipio ?? "M";
  const tokensPropios = tokensIps(p.ips);

  const filasPorRegla: Record<string, { n: number; ejemplos: number[] }> = {};
  const marcar = (id: string, filaExcel: number) => {
    const r = (filasPorRegla[id] ??= { n: 0, ejemplos: [] });
    r.n++;
    if (r.ejemplos.length < 10) r.ejemplos.push(filaExcel);
  };

  const documentos = new Map<string, number>();
  let evaluadas = 0;

  // Los datos empiezan en la primera fila con una fecha de nacimiento legible: las
  // filas anteriores son títulos y encabezados del formato oficial, no niños.
  let primera = -1;
  for (let i = inicio; i < rawRows.length; i++) {
    if (fecha(rawRows[i]?.[C.FECHA_NAC]) !== null) { primera = i; break; }
  }

  for (let i = primera < 0 ? rawRows.length : primera; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (!row) continue;
    // Fila real = tiene fecha de nacimiento o documento (ignora filas con solo formato)
    if (vacio(row[C.FECHA_NAC]) && vacio(row["G"])) continue;
    evaluadas++;
    const fila = i + 1; // número de fila en Excel (rawRows arranca en la fila 1)

    // Completitud
    const nac = fecha(row[C.FECHA_NAC]);
    if (!nac) marcar("C1", fila);
    if (SIN_DATO.has(norm(row["G"]))) marcar("C2", fila);
    const sexo = norm(row["K"]);
    if (!(sexo.startsWith("M") || sexo.startsWith("F"))) marcar("C3", fila);
    if (vacio(row[colMun])) marcar("C4", fila);

    // Validez: nacimiento
    let edadMeses: number | null = null;
    if (nac) {
      if (nac > corte) marcar("V1", fila);
      else {
        edadMeses = mesesEntre(nac, corte);
        if (edadMeses >= 72) marcar("V2", fila);
      }
    }

    // Validez/consistencia de los controles
    let antesNacer = false, despuesCorte = false, edadNoCorresponde = false;
    for (const col of COLS_FECHA) {
      const f = fecha(row[col]);
      if (!f) continue;
      if (nac && f < nac) antesNacer = true;
      if (f > corte) despuesCorte = true;
      const rango = RANGO_EDAD_CONTROL[col];
      if (nac && rango && f >= nac && f <= corte) {
        const m = mesesEntre(nac, f);
        if (m < rango[0] || m > rango[1]) edadNoCorresponde = true;
      }
    }
    if (antesNacer) marcar("V3", fila);
    if (despuesCorte) marcar("V4", fila);
    if (edadNoCorresponde) marcar("K1", fila);

    let pesoTallaFuera = false, clasSinMedida = false;
    for (const c of CONTROLES) {
      const peso = numero(row[c.pesoCol]);
      const talla = numero(row[c.tallaCol]);
      if ((peso !== null && peso > 0 && (peso < 0.5 || peso > 30)) || (talla !== null && talla > 0 && (talla < 30 || talla > 125))) pesoTallaFuera = true;
      if (!vacio(row[c.clasCol]) && (!(peso && peso > 0) || !(talla && talla > 0))) clasSinMedida = true;
    }
    if (pesoTallaFuera) marcar("V5", fila);
    if (clasSinMedida) marcar("K3", fila);

    const vac = norm(row[C.VACUNACION]);
    if (vac === "" || vac === "NO REPORTA") marcar("C5", fila);
    else if (!CATALOGO_VACUNACION.has(vac)) marcar("V6", fila);

    const lact = numero(row[C.MESES_LACTANCIA]);
    if (lact !== null && edadMeses !== null && lact > edadMeses + 1) marcar("K2", fila);
    const pn = numero(row[C.PESO_NACER]);
    if (pn !== null && pn > 0 && (pn < 0.5 || pn > 6)) marcar("K4", fila);

    // Unicidad
    const doc = norm(row["G"]);
    if (!SIN_DATO.has(doc)) {
      const clave = `${norm(row["F"])}|${doc}`;
      if (documentos.has(clave)) marcar("U1", fila);
      else documentos.set(clave, fila);
    }

    // Territorial
    const mun = norm(row[colMun]);
    if (mun && ![...MUNICIPIOS_NORM].some(m => mun === m || mun.includes(m))) marcar("T1", fila);
    const ipsFila = norm(row["X"]);
    if (ipsFila && tokensPropios.length > 0 && !tokensPropios.some(t => ipsFila.includes(t))) marcar("T2", fila);
  }

  const hallazgos: Hallazgo[] = [];
  for (const [id, { n, ejemplos }] of Object.entries(filasPorRegla)) {
    const r = REGLA[id];
    hallazgos.push({ ...r, filas: n, tasa: evaluadas ? n / evaluadas : 1, ejemplos });
  }

  const global = (id: string, dimension: Dimension, severidad: Severidad, descripcion: string, columna?: string) =>
    hallazgos.push({ id, dimension, severidad, descripcion, columna, filas: 0, tasa: 1, ejemplos: [] });

  if (evaluadas === 0) {
    global("G1", "completitud", "critico", "El archivo no tiene filas de datos válidas (revise la hoja MODIFICADO y que la fecha de nacimiento esté en la columna H)");
  }

  // Oportunidad: fecha límite = día `diaLimite` del mes siguiente al reportado
  const diaLimite = p.diaLimite ?? DIA_LIMITE_ENTREGA;
  const limite = new Date(p.anio, p.mes, diaLimite, 23, 59, 59);
  if (ahora > limite) {
    global("O1", "oportunidad", "bajo", `Entrega extemporánea (fecha límite: ${limite.toLocaleDateString("es-CO")})`);
  }

  // Cruce de totales digitados contra los calculados desde la matriz
  const d = p.digitados;
  const s = p.snapshot;
  if (d && s) {
    const todos = s.indicadores.todos;
    const cruce: [number | undefined, number, string, string][] = [
      [d.totalNinos, todos.total, "X1", "Total de niños digitado no coincide con el calculado desde la matriz"],
      [d.totalControles, todos.total_controles, "X2", "Total de controles digitado no coincide con el calculado desde la matriz"],
      [d.vacunacionCompleta, todos.vacunacion_completa, "X3", "Niños con vacunación completa digitado no coincide con el calculado desde la matriz"],
    ];
    for (const [digitado, calculado, id, texto] of cruce) {
      if (digitado !== undefined && digitado !== calculado) {
        global(id, "consistencia", "alto", `${texto} (digitado ${digitado}, calculado ${calculado})`);
      }
    }
  }

  const orden: Severidad[] = ["critico", "alto", "medio", "bajo"];
  hallazgos.sort((a, b) => orden.indexOf(a.severidad) - orden.indexOf(b.severidad) || b.tasa - a.tasa);

  const puntaje = puntajeDesdeHallazgos(hallazgos, evaluadas);
  return { puntaje, semaforo: semaforoDe(puntaje), filasEvaluadas: evaluadas, hallazgos };
}
