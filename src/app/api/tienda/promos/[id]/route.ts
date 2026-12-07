import { NextResponse } from 'next/server'
import { requireRolActivo } from '@/lib/tienda/auth'
import { aPromoStaff, leerProductos, validarPromo } from '@/lib/tienda/config'
import { tiendaAdmin } from '@/lib/tienda/db'
import { auditar, errorStaff, ROLES_GESTION } from '@/lib/tienda/staff'
import type { TiendaPromoRow } from '@/lib/tienda/tipos'
import { esUuid } from '@/lib/tienda/validar'

// ---------------------------------------------------------------------------
// PATCH  /api/tienda/promos/[id] — editar, pausar o reactivar
// DELETE /api/tienda/promos/[id] — borrar (las ventas guardan el nombre de la promo)
// Socio o encargado.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

async function cargar(admin: ReturnType<typeof tiendaAdmin>, id: string): Promise<TiendaPromoRow | null> {
  const { data, error } = await admin.from('tienda_promos').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return data as unknown as TiendaPromoRow | null
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireRolActivo(ROLES_GESTION)
  if (auth.response) return auth.response
  const { id } = await context.params
  if (!esUuid(id)) return NextResponse.json({ error: 'Promo inválida' }, { status: 400 })
  try {
    const admin = tiendaAdmin()
    const [actual, productos] = await Promise.all([cargar(admin, id), leerProductos(admin)])
    if (!actual) return NextResponse.json({ error: 'Promo no encontrada' }, { status: 404 })
    const v = validarPromo(await request.json().catch(() => null), actual, productos)
    if (!v.ok) return NextResponse.json({ error: v.error, campo: v.campo }, { status: 400 })

    const { data, error } = await admin.from('tienda_promos').update(v.data).eq('id', id).select('*').single()
    if (error) {
      if ((error as { code?: string }).code === '23505') {
        return NextResponse.json({ error: 'Ya hay otra promo con ese código.', campo: 'codigo' }, { status: 409 })
      }
      throw error
    }
    const promo = data as unknown as TiendaPromoRow
    const soloEstado = Object.keys(v.data).length === 1 && 'activa' in v.data
    await auditar(admin, auth.user.id, 'tienda_promo_cambio', 'tienda_promo', id,
      soloEstado
        ? `${promo.activa ? 'Reactivó' : 'Pausó'} la promo "${promo.nombre}" de la tienda web`
        : `Editó la promo "${promo.nombre}" de la tienda web`,
      { cambios: v.data })
    return NextResponse.json({ promo: aPromoStaff(promo, new Map(productos.map((p) => [p.id, p.nombre]))) })
  } catch (err) {
    return errorStaff(err, 'PATCH /api/tienda/promos/[id]', 'No se pudo guardar la promo')
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireRolActivo(ROLES_GESTION)
  if (auth.response) return auth.response
  const { id } = await context.params
  if (!esUuid(id)) return NextResponse.json({ error: 'Promo inválida' }, { status: 400 })
  try {
    const admin = tiendaAdmin()
    const actual = await cargar(admin, id)
    if (!actual) return NextResponse.json({ error: 'Promo no encontrada' }, { status: 404 })
    const { error } = await admin.from('tienda_promos').delete().eq('id', id)
    if (error) throw error
    await auditar(admin, auth.user.id, 'tienda_promo_borrada', 'tienda_promo', id,
      `Borró la promo "${actual.nombre}" de la tienda web (se usó ${actual.usos} ${actual.usos === 1 ? 'vez' : 'veces'})`)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorStaff(err, 'DELETE /api/tienda/promos/[id]', 'No se pudo borrar la promo')
  }
}
