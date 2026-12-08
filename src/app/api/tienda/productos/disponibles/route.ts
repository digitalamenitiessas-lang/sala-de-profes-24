import { NextResponse } from 'next/server'
import { requireRolActivo } from '@/lib/tienda/auth'
import { tiendaAdmin } from '@/lib/tienda/db'
import { auditar, errorStaff } from '@/lib/tienda/staff'
import { esUuid } from '@/lib/tienda/validar'

// ---------------------------------------------------------------------------
// /api/tienda/productos/disponibles — "se terminó" con un toque.
//   GET   → productos activos con si hay o no
//   PATCH { id, disponible } → lo marca agotado o de nuevo disponible
// Socio, encargado y barista (el que ve que se terminó es el de la barra).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const ROLES = ['socio', 'encargado', 'barista'] as const

export async function GET() {
  const auth = await requireRolActivo(ROLES)
  if (auth.response) return auth.response
  try {
    const { data, error } = await tiendaAdmin()
      .from('tienda_productos')
      .select('*')
      .order('orden', { ascending: true })
      .order('nombre', { ascending: true })
    if (error) throw error
    const productos = ((data ?? []) as Array<{ id: string; nombre: string; disponible: boolean; activo?: boolean }>)
      .filter((p) => p.activo !== false)
      .map((p) => ({ id: p.id, nombre: p.nombre, disponible: Boolean(p.disponible) }))
    return NextResponse.json({ productos })
  } catch (err) {
    return errorStaff(err, 'GET productos/disponibles', 'No se pudieron leer los productos')
  }
}

export async function PATCH(request: Request) {
  const auth = await requireRolActivo(ROLES)
  if (auth.response) return auth.response
  const body = (await request.json().catch(() => null)) as { id?: unknown; disponible?: unknown } | null
  if (!body || !esUuid(body.id) || typeof body.disponible !== 'boolean') {
    return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  }
  try {
    const admin = tiendaAdmin()
    const { data, error } = await admin
      .from('tienda_productos')
      .update({ disponible: body.disponible })
      .eq('id', body.id)
      .select('id, nombre, disponible')
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 })
    const p = data as { id: string; nombre: string; disponible: boolean }
    await auditar(
      admin,
      auth.user.id,
      'tienda_producto_disponible',
      'tienda_producto',
      p.id,
      `${p.nombre} marcado ${p.disponible ? 'con stock' : 'agotado'} en la tienda web`,
      { disponible: p.disponible },
    )
    return NextResponse.json({ producto: p })
  } catch (err) {
    return errorStaff(err, 'PATCH productos/disponibles', 'No se pudo cambiar el producto')
  }
}
