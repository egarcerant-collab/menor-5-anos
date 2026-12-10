import Link from "next/link";
import { Aviso, Boton, Campo, Pantalla } from "@/components/auth/ui";
import { IPS_CATALOGO } from "@/lib/auth/prestadores";
import { solicitarRecuperacionAccion } from "../auth-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Recuperar contraseña · Primera Infancia" };

const ERRORES: Record<string, string> = {
  correo: "El envío de correo aún no está configurado en el sistema. Pide a un administrador de la EPSI que restablezca tu acceso.",
  envio: "No se pudo enviar el correo. Inténtalo de nuevo en unos minutos.",
};

export default async function RecuperarPage({ searchParams }: { searchParams: Promise<{ modo?: string; ok?: string; error?: string }> }) {
  const { modo: m, ok, error } = await searchParams;
  const modo = m === "prestador" ? "prestador" : "epsi";

  return (
    <Pantalla titulo="Recuperar contraseña" subtitulo="Te enviaremos un enlace de un solo uso para crear una contraseña nueva.">
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 text-sm font-semibold">
        <Link href="/recuperar?modo=epsi" className={`text-center rounded-lg py-2 ${modo === "epsi" ? "bg-white text-violet-700 shadow" : "text-slate-500"}`}>
          Funcionario EPSI
        </Link>
        <Link href="/recuperar?modo=prestador" className={`text-center rounded-lg py-2 ${modo === "prestador" ? "bg-white text-violet-700 shadow" : "text-slate-500"}`}>
          Prestador (IPS)
        </Link>
      </div>

      {ok && (
        <Aviso tipo="ok">
          Si los datos corresponden a una cuenta activa, te enviamos un enlace al correo. Revisa también la carpeta de spam. El enlace vence en 30 minutos.
        </Aviso>
      )}
      {error && <Aviso tipo="error">{ERRORES[error] ?? "No fue posible procesar la solicitud."}</Aviso>}

      <form action={solicitarRecuperacionAccion} className="space-y-4">
        <input type="hidden" name="modo" value={modo} />
        {modo === "prestador" && (
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Tu IPS / ESE</span>
            <select
              name="ips"
              required
              defaultValue=""
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            >
              <option value="" disabled>
                Selecciona tu institución…
              </option>
              {IPS_CATALOGO.map(ips => (
                <option key={ips} value={ips}>
                  {ips}
                </option>
              ))}
            </select>
          </label>
        )}
        <Campo
          etiqueta={modo === "epsi" ? "Correo institucional" : "Correo registrado de la IPS"}
          nombre="correo"
          tipo="email"
          autoComplete="email"
          placeholder={modo === "epsi" ? "nombre.apellido@dusakawiepsi.com" : "correo@tuips.com"}
          ayuda={modo === "prestador" ? "Debe ser uno de los correos que registraste en el pre-registro de la IPS." : undefined}
        />
        <Boton>Enviar enlace</Boton>
      </form>

      <p className="text-center text-sm text-slate-500">
        <Link href={`/ingreso?modo=${modo}`} className="font-semibold text-violet-700 hover:underline">
          Volver al ingreso
        </Link>
      </p>
    </Pantalla>
  );
}
