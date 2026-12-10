import { NextResponse } from 'next/server'
import { requireRolActivo } from '@/lib/tienda/auth'
import { auditar, nombreDe } from '@/lib/tienda/staff'
import { faltaMigracion } from '@/lib/tienda/db'
import { modoEgresados, respuestaError } from '@/lib/egresados/central'
import { db, ErrorEgresados, mantenimiento } from '@/lib/egresados/nucleo'
import { guardarRedes, panelRedes, refrescarRedes, verificarContenido } from '@/lib/egresados/redes'

// ---------------------------------------------------------------------------
// /api/egresados/redes — redes de los abanderados y menciones (solo Santa Fe).
// GET: tarjetas, publicación del mes, revisión automática de links, menciones.
// POST { accion }: actualizar, verificar, aprobar_verificadas, redes, desconectar.
// Va aparte del panel para que, si falta la migración, el padrón siga andando.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const ROLES_VER = ['socio', 'encargado', 'barista', 'runner'] as const
const ROLES_GESTION = ['socio', 'encargado'] as const

export async function GET() {
  const auth = await requireRolActivo(ROLES_VER)
  if (auth.response) return auth.response
  if (modoEgresados() !== 'central') return NextResponse.json({ error: 'Solo en Santa Fe.' }, { status: 404 })
  try {
    return NextResponse.json(await panelRedes())
  } catch (e) {
    if (faltaMigracion(e)) return NextResponse.json({ error: 'Falta la migración de redes.', codigo: 'sin_migracion' }, { status: 503 })
    return respuestaError(e)
  }
}

export async function POST(request: Request) {
  const auth = await requireRolActivo(ROLES_GESTION)
  if (auth.response) return auth.response
  if (modoEgresados() !== 'central') return NextResponse.json({ error: 'Solo en Santa Fe.' }, { status: 404 })
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const admin = db()
  try {
    switch (b.accion) {
      case 'actualizar': {
        const r = await refrescarRedes({ forzar: true, soloId: typeof b.id === 'string' ? b.id : undefined })
        if (r.error) throw new ErrorEgresados(r.error, 502)
        return NextResponse.json({ ok: true, ...r })
      }
      case 'verificar': {
        const v = await verificarContenido(String(b.id ?? ''))
        if (!v) throw new ErrorEgresados('Esa publicación no tiene link para revisar.')
        return NextResponse.json({ ok: true, verificacion: v })
      }
      case 'aprobar_verificadas': {
        const quien = (await nombreDe(admin, auth.user.id)) ?? 'Equipo'
        const { data, error } = await admin
          .from('egresados_contenidos')
          .update({ estado: 'aprobado', revisado_por: quien, revisado_at: new Date().toISOString() })
          .eq('estado', 'enviado')
          .eq('verificacion->>estado', 'ok')
          .select('id')
        if (error) throw error
        await mantenimiento(admin)
        const n = (data ?? []).length
        if (n) await auditar(admin, auth.user.id, 'egresados_aprobar_verificadas', 'egresado', '-', `${n} publicaciones verificadas aprobadas`)
        return NextResponse.json({ ok: true, aprobadas: n })
      }
      case 'redes': {
        const id = String(b.id ?? '')
        if (!id) throw new ErrorEgresados('Falta la persona.')
        await guardarRedes(id, { ...('instagram' in b ? { instagram: b.instagram } : {}), ...('tiktok' in b ? { tiktok: b.tiktok } : {}) })
        return NextResponse.json({ ok: true })
      }
      case 'desconectar': {
        if (auth.user.role !== 'socio') throw new ErrorEgresados('Solo un socio puede desconectar el Instagram de LVE.', 403)
        await admin.from('instagram_conexion').delete().eq('id', 1)
        await auditar(admin, auth.user.id, 'instagram_desconectado', 'instagram', '-', 'Instagram de LVE desconectado')
        return NextResponse.json({ ok: true })
      }
      default:
        throw new ErrorEgresados('Acción desconocida.')
    }
  } catch (e) {
    if (faltaMigracion(e)) return NextResponse.json({ error: 'Falta la migración de redes.', codigo: 'sin_migracion' }, { status: 503 })
    return respuestaError(e)
  }
}
