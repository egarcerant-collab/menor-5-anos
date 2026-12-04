"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ResumenReporte } from "@/lib/auth/reportes";
import { parseMatrizRawRowsOnly } from "@/lib/parseMatrizWorkbook";
import { calcularSnapshot, fechaCorteDePeriodo, nombreMes } from "@/lib/snapshotMatriz";
import { evaluarCalidad, UMBRAL_AMARILLO, UMBRAL_VERDE, type Semaforo } from "@/lib/calidad";

const MESES = Array.from({ length: 12 }, (_, i) => i + 1);
const fmt = (n: number) => n.toLocaleString("es-CO");

const SEMAFORO: Record<Semaforo, { texto: string; clase: string }> = {
  verde: { texto: "Aprobado para revisión", clase: "bg-emerald-100 text-emerald-800 border-emerald-300" },
  amarillo: { texto: "Con observaciones", clase: "bg-amber-100 text-amber-800 border-amber-300" },
  rojo: { texto: "No cumple el mínimo de calidad", clase: "bg-red-100 text-red-800 border-red-300" },
};
const ESTADO: Record<string, { texto: string; clase: string }> = {
  enviado: { texto: "En revisión por la EPSI", clase: "bg-sky-100 text-sky-800" },
  devuelto: { texto: "Devuelto: corrige y reenvía", clase: "bg-amber-100 text-amber-800" },
  aprobado: { texto: "Aprobado", clase: "bg-emerald-100 text-emerald-800" },
};
const SEVERIDAD: Record<string, string> = { critico: "text-red-700", alto: "text-orange-700", medio: "text-amber-700", bajo: "text-slate-500" };

function periodoInicial() {
  const hoy = new Date();
  // Por defecto se reporta el mes anterior (el mes ya cerrado)
  const d = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
  return { anio: d.getFullYear(), mes: d.getMonth() + 1 };
}

export default function ReportePrestador({ ips }: { ips: string }) {
  const inicial = useMemo(periodoInicial, []);
  const [anio, setAnio] = useState(inicial.anio);
  const [mes, setMes] = useState(inicial.mes);
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [archivo, setArchivo] = useState<{ nombre: string } | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [digitados, setDigitados] = useState({ totalNinos: "", totalControles: "", vacunacionCompleta: "" });
  const [enviando, setEnviando] = useState(false);
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);
  const [reportes, setReportes] = useState<ResumenReporte[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  const anioActual = new Date().getFullYear();
  const anios = Array.from({ length: anioActual - 2024 + 1 }, (_, i) => anioActual - i);
  const futuro = new Date(anio, mes - 1, 1) > new Date();

  async function cargarReportes() {
    try {
      const r = await fetch("/api/reportes");
      const d = await r.json();
      if (r.ok) setReportes(d.reportes ?? []);
    } catch {
      /* el historial es informativo: si falla no bloquea el envío */
    }
  }
  useEffect(() => {
    cargarReportes();
  }, []);

  const existente = reportes.find(r => r.anio === anio && r.mes === mes);
  const bloqueado = existente?.estado === "aprobado";

  async function alElegirArchivo(file: File | undefined) {
    setMensaje(null);
    setRows(null);
    setArchivo(null);
    if (!file) return;
    if (!/\.xlsx?$/i.test(file.name)) {
      setMensaje({ tipo: "error", texto: "El archivo debe ser un Excel (.xlsx)." });
      return;
    }
    setProcesando(true);
    // Cede el control al navegador para pintar "Procesando…" antes del trabajo pesado
    await new Promise(r => setTimeout(r, 50));
    try {
      const { rawRows } = parseMatrizRawRowsOnly(await file.arrayBuffer());
      setRows(rawRows);
      setArchivo({ nombre: file.name });
    } catch (e) {
      setMensaje({ tipo: "error", texto: `No se pudo leer el archivo: ${(e as Error).message}` });
    } finally {
      setProcesando(false);
    }
  }

  // La edad de cada niño se calcula al último día del período elegido
  const snapshot = useMemo(() => (rows ? calcularSnapshot(rows, fechaCorteDePeriodo(anio, mes)) : null), [rows, anio, mes]);

  const digitadosNum = useMemo(() => {
    const n = (v: string) => (v.trim() === "" ? undefined : Number(v.replace(/\D/g, "")));
    return { totalNinos: n(digitados.totalNinos), totalControles: n(digitados.totalControles), vacunacionCompleta: n(digitados.vacunacionCompleta) };
  }, [digitados]);

  const calidad = useMemo(
    () => (rows && snapshot ? evaluarCalidad(rows, { anio, mes, ips, snapshot, digitados: digitadosNum }) : null),
    [rows, snapshot, anio, mes, ips, digitadosNum],
  );

  async function enviar() {
    if (!rows || !snapshot || !calidad || !archivo) return;
    setEnviando(true);
    setMensaje(null);
    try {
      const r = await fetch("/api/reportes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          anio,
          mes,
          snapshot,
          calidad,
          archivo: { nombre: archivo.nombre, filas: snapshot.rowsCount },
          digitados: digitadosNum,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "No se pudo enviar el reporte");
      setMensaje({ tipo: "ok", texto: `Reporte de ${nombreMes(mes)} ${anio} enviado (versión ${d.reporte.version}). La EPSI lo revisará.` });
      setRows(null);
      setArchivo(null);
      setDigitados({ totalNinos: "", totalControles: "", vacunacionCompleta: "" });
      if (inputRef.current) inputRef.current.value = "";
      cargarReportes();
    } catch (e) {
      setMensaje({ tipo: "error", texto: (e as Error).message });
    } finally {
      setEnviando(false);
    }
  }

  const todos = snapshot?.indicadores.todos;
  const puedeEnviar = !!calidad && calidad.semaforo !== "rojo" && !enviando && !futuro && !bloqueado;

  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 sm:p-6 space-y-5">
      <div>
        <h2 className="text-lg font-bold text-slate-900">Reporte mensual</h2>
        <p className="text-sm text-slate-500 mt-1">
          Carga la matriz de seguimiento de tu IPS para el período que vas a reportar. El archivo se lee en tu navegador y no se sube:
          solo se envían los totales y el informe de calidad.
        </p>
      </div>

      {/* 1. Período */}
      <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
        <p className="text-sm font-semibold text-slate-700">1. Período que reportas</p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <label className="text-sm text-slate-600">
            Año{" "}
            <select value={anio} onChange={e => setAnio(Number(e.target.value))} className="ml-1 rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
              {anios.map(a => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
          <label className="text-sm text-slate-600">
            Mes{" "}
            <select value={mes} onChange={e => setMes(Number(e.target.value))} className="ml-1 rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
              {MESES.map(m => <option key={m} value={m}>{nombreMes(m)}</option>)}
            </select>
          </label>
          <span className="rounded-full bg-violet-100 text-violet-800 px-3 py-1 text-sm font-semibold">
            {nombreMes(mes)} {anio}
          </span>
        </div>
        {futuro && <p className="text-sm text-red-700 mt-2">Ese mes aún no ha comenzado: elige un período ya iniciado.</p>}
        {existente && (
          <p className="text-sm mt-2 text-slate-600">
            Ya existe un reporte de este período (versión {existente.version}):{" "}
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${ESTADO[existente.estado].clase}`}>{ESTADO[existente.estado].texto}</span>
            {existente.estado === "devuelto" && existente.revision?.comentario && <span className="block mt-1 text-amber-800">Motivo: {existente.revision.comentario}</span>}
            {bloqueado && <span className="block mt-1">Ya fue aprobado. Si necesitas corregirlo, pide a la EPSI que lo devuelva.</span>}
          </p>
        )}
      </div>

      {/* 2. Archivo */}
      <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
        <p className="text-sm font-semibold text-slate-700">2. Matriz de seguimiento (Excel)</p>
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls"
          disabled={procesando || bloqueado}
          onChange={e => alElegirArchivo(e.target.files?.[0])}
          className="mt-2 block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-violet-600 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-white hover:file:bg-violet-700"
        />
        {procesando && <p className="text-sm text-violet-700 mt-2">Procesando el archivo… puede tardar unos segundos.</p>}
        {archivo && snapshot && (
          <p className="text-sm text-slate-600 mt-2">
            <strong>{archivo.nombre}</strong> · {fmt(snapshot.rowsCount)} filas · {fmt(snapshot.grupos.total)} niños con edad válida a {nombreMes(mes)} {anio}
          </p>
        )}
      </div>

      {/* 3. Totales digitados */}
      {rows && (
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
          <p className="text-sm font-semibold text-slate-700">3. Totales de tu institución (opcional, recomendado)</p>
          <p className="text-xs text-slate-500">El sistema los compara con lo que calcula desde la matriz; si no coinciden, lo marca como inconsistencia.</p>
          <div className="mt-2 grid gap-3 sm:grid-cols-3">
            {([["totalNinos", "Niños en seguimiento"], ["totalControles", "Controles realizados"], ["vacunacionCompleta", "Con vacunación completa"]] as const).map(([k, etiqueta]) => (
              <label key={k} className="text-sm text-slate-600">
                {etiqueta}
                <input
                  inputMode="numeric"
                  value={digitados[k]}
                  onChange={e => setDigitados(d => ({ ...d, [k]: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                  placeholder="Total"
                />
              </label>
            ))}
          </div>
        </div>
      )}

      {/* Resultado */}
      {calidad && snapshot && todos && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className={`rounded-xl border px-4 py-2 text-2xl font-bold ${SEMAFORO[calidad.semaforo].clase}`}>{calidad.puntaje}/100</span>
            <div>
              <p className="font-semibold text-slate-900">{SEMAFORO[calidad.semaforo].texto}</p>
              <p className="text-xs text-slate-500">
                Verde desde {UMBRAL_VERDE} · amarillo desde {UMBRAL_AMARILLO} · por debajo de {UMBRAL_AMARILLO} no se puede enviar. Filas evaluadas: {fmt(calidad.filasEvaluadas)}.
              </p>
            </div>
          </div>

          <dl className="grid gap-3 sm:grid-cols-4 text-sm">
            {[
              ["Niños", todos.total],
              ["Controles", todos.total_controles],
              ["Vacunación completa", todos.vacunacion_completa],
              ["Con hemoglobina", todos.tamizaje_hemoglobina],
            ].map(([t, v]) => (
              <div key={String(t)} className="rounded-xl border border-slate-200 p-3">
                <dt className="text-slate-500">{t}</dt>
                <dd className="text-xl font-bold text-slate-900">{fmt(Number(v))}</dd>
              </div>
            ))}
          </dl>

          {calidad.hallazgos.length === 0 ? (
            <p className="text-sm text-emerald-700">No se encontraron hallazgos de calidad.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr><th className="py-2">Hallazgo</th><th>Columna</th><th className="text-right">Filas</th><th className="text-right">%</th><th>Ejemplos (n.º de fila)</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {calidad.hallazgos.map(h => (
                    <tr key={h.id} className="align-top">
                      <td className="py-2 pr-3">
                        <span className={`font-semibold ${SEVERIDAD[h.severidad]}`}>{h.severidad.toUpperCase()}</span> · {h.descripcion}
                      </td>
                      <td className="pr-3 font-mono text-xs">{h.columna ?? "—"}</td>
                      <td className="text-right pr-3">{h.filas ? fmt(h.filas) : "—"}</td>
                      <td className="text-right pr-3">{h.filas ? `${(h.tasa * 100).toFixed(1)}%` : "—"}</td>
                      <td className="text-xs text-slate-500">{h.ejemplos.join(", ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <button
            onClick={enviar}
            disabled={!puedeEnviar}
            className="rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {enviando ? "Enviando…" : `Enviar reporte de ${nombreMes(mes)} ${anio}`}
          </button>
          {calidad.semaforo === "rojo" && <p className="text-sm text-red-700">Corrige los hallazgos en tu matriz y vuelve a cargar el archivo.</p>}
        </div>
      )}

      {mensaje && (
        <div className={`text-sm rounded-xl border px-3 py-2 ${mensaje.tipo === "ok" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-800"}`}>{mensaje.texto}</div>
      )}

      {/* Historial */}
      <div>
        <h3 className="font-bold text-slate-900">Mis reportes</h3>
        {reportes.length === 0 ? (
          <p className="text-sm text-slate-500 mt-1">Aún no has enviado reportes.</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {reportes.map(r => (
              <li key={r.periodo} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-slate-900">{nombreMes(r.mes)} {r.anio} <span className="text-slate-400 font-normal">· v{r.version} · calidad {r.calidad.puntaje}/100</span></span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${ESTADO[r.estado].clase}`}>{ESTADO[r.estado].texto}</span>
                {r.estado === "devuelto" && r.revision?.comentario && <span className="w-full text-amber-800">Motivo: {r.revision.comentario}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
