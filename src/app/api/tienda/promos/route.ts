import { NextResponse } from 'next/server'
import { requireRolActivo } from '@/lib/tienda/auth'
import { aPromoStaff, leerProductos, leerPromos, validarPromo } from '@/lib/tienda/config'
import { tiendaAdmin } from '@/lib/tienda/db'
import { auditar, errorStaff, ROLES_GESTION } from '@/lib/tienda/staff'
import type { TiendaPromoRow } from '@/lib/tienda/tipos'

// ---------------------------------------------------------------------------
// GET  /api/tienda/promos — todas las promos (vigentes, pausadas y vencidas)
// POST /api/tienda/promos — promo nueva. Socio o encargado.
// Una promo sin código se aplica sola en la web; con código, solo si el
// cliente lo escribe. Por pedido se aplica una: la que más descuenta.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await requireRolActivo(ROLES_GESTION)
  if (auth.response) return auth.response
  try {
    const admin = tiendaAdmin()
    const [promos, productos] = await Promise.all([leerPromos(admin), leerProductos(admin)])
    const nombres = new Map(productos.map((p) => [p.id, p.nombre]))
    return NextResponse.json(
      {
        promos: promos.map((p) => aPromoStaff(p, nombres)),
        productos: productos.filter((p) => p.activo !== false).map((p) => ({ id: p.id, nombre: p.nombre })),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    return errorStaff(err, 'GET /api/tienda/promos', 'No se pudieron cargar las promos')
  }
}

export async function POST(request: Request) {
  const auth = await requireRolActivo(ROLES_GESTION)
  if (auth.response) return auth.response
  try {
    const admin = tiendaAdmin()
    const productos = await leerProductos(admin)
    const v = validarPromo(await request.json().catch(() => null), null, productos)
    if (!v.ok) return NextResponse.json({ error: v.error, campo: v.campo }, { status: 400 })

    const { data, error } = await admin
      .from('tienda_promos')
      .insert({ ...v.data, created_by: auth.user.id })
      .select('*')
      .single()
    if (error) {
      if ((error as { code?: string }).code === '23505') {
        return NextResponse.json({ error: 'Ya hay otra promo con ese código.', campo: 'codigo' }, { status: 409 })
      }
      throw error
    }
    const promo = data as unknown as TiendaPromoRow
    await auditar(admin, auth.user.id, 'tienda_promo_nueva', 'tienda_promo', promo.id,
      `Creó la promo "${promo.nombre}"${promo.codigo ? ` (código ${promo.codigo})` : ''} en la tienda web`,
      { promo: v.data })
    const nombres = new Map(productos.map((p) => [p.id, p.nombre]))
    return NextResponse.json({ promo: aPromoStaff(promo, nombres) }, { status: 201 })
  } catch (err) {
    return errorStaff(err, 'POST /api/tienda/promos', 'No se pudo crear la promo')
  }
}
