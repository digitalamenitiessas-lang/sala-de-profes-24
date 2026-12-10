import { NextResponse } from 'next/server'
import { protegerRutaPublica } from '@/lib/tienda/auth'
import { modoEgresados, respuestaError } from '@/lib/egresados/central'
import {
  aceptarReglamento,
  cargarLinkContenido,
  egresadoDeSesion,
  entrar,
  ErrorEgresados,
  libretaDe,
  pedirCodigo,
  qrDeSesion,
  salir,
} from '@/lib/egresados/nucleo'
import { mandarCodigo, mandarCopiaReglamento } from '@/lib/egresados/emails'

// ---------------------------------------------------------------------------
// /api/egresados/publico — "Mi libreta" desde la landing (solo Santa Fe).
// Mismo secreto que la tienda (TIENDA_API_SECRET). La sesión del abanderado
// viaja en X-Libreta-Token; la IP y el navegador reales, en X-Cliente-IP y
// X-Cliente-UA (los pone el servidor de la landing).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const SIN_CACHE = { 'Cache-Control': 'no-store' } as const

function ok(body: unknown) {
  return NextResponse.json(body, { headers: SIN_CACHE })
}

export async function POST(request: Request) {
  const bloqueo = protegerRutaPublica(request)
  if (bloqueo) return bloqueo
  if (modoEgresados() !== 'central') {
    return NextResponse.json({ error: 'El padrón está en Santa Fe.', codigo: 'no_disponible' }, { status: 404 })
  }
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const token = request.headers.get('x-libreta-token')
  try {
    switch (b.accion) {
      case 'pedir_codigo': {
        const r = await pedirCodigo(String(b.email ?? ''))
        if (r) await mandarCodigo({ email: r.egresado.email, nombre: r.egresado.nombre, codigo: r.codigo })
        // Misma respuesta exista o no el email: no se puede averiguar quién está en el padrón.
        return ok({ ok: true })
      }
      case 'entrar':
        return ok(await entrar(String(b.email ?? ''), String(b.codigo ?? '')))
      case 'libreta':
        return ok({ libreta: await libretaDe(await egresadoDeSesion(token)) })
      case 'qr':
        return ok({ qr: await qrDeSesion(await egresadoDeSesion(token)) })
      case 'aceptar': {
        const e = await egresadoDeSesion(token)
        const ip = request.headers.get('x-cliente-ip')
        const r = await aceptarReglamento(e, {
          version: Number(b.version),
          nombre_firmado: String(b.nombre_firmado ?? ''),
          ip,
          user_agent: request.headers.get('x-cliente-ua'),
        })
        await mandarCopiaReglamento({
          email: e.email,
          nombre_firmado: r.nombre_firmado,
          titulo: r.vigente.titulo,
          texto: r.vigente.texto,
          version: r.vigente.version,
          hash: r.vigente.hash,
          aceptado_at: r.aceptado_at,
          ip,
        })
        return ok({ ok: true })
      }
      case 'contenido': {
        await cargarLinkContenido(await egresadoDeSesion(token), String(b.id ?? ''), String(b.link ?? ''))
        return ok({ ok: true })
      }
      case 'salir':
        await salir(token)
        return ok({ ok: true })
      default:
        throw new ErrorEgresados('Acción desconocida.')
    }
  } catch (e) {
    return respuestaError(e)
  }
}
