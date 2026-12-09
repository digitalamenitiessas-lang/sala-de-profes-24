import { NextResponse } from 'next/server'
import { requireRolActivo } from '@/lib/tienda/auth'
import { buscarProductosFudo } from '@/lib/tienda/fudo-stock'
import { detalleError } from '@/lib/tienda/respuestas'
import { ROLES_GESTION } from '@/lib/tienda/staff'

// ---------------------------------------------------------------------------
// GET /api/tienda/productos/fudo?buscar=cuarto — productos de Fudo para
// vincular un producto de la web (precio y stock salen de Fudo). Socio o encargado.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await requireRolActivo(ROLES_GESTION)
  if (auth.response) return auth.response
  const buscar = (new URL(request.url).searchParams.get('buscar') ?? '').slice(0, 60)
  try {
    return NextResponse.json({ productos: await buscarProductosFudo(buscar) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error('[tienda] buscar productos de Fudo:', detalleError(err))
    return NextResponse.json({ error: 'No pudimos consultar Fudo. Probá de nuevo en un rato.' }, { status: 502 })
  }
}
