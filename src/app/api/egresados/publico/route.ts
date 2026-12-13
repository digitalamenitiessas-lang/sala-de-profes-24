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
import { extrasLibreta, guardarRedes, verificarContenido } from '@/lib/egresados/redes'
import { avisar, clavePublicaPush, desuscribir, suscribir } from '@/lib/egresados/push'
import * as club from '@/lib/egresados/club'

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
      // --- Club LVE ---
      case 'planes':
        return ok({ planes: (await club.leerPlanes(undefined, true)).map(({ activo: _a, orden: _o, cupo: _c, ...p }) => p), cobro: club.cobroDisponible() })
      case 'alta_club': {
        // Si el email ya existe, no se avisa: se manda el código igual y entra a su libreta.
        await club.altaClub({ nombre: b.nombre, email: b.email, telefono: b.telefono, acepta: b.acepta, cumple: b.cumple, dni: b.dni })
        const r = await pedirCodigo(String(b.email ?? ''))
        if (r) await mandarCodigo({ email: r.egresado.email, nombre: r.egresado.nombre, codigo: r.codigo })
        return ok({ ok: true })
      }
      case 'club_suscribir': {
        const e = await egresadoDeSesion(token)
        return ok(await club.suscribir(e, b.plan, b.email_mp))
      }
      case 'club_cancelar': {
        const e = await egresadoDeSesion(token)
        return ok({ ok: true, ...(await club.cancelar(e, b.motivo)) })
      }
      case 'club_dni': {
        const e = await egresadoDeSesion(token)
        await club.guardarDni(e, b.dni)
        return ok({ ok: true })
      }
      case 'club_cumple': {
        const e = await egresadoDeSesion(token)
        await club.guardarCumple(e, b.cumple)
        return ok({ ok: true })
      }
      case 'eventos': {
        // Con o sin sesión: sin sesión, precios del plan Gratis (página pública del Club).
        const e = token ? await egresadoDeSesion(token).catch(() => null) : null
        return ok({ eventos: await club.eventosPara(e) })
      }
      case 'inscribir': {
        const e = await egresadoDeSesion(token)
        await club.inscribir(e, b.id, b.quiere !== false)
        return ok({ ok: true })
      }
      case 'club_sincronizar': {
        const e = await egresadoDeSesion(token)
        await club.sincronizarDe(e.id)
        return ok({ ok: true })
      }
      case 'libreta': {
        const e = await egresadoDeSesion(token)
        const [libreta, extras] = await Promise.all([libretaDe(e), extrasLibreta(e.id)])
        return ok({ libreta: extras ? { ...libreta, ...extras } : libreta })
      }
      case 'redes': {
        const e = await egresadoDeSesion(token)
        await guardarRedes(e.id, { instagram: b.instagram, tiktok: b.tiktok })
        return ok({ ok: true })
      }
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
        // Revisión automática: si el link es suyo y menciona a LVE, el equipo lo aprueba con un toque.
        const v = await verificarContenido(String(b.id ?? ''))
        return ok({ ok: true, verificacion: v ? { estado: v.estado, motivo: v.motivo } : null })
      }
      case 'push_clave':
        return ok({ clave: clavePublicaPush() })
      case 'push_alta': {
        const e = await egresadoDeSesion(token)
        await suscribir(e.id, b.suscripcion, request.headers.get('x-cliente-ua'))
        return ok({ ok: true })
      }
      case 'push_baja': {
        const e = await egresadoDeSesion(token)
        await desuscribir(e.id, b.endpoint)
        return ok({ ok: true })
      }
      case 'push_prueba': {
        const e = await egresadoDeSesion(token)
        const n = await avisar(e.id, { titulo: '¡Avisos activados! 🔔', cuerpo: `Hola ${e.nombre.split(' ')[0]}, así te vamos a avisar las novedades de tu libreta.` })
        return ok({ ok: true, enviados: n })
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
