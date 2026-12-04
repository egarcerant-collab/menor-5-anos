"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ResumenReporte } from "@/lib/auth/reportes";
import { nombreMes } from "@/lib/snapshotMatriz";

const ESTADO: Record<string, { texto: string; clase: string }> = {
  enviado: { texto: "Por revisar", clase: "bg-sky-100 text-sky-800" },
  devuelto: { texto: "Devuelto", clase: "bg-amber-100 text-amber-800" },
  aprobado: { texto: "Aprobado", clase: "bg-emerald-100 text-emerald-800" },
};
const SEMAFORO = { verde: "bg-emerald-100 text-emerald-800", amarillo: "bg-amber-100 text-amber-800", rojo: "bg-red-100 text-red-800" } as const;
const SEVERIDAD: Record<string, string> = { critico: "text-red-700", alto: "text-orange-700", medio: "text-amber-700", bajo: "text-slate-500" };
const btn = "rounded-lg px-2.5 py-1 text-xs font-semibold";
const fmt = (n: number) => n.toLocaleString("es-CO");

export default function RevisionReportes({ habilitadas, esAdmin }: { habilitadas: string[]; esAdmin: boolean }) {
  const hoy = new Date();
  const [anio, setAnio] = useState(hoy.getFullYear());
  const [mes, setMes] = useState(hoy.getMonth() === 0 ? 12 : hoy.getMonth()); // mes anterior
  const [reportes, setReportes] = useState<ResumenReporte[] | null>(null);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [motivo, setMotivo] = useState<Record<string, string>>({});
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);

  const anios = Array.from({ length: hoy.getFullYear() - 2024 + 1 }, (_, i) => hoy.getFullYear() - i);

  const cargar = useCallback(async () => {
    setReportes(null);
    try {
      const r = await fetch(`/api/reportes?anio=${anio}&mes=${mes}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "No se pudo cargar");
      setReportes(d.reportes ?? []);
    } catch (e) {
      setReportes([]);
      setMensaje({ tipo: "error", texto: (e as Error).message });
    }
  }, [anio, mes]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const sinEnviar = useMemo(() => {
    const enviaron = new Set((reportes ?? []).map(r => r.ips));
    return habilitadas.filter(i => !enviaron.has(i));
  }, [reportes, habilitadas]);

  async function revisar(ips: string, decision: "aprobado" | "devuelto") {
    setOcupado(ips);
    setMensaje(null);
    try {
      const r = await fetch("/api/reportes/revision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ips, anio, mes, decision, comentario: motivo[ips] ?? "" }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "No se pudo guardar la decisión");
      setMensaje({ tipo: "ok", texto: decision === "aprobado" ? `${ips}: aprobado y consolidado en el dashboard.` : `${ips}: devuelto a la IPS.` });
      await cargar();
    } catch (e) {
      setMensaje({ tipo: "error", texto: (e as Error).message });
    } finally {
      setOcupado(null);
    }
  }

  async function reconstruir() {
    setOcupado("consolidado");
    setMensaje(null);
    try {
      const r = await fetch("/api/reportes/reconstruir", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ anio }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "No se pudo reconstruir");
      setMensaje({ tipo: "ok", texto: `Consolidado ${anio} reconstruido. Meses con datos de prestadores: ${d.meses.join(", ") || "ninguno"}.` });
    } catch (e) {
      setMensaje({ tipo: "error", texto: (e as Error).message });
    } finally {
      setOcupado(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 flex flex-wrap items-center gap-3">
        <label className="text-sm text-slate-600">
          Año{" "}
          <select value={anio} onChange={e => setAnio(Number(e.target.value))} className="ml-1 rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
            {anios.map(a => <option key={a}>{a}</option>)}
          </select>
        </label>
        <label className="text-sm text-slate-600">
          Mes{" "}
          <select value={mes} onChange={e => setMes(Number(e.target.value))} className="ml-1 rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
            {Array.from({ length: 12 }, (_, i) => i + 1).map(m => <option key={m} value={m}>{nombreMes(m)}</option>)}
          </select>
        </label>
        <span className="rounded-full bg-violet-100 text-violet-800 px-3 py-1 text-sm font-semibold">{nombreMes(mes)} {anio}</span>
        {esAdmin && (
          <button onClick={reconstruir} disabled={ocupado === "consolidado"} className={`${btn} ml-auto bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-50`}>
            {ocupado === "consolidado" ? "Reconstruyendo…" : `Reconstruir consolidado ${anio}`}
          </button>
        )}
      </div>

      {mensaje && (
        <div className={`text-sm rounded-xl border px-3 py-2 ${mensaje.tipo === "ok" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-800"}`}>{mensaje.texto}</div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
        <h2 className="font-bold text-slate-900">
          Reportes recibidos {reportes && <span className="text-slate-400 font-normal">({reportes.length} de {habilitadas.length} IPS habilitadas)</span>}
        </h2>
        {reportes === null ? (
          <p className="text-sm text-slate-500 mt-2">Cargando…</p>
        ) : reportes.length === 0 ? (
          <p className="text-sm text-slate-500 mt-2">Ninguna IPS ha enviado el reporte de este período.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {reportes.map(r => (
              <li key={r.ips} className="py-3 space-y-2">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-[14rem] flex-1">
                    <p className="font-semibold text-slate-900">{r.ips}</p>
                    <p className="text-xs text-slate-500">
                      v{r.version} · enviado por {r.enviadoPor} · {new Date(r.enviadoEn).toLocaleString("es-CO")} · {fmt(r.archivo.filas)} filas
                    </p>
                  </div>
                  <span className={`rounded-lg px-2.5 py-1 text-sm font-bold ${SEMAFORO[r.calidad.semaforo]}`}>{r.calidad.puntaje}/100</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${ESTADO[r.estado].clase}`}>{ESTADO[r.estado].texto}</span>
                  <button onClick={() => setAbierto(abierto === r.ips ? null : r.ips)} className={`${btn} bg-slate-100 text-slate-700 hover:bg-slate-200`}>
                    {abierto === r.ips ? "Ocultar calidad" : `Ver calidad (${r.calidad.hallazgos.length})`}
                  </button>
                </div>

                {abierto === r.ips && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 overflow-x-auto">
                    {r.calidad.hallazgos.length === 0 ? (
                      <p className="text-sm text-emerald-700">Sin hallazgos.</p>
                    ) : (
                      <table className="w-full text-sm">
                        <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
                          <tr><th className="py-1">Hallazgo</th><th>Col.</th><th className="text-right">Filas</th><th className="text-right">%</th><th>Ejemplos</th></tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {r.calidad.hallazgos.map(h => (
                            <tr key={h.id} className="align-top">
                              <td className="py-1.5 pr-3"><span className={`font-semibold ${SEVERIDAD[h.severidad]}`}>{h.severidad.toUpperCase()}</span> · {h.descripcion}</td>
                              <td className="pr-3 font-mono text-xs">{h.columna ?? "—"}</td>
                              <td className="text-right pr-3">{h.filas ? fmt(h.filas) : "—"}</td>
                              <td className="text-right pr-3">{h.filas ? `${(h.tasa * 100).toFixed(1)}%` : "—"}</td>
                              <td className="text-xs text-slate-500">{h.ejemplos.join(", ")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    {r.historial.length > 0 && (
                      <ul className="mt-3 text-xs text-slate-500 space-y-0.5">
                        {r.historial.map((e, i) => (
                          <li key={i}>{new Date(e.en).toLocaleString("es-CO")} · {e.evento} · {e.por}{e.detalle ? ` · ${e.detalle}` : ""}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {r.estado !== "devuelto" && (
                  <div className="flex flex-wrap items-center gap-2">
                    {r.estado === "enviado" && (
                      <button onClick={() => revisar(r.ips, "aprobado")} disabled={ocupado === r.ips} className={`${btn} bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50`}>
                        Aprobar y consolidar
                      </button>
                    )}
                    <input
                      value={motivo[r.ips] ?? ""}
                      onChange={e => setMotivo(m => ({ ...m, [r.ips]: e.target.value }))}
                      placeholder="Motivo de la devolución"
                      className="flex-1 min-w-[12rem] rounded-lg border border-slate-300 px-2 py-1 text-xs"
                    />
                    <button onClick={() => revisar(r.ips, "devuelto")} disabled={ocupado === r.ips} className={`${btn} bg-red-50 text-red-700 hover:bg-red-100 disabled:opacity-50`}>
                      Devolver a la IPS
                    </button>
                  </div>
                )}
                {r.estado === "devuelto" && r.revision && <p className="text-xs text-amber-800">Devuelto por {r.revision.por}: {r.revision.comentario}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>

      {reportes && sinEnviar.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
          <h2 className="font-bold text-slate-900">IPS habilitadas que aún no reportan ({sinEnviar.length})</h2>
          <p className="text-sm text-slate-600 mt-2">{sinEnviar.join(" · ")}</p>
        </div>
      )}
    </div>
  );
}
