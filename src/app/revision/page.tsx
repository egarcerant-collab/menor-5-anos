import { BarraSesion } from "@/components/auth/barra";
import RevisionReportes from "@/components/pi/RevisionReportes";
import { listarPrestadores } from "@/lib/auth/prestadores";
import { requerirSesion } from "@/lib/auth/sesion";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reportes de IPS · Primera Infancia" };

export default async function RevisionPage() {
  const sesion = await requerirSesion(["admin", "epsi"]);
  const habilitadas = (await listarPrestadores()).filter(p => p.activo).map(p => p.ips);
  return (
    <main className="min-h-screen bg-slate-50">
      <BarraSesion sesion={sesion} actual="revision" />
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Reportes mensuales de las IPS</h1>
          <p className="text-sm text-slate-500 mt-1">
            Revisa la calidad del dato de cada IPS y apruébalo. Solo los reportes aprobados se consolidan en el dashboard.
          </p>
        </div>
        <RevisionReportes habilitadas={habilitadas} esAdmin={sesion.rol === "admin"} />
      </div>
    </main>
  );
}
