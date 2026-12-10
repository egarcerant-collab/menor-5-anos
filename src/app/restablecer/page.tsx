import Link from "next/link";
import { Aviso, Boton, Campo, Pantalla } from "@/components/auth/ui";
import { validarEnlace } from "@/lib/auth/recuperacion";
import { restablecerClaveAccion } from "../auth-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Nueva contraseña · Primera Infancia" };

export default async function RestablecerPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token = "", error } = await searchParams;
  const cuenta = token ? await validarEnlace(token) : null;

  if (!cuenta) {
    return (
      <Pantalla titulo="Enlace no válido">
        <Aviso tipo="error">Este enlace no es válido o ya venció. Cada enlace sirve una sola vez y dura 30 minutos.</Aviso>
        <Link href="/recuperar" className="block text-center rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-700">
          Solicitar un enlace nuevo
        </Link>
      </Pantalla>
    );
  }

  return (
    <Pantalla titulo="Crea tu contraseña nueva" subtitulo={cuenta.nombre}>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <form action={restablecerClaveAccion} className="space-y-4">
        <input type="hidden" name="token" value={token} />
        <Campo etiqueta="Nueva contraseña" nombre="nueva" tipo="password" autoComplete="new-password" ayuda="Mínimo 8 caracteres. No uses secuencias ni palabras comunes." />
        <Campo etiqueta="Confirmar contraseña" nombre="confirmar" tipo="password" autoComplete="new-password" />
        <Boton>Guardar contraseña</Boton>
      </form>
    </Pantalla>
  );
}
