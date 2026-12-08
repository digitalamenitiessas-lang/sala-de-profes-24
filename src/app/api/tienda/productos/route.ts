import { NextResponse } from 'next/server'
import { requireRolActivo } from '@/lib/tienda/auth'
import { aProductoStaff, slugDe, validarNuevoProducto } from '@/lib/tienda/config'
import { tiendaAdmin } from '@/lib/tienda/db'
import { auditar, errorStaff, ROLES_GESTION } from '@/lib/tienda/staff'
import type { TiendaProductoRow } from '@/lib/tienda/tipos'
import { pesos } from '@/lib/tienda/ventas'

// ---------------------------------------------------------------------------
// POST /api/tienda/productos — producto nuevo (Box, taza, etc.). Socio o encargado.
// body { nombre, descripcion?, presentacion?, precio, max_por_pedido?, borrador? }
// Se crea sin opciones (las opciones como la molienda son del café) y queda
// "Hay stock" si tiene precio. La foto se sube aparte (/productos/[id]/foto).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const auth = await requireRolActivo(ROLES_GESTION)
  if (auth.response) return auth.response

  const raw: unknown = await request.json().catch(() => null)
  const v = validarNuevoProducto(raw)
  // borrador: se crea oculto y se publica desde el editor, ya con foto y descripción.
  const borrador = Boolean(raw && typeof raw === 'object' && (raw as { borrador?: unknown }).borrador === true)
  if (!v.ok) return NextResponse.json({ error: v.error, campo: v.campo }, { status: 400 })

  try {
    const admin = tiendaAdmin()
    const { data: existentes, error: e1 } = await admin.from('tienda_productos').select('slug, orden')
    if (e1) throw e1
    const filas = (existentes ?? []) as Array<{ slug: string; orden: number }>
    const base = slugDe(v.data.nombre)
    let slug = base
    for (let i = 2; filas.some((f) => f.slug === slug); i++) slug = `${base}-${i}`
    const orden = filas.reduce((m, f) => Math.max(m, f.orden ?? 0), 0) + 1

    const { data, error } = await admin
      .from('tienda_productos')
      .insert({ ...v.data, slug, orden, disponible: v.data.precio > 0, opciones: [], activo: !borrador })
      .select('*')
      .single()
    if (error) throw error
    const fila = data as unknown as TiendaProductoRow

    await auditar(admin, auth.user.id, 'tienda_producto_nuevo', 'tienda_producto', fila.id,
      `Agregó a la tienda web "${fila.nombre}" (${pesos(Number(fila.precio))})`, { slug })
    return NextResponse.json({ producto: aProductoStaff(fila) }, { status: 201 })
  } catch (err) {
    return errorStaff(err, 'POST /api/tienda/productos', 'No se pudo crear el producto')
  }
}
