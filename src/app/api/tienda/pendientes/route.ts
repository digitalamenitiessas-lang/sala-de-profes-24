import { NextResponse } from 'next/server'
import { requireRolActivo } from '@/lib/tienda/auth'
import { tiendaAdmin } from '@/lib/tienda/db'

// ---------------------------------------------------------------------------
// GET /api/tienda/pendientes — número para el menú: ventas web por atender
// (pagadas para preparar o por cobrar). Si falla, 0: es solo un aviso.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await requireRolActivo(['socio', 'encargado', 'barista'])
  if (auth.response) return auth.response
  try {
    const admin = tiendaAdmin()
    const [pagadas, porCobrar] = await Promise.all([
      admin.from('tienda_ventas').select('id', { count: 'exact', head: true }).eq('estado', 'pagado'),
      admin.from('tienda_ventas').select('id', { count: 'exact', head: true }).eq('estado', 'pendiente_pago'),
    ])
    const preparar = pagadas.count ?? 0
    const cobrar = porCobrar.count ?? 0
    return NextResponse.json({ total: preparar + cobrar, preparar, cobrar })
  } catch {
    return NextResponse.json({ total: 0, preparar: 0, cobrar: 0 })
  }
}
