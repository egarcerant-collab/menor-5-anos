"use client";

import { useMemo, useRef, useState } from "react";
import { parseMatrizRawRowsOnly } from "@/lib/parseMatrizWorkbook";
import { calcularSnapshot, fechaCorteDePeriodo, nombreMes } from "@/lib/snapshotMatriz";
import { evaluarCalidad } from "@/lib/calidad";
import { agruparPorIps, filasDeIps, type GrupoIps } from "@/lib/cargueMasivo";

const fmt = (n: number) => n.toLocaleString("es-CO");
const pausa = () => new Promise(r => setTimeout(r, 30));
const MESES = Array.from({ length: 12 }, (_, i) => i + 1);

type Estado = { ips: string; texto: string; tipo: "ok" | "aviso" | "error" };

export default function CargueMasivo({ catalogo }: { catalogo: string[] }) {
  const hoy = new Date();
  const [anio, setAnio] = useState(hoy.getFullYear());
  const [mes, setMes] = useState(hoy.getMonth() === 0 ? 12 : hoy.getMonth()); // por defecto, el mes anterior
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [archivo, setArchivo] = useState("");
  const [grupos, setGrupos] = useState<GrupoIps[]>([]);
  const [procesando, setProcesando] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [reemplazar, setReemplazar] = useState(false);
  const [resultados, setResultados] = useState<Estado[]>([]);
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const anios = Array.from({ length: hoy.getFullYear() - 2024 + 1 }, (_, i) => hoy.getFullYear() - i);
  const futuro = new Date(anio, mes - 1, 1) > hoy;
  const asignadas = useMemo(() => grupos.filter(g => g.ips), [grupos]);
  const sinAsignar = grupos.length - asignadas.length;
  const filasAsignadas = asignadas.reduce((t, g) => t + g.filas, 0);
  const ipsDestino = useMemo(() => [...new Set(asignadas.map(g => g.ips))].sort((a, b) => a.localeCompare(b, "es")), [asignadas]);

  async function alElegirArchivo(file: File | undefined) {
    setMensaje(null);
    setResultados([]);
    setRows(null);
    setGrupos([]);
    if (!file) return;
    if (!/\.xlsx?$/i.test(file.name)) return setMensaje({ tipo: "error", texto: "El archivo debe ser un Excel (.xlsx)." });
    setProcesando(true);
    await pausa();
    try {
      const { rawRows } = parseMatrizRawRowsOnly(await file.arrayBuffer());
      setRows(rawRows);
      setArchivo(file.name);
      setGrupos(agruparPorIps(rawRows, catalogo));
    } catch (e) {
      setMensaje({ tipo: "error", texto: `No se pudo leer el archivo: ${(e as Error).message}` });
    } finally {
      setProcesando(false);
    }
  }

  const asignar = (clave: string, ips: string) => setGrupos(gs => gs.map(g => (g.clave === clave ? { ...g, ips } : g)));

  async function cargar() {
    if (!rows) return;
    setCargando(true);
    setMensaje(null);
    setResultados([]);
    const corte = fechaCorteDePeriodo(anio, mes);
    const salida: Estado[] = [];
    const empujar = (e: Estado) => {
      salida.push(e);
      setResultados([...salida]);
    };
    let cargadas = 0;

    for (const ips of ipsDestino) {
      await pausa();
      try {
        const claves = new Set(grupos.filter(g => g.ips === ips).map(g => g.clave));
        const sub = filasDeIps(rows, claves);
        const snapshot = calcularSnapshot(sub, corte);
        if (snapshot.grupos.total < 1) {
          empujar({ ips, tipo: "error", texto: "Sin niños con fecha de nacimiento válida: no se cargó." });
          continue;
        }
        const calidad = evaluarCalidad(sub, { anio, mes, ips, snapshot });
        // Los números de fila de un subconjunto no corresponden al Excel original: se omiten los ejemplos
        calidad.hallazgos = calidad.hallazgos.map(h => ({ ...h, ejemplos: [] }));
        const r = await fetch("/api/reportes/masivo", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            anio,
            mes,
            ips,
            snapshot,
            calidad,
            archivo: { nombre: `${archivo} (cargue masivo)`.slice(0, 120), filas: snapshot.rowsCount },
            reemplazar,
          }),
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? "Error al cargar");
        const detalle = `${fmt(snapshot.grupos.total)} niños · calidad ${calidad.puntaje}/100`;
        if (d.resultado === "omitido") empujar({ ips, tipo: "aviso", texto: `Omitida: ese período ya estaba aprobado (marca "Reemplazar" para sobrescribirlo). ${detalle}` });
        else {
          cargadas++;
          empujar({ ips, tipo: "ok", texto: `${d.resultado === "reemplazado" ? "Reemplazada" : "Cargada"} y aprobada · ${detalle}` });
        }
      } catch (e) {
        empujar({ ips, tipo: "error", texto: (e as Error).message });
      }
    }

    // El consolidado del año se regenera una sola vez, al terminar el lote
    try {
      const r = await fetch("/api/reportes/masivo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reconstruir: anio }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "No se pudo reconstruir el consolidado");
      setMensaje({ tipo: "ok", texto: `Listo: ${cargadas} IPS de ${nombreMes(mes)} ${anio} en el consolidado. Ya se ve en el dashboard.` });
    } catch (e) {
      setMensaje({ tipo: "error", texto: `Los reportes se guardaron, pero el consolidado no se actualizó: ${(e as Error).message}. Vuelve a intentarlo.` });
    } finally {
      setCargando(false);
    }
  }

  const color = { ok: "text-emerald-700", aviso: "text-amber-700", error: "text-red-700" };

  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 sm:p-6 space-y-5">
      <div>
        <h2 className="text-lg font-bold text-slate-900">Cargue masivo de matriz</h2>
        <p className="text-sm text-slate-500 mt-1">
          Sube la matriz completa del mes. Se separa por IPS (columna X) y cada una queda como reporte <strong>aprobado</strong> en el consolidado. El archivo se lee en
          tu navegador y no se sube: solo se envían totales y calidad.
        </p>
      </div>

      <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
        <p className="text-sm font-semibold text-slate-700">1. Período</p>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-slate-600">
          <label>
            Año{" "}
            <select value={anio} onChange={e => setAnio(Number(e.target.value))} className="ml-1 rounded-lg border border-slate-300 px-2 py-1.5">
              {anios.map(a => <option key={a}>{a}</option>)}
            </select>
          </label>
          <label>
            Mes{" "}
            <select value={mes} onChange={e => setMes(Number(e.target.value))} className="ml-1 rounded-lg border border-slate-300 px-2 py-1.5">
              {MESES.map(m => <option key={m} value={m}>{nombreMes(m)}</option>)}
            </select>
          </label>
          <span className="rounded-full bg-violet-100 text-violet-800 px-3 py-1 font-semibold">{nombreMes(mes)} {anio}</span>
        </div>
        {futuro && <p className="text-sm text-red-700 mt-2">Ese mes aún no ha comenzado.</p>}
      </div>

      <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
        <p className="text-sm font-semibold text-slate-700">2. Matriz (Excel)</p>
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls"
          disabled={procesando || cargando}
          onChange={e => alElegirArchivo(e.target.files?.[0])}
          className="mt-2 block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-violet-600 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-white hover:file:bg-violet-700"
        />
        {procesando && <p className="text-sm text-violet-700 mt-2">Procesando el archivo… un archivo grande puede tardar hasta un minuto.</p>}
        {rows && (
          <p className="text-sm text-slate-600 mt-2">
            <strong>{archivo}</strong> · {fmt(grupos.reduce((t, g) => t + g.filas, 0))} niños en {grupos.length} escrituras distintas de IPS
          </p>
        )}
      </div>

      {rows && grupos.length > 0 && (
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
          <p className="text-sm font-semibold text-slate-700">3. Revisa a qué IPS corresponde cada grupo</p>
          <p className="text-xs text-slate-500">
            {asignadas.length} grupos asignados ({fmt(filasAsignadas)} niños) en {ipsDestino.length} IPS.
            {sinAsignar > 0 && ` ${sinAsignar} sin asignar: elige la IPS o déjalos en “No cargar”.`}
          </p>
          <div className="max-h-96 overflow-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white text-left text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="p-2">Como viene en la matriz</th><th className="text-right">Niños</th><th className="p-2">IPS destino</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {grupos.map(g => (
                  <tr key={g.clave} className={g.ips ? "" : "bg-amber-50"}>
                    <td className="p-2">{g.etiqueta}</td>
                    <td className="text-right pr-3">{fmt(g.filas)}</td>
                    <td className="p-2">
                      <select value={g.ips} onChange={e => asignar(g.clave, e.target.value)} disabled={cargando} className="w-full rounded-lg border border-slate-300 px-2 py-1 text-sm">
                        <option value="">No cargar</option>
                        {catalogo.map(c => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={reemplazar} onChange={e => setReemplazar(e.target.checked)} disabled={cargando} className="mt-0.5" />
            <span>Reemplazar reportes que ya estén aprobados para este período (si no, se omiten).</span>
          </label>

          <button
            onClick={cargar}
            disabled={cargando || futuro || ipsDestino.length === 0}
            className="rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {cargando ? "Cargando…" : `Cargar y aprobar ${ipsDestino.length} IPS de ${nombreMes(mes)} ${anio}`}
          </button>
        </div>
      )}

      {resultados.length > 0 && (
        <ul className="divide-y divide-slate-100 text-sm rounded-xl border border-slate-200 px-3">
          {resultados.map(r => (
            <li key={r.ips} className="py-2">
              <span className="font-medium text-slate-900">{r.ips}</span> <span className={color[r.tipo]}>· {r.texto}</span>
            </li>
          ))}
        </ul>
      )}

      {mensaje && (
        <div className={`text-sm rounded-xl border px-3 py-2 ${mensaje.tipo === "ok" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-800"}`}>{mensaje.texto}</div>
      )}
    </section>
  );
}
