import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { errorPublico } from './respuestas'
import { CONTRATO_VERSION, type ErrorRespuesta } from './tipos'

// ---------------------------------------------------------------------------
// Autenticación de las rutas públicas de la tienda (/api/tienda/publico/*)
// ---------------------------------------------------------------------------
// La landing manda en cada llamada:
//   Authorization: Bearer <TIENDA_API_SECRET>
//   X-Contrato-Version: 1
// Sin TIENDA_API_SECRET (o con uno de menos de 32 caracteres) las rutas
// responden 503 SIEMPRE: nunca quedan abiertas por un olvido de configuración.
// ---------------------------------------------------------------------------

/** Largo mínimo del secreto. Generarlo con: openssl rand -hex 32 (64 caracteres). */
export const LARGO_MINIMO_SECRETO = 32

/** El secreto configurado, o null si falta o es demasiado corto. */
function secretoConfigurado(): string | null {
  const s = process.env.TIENDA_API_SECRET?.trim()
  return s && s.length >= LARGO_MINIMO_SECRETO ? s : null
}

export function tiendaSecretoConfigurado(): boolean {
  return secretoConfigurado() !== null
}

/**
 * Compara dos textos en tiempo constante. Se comparan sus sha-256 para que
 * los buffers tengan siempre el mismo largo y no se filtre el largo del secreto.
 */
export function igualesEnTiempoConstante(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a, 'utf8').digest()
  const hb = createHash('sha256').update(b, 'utf8').digest()
  return timingSafeEqual(ha, hb)
}

/**
 * Verifica `Authorization: Bearer <TIENDA_API_SECRET>`.
 * Devuelve null si está bien, o la respuesta de error lista para retornar.
 */
export function verificarSecreto(request: Request): NextResponse<ErrorRespuesta> | null {
  const esperado = secretoConfigurado()
  if (!esperado) {
    console.error('[tienda] TIENDA_API_SECRET no está configurado (o tiene menos de 32 caracteres): la tienda web está cerrada')
    return errorPublico('error_interno', 'La tienda web de esta sucursal no está configurada.', { status: 503 })
  }

  const header = request.headers.get('authorization') ?? ''
  const match = /^Bearer[ ]+(.+)$/i.exec(header.trim())
  const recibido = match?.[1]?.trim() ?? ''
  // Se compara igual aunque venga vacío, para no responder más rápido en ese caso.
  const ok = igualesEnTiempoConstante(recibido, esperado)
  if (!ok || !recibido) {
    return errorPublico('no_autorizado', 'Secreto inválido.')
  }
  return null
}

/** Si viene X-Contrato-Version, tiene que ser la nuestra. */
export function verificarVersion(request: Request): NextResponse<ErrorRespuesta> | null {
  const version = request.headers.get('x-contrato-version')
  if (version !== null && version.trim() !== String(CONTRATO_VERSION)) {
    return errorPublico('datos_invalidos', `Versión de contrato no soportada (esperada ${CONTRATO_VERSION}).`, {
      campo: 'X-Contrato-Version',
    })
  }
  return null
}

/** Secreto + versión: lo primero que hace cada ruta pública. */
export function protegerRutaPublica(request: Request): NextResponse<ErrorRespuesta> | null {
  return verificarSecreto(request) ?? verificarVersion(request)
}

// ---------------------------------------------------------------------------
// Autenticación de las rutas del equipo (/api/tienda/config, /api/tienda/ventas*)
// ---------------------------------------------------------------------------
// Igual que requireRole (@/lib/supabase/require-role), pero además exige
// profiles.is_active. requireRole no lo mira y el middleware deja pasar /api/*
// sin el chequeo de inactivos; como estas rutas usan service_role (se saltean
// la RLS, que sí exige is_active), sin esto alguien dado de baja en /equipo
// que vuelva a iniciar sesión podría cambiar el alias/CBU, marcar ventas o leer
// los datos de los clientes.
// ---------------------------------------------------------------------------

export async function requireRolActivo(allowedRoles: readonly string[]): Promise<
  | { user: { id: string; role: string }; response?: undefined }
  | { user?: undefined; response: NextResponse }
> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { response: NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 }) }
  }

  const { data: profile } = await supabase.from('profiles').select('role, is_active').eq('id', user.id).single()
  if (!profile || profile.is_active !== true) {
    return { response: NextResponse.json({ success: false, error: 'Cuenta desactivada' }, { status: 403 }) }
  }
  if (!allowedRoles.includes(profile.role)) {
    return { response: NextResponse.json({ success: false, error: 'Sin permisos' }, { status: 403 }) }
  }

  return { user: { id: user.id, role: profile.role } }
}
