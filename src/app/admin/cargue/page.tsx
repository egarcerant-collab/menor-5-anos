import Link from "next/link";
import { BarraSesion } from "@/components/auth/barra";
import CargueMasivo from "@/components/pi/CargueMasivo";
import { requerirSesion } from "@/lib/auth/sesion";
import { puedeCargueMasivo } from "@/lib/auth/usuarios";
import { IPS_CATALOGO } from "@/lib/auth/prestadores";

export const dynamic = "force-dynamic";
export const metadata = { title: "Cargue masivo · Primera Infancia" };

export default async function CarguePage() {
  const sesion = await requerirSesion(["admin"]);
  const autorizado = puedeCargueMasivo(sesion.usuario);

  return (
    <main className="min-h-screen bg-slate-50">
      <BarraSesion sesion={sesion} actual="admin" />
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-slate-900">Cargue masivo</h1>
          <Link href="/admin" className="text-sm font-semibold text-violet-700 hover:underline">← Administración</Link>
        </div>
        {autorizado ? (
          <CargueMasivo catalogo={IPS_CATALOGO} />
        ) : (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
            Tu cuenta no tiene permiso para cargues masivos. Un responsable del servidor debe agregarla en la variable <code>CARGUE_MASIVO_USUARIOS</code> de Vercel.
          </div>
        )}
      </div>
    </main>
  );
}
