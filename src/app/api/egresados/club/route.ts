import { NextResponse } from 'next/server'
import { requireRolActivo } from '@/lib/tienda/auth'
import { auditar } from '@/lib/tienda/staff'
import { faltaMigracion } from '@/lib/tienda/db'
import { modoEgresados, respuestaError } from '@/lib/egresados/central'
import { db, ErrorEgresados, hoyAr } from '@/lib/egresados/nucleo'
import { avisarEventoNuevo, guardarEvento, guardarPlan, mantenimientoClub, movimientosClub, panelClub } from '@/lib/egresados/club'

// ---------------------------------------------------------------------------
// /api/egresados/club — Club LVE (planes de egresados), solo Santa Fe.
// GET: planes, socios por plan, suscripciones e ingresos del mes.
// POST { accion }: plan (socio edita un plan), regalar (plan de cortesía), repasar.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const ROLES_VER = ['socio', 'encargado'] as const

export async function GET() {
  const auth = await requireRolActivo(ROLES_VER)
  if (auth.response) return auth.response
  if (modoEgresados() !== 'central') return NextResponse.json({ error: 'Solo en Santa Fe.' }, { status: 404 })
  try {
    return NextResponse.json(await panelClub())
  } catch (e) {
    if (faltaMigracion(e)) return NextResponse.json({ error: 'Falta la migración del Club.', codigo: 'sin_migracion' }, { status: 503 })
    return respuestaError(e)
  }
}

export async function POST(request: Request) {
  const auth = await requireRolActivo(ROLES_VER)
  if (auth.response) return auth.response
  if (modoEgresados() !== 'central') return NextResponse.json({ error: 'Solo en Santa Fe.' }, { status: 404 })
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const admin = db()
  const esSocio = auth.user.role === 'socio'
  try {
    switch (b.accion) {
      case 'plan': {
        if (!esSocio) throw new ErrorEgresados('Los planes los cambia un socio.', 403)
        await guardarPlan(b, admin)
        await auditar(admin, auth.user.id, 'club_plan', 'club_plan', String(b.id), `Cambió el plan ${String(b.nombre ?? b.id)} del Club`)
        return NextResponse.json({ ok: true })
      }
      case 'regalar': {
        // Plan de cortesía (sin cobro) hasta una fecha: para canjes, premios o el equipo.
        if (!esSocio) throw new ErrorEgresados('Los planes de cortesía los da un socio.', 403)
        const id = typeof b.id === 'string' ? b.id : ''
        const plan = String(b.plan)
        const hasta = typeof b.hasta === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.hasta) ? b.hasta : null
        if (!id || !['gratis', 'premium', 'gold'].includes(plan)) throw new ErrorEgresados('Elegí la persona y el plan.')
        if (plan !== 'gratis' && (!hasta || hasta < hoyAr())) throw new ErrorEgresados('Elegí hasta qué día dura el plan.')
        const { error } = await admin
          .from('egresados')
          .update({ plan, plan_hasta: plan === 'gratis' ? null : hasta, updated_at: new Date().toISOString() })
          .eq('id', id)
          .eq('tipo', 'egresado')
        if (error) throw error
        await auditar(admin, auth.user.id, 'club_regalo', 'egresado', id, plan === 'gratis' ? 'Pasó a Gratis' : `Plan ${plan} de cortesía hasta ${hasta}`)
        return NextResponse.json({ ok: true })
      }
      case 'evento': {
        const id = await guardarEvento(b, admin)
        await auditar(admin, auth.user.id, 'club_evento', 'club_evento', id, `Guardó ${String(b.titulo ?? '')}`)
        const avisados = b.avisar === true ? await avisarEventoNuevo(id, admin) : 0
        return NextResponse.json({ ok: true, id, avisados })
      }
      case 'borrar_evento': {
        const { error } = await admin.from('club_eventos').delete().eq('id', String(b.id ?? ''))
        if (error) throw error
        return NextResponse.json({ ok: true })
      }
      case 'reintegrado': {
        if (!esSocio) throw new ErrorEgresados('Lo marca un socio.', 403)
        const { error } = await admin.from('club_bajas').update({ reintegrado_at: new Date().toISOString() }).eq('numero', String(b.numero ?? ''))
        if (error) throw error
        return NextResponse.json({ ok: true })
      }
      case 'movimientos':
        return NextResponse.json(await movimientosClub(b, admin), { headers: { 'Cache-Control': 'no-store' } })
      case 'repasar':
        return NextResponse.json({ ok: true, ...(await mantenimientoClub(admin)) })
      default:
        throw new ErrorEgresados('Acción desconocida.')
    }
  } catch (e) {
    if (faltaMigracion(e)) return NextResponse.json({ error: 'Falta la migración del Club.', codigo: 'sin_migracion' }, { status: 503 })
    return respuestaError(e)
  }
}
