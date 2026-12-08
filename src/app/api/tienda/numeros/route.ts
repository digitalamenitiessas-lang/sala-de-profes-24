import { NextResponse } from 'next/server'
import { requireRolActivo } from '@/lib/tienda/auth'
import { tiendaAdmin } from '@/lib/tienda/db'
import { detalleError } from '@/lib/tienda/respuestas'

// ---------------------------------------------------------------------------
// GET /api/tienda/numeros — la semana (últimos 7 días, hora argentina):
// pedidos, cobrado, ticket promedio, lo más pedido, cuántos se cayeron y
// cómo se pagó. Solo socio y encargado.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

type Fila = { id: string; estado: string; total: number | string; pago_metodo: string | null; entrega_tipo: string | null; created_at: string }

export async function GET() {
  const auth = await requireRolActivo(['socio', 'encargado'])
  if (auth.response) return auth.response
  try {
    const admin = tiendaAdmin()
    const desde = new Date(Date.now() - 7 * 86_400_000).toISOString()
    const { data, error } = await admin
      .from('tienda_ventas')
      .select('id, estado, total, pago_metodo, entrega_tipo, created_at')
      .gte('created_at', desde)
      .limit(5000)
    if (error) throw error
    const filas = (data ?? []) as Fila[]
    const cobradas = filas.filter((f) => f.estado !== 'cancelado' && f.estado !== 'pendiente_pago')
    const cobrado = cobradas.reduce((a, f) => a + Number(f.total), 0)

    const masPedidos = new Map<string, number>()
    if (cobradas.length > 0) {
      const { data: items } = await admin
        .from('tienda_venta_items')
        .select('nombre, cantidad, venta_id')
        .in('venta_id', cobradas.map((f) => f.id).slice(0, 1000))
      for (const it of (items ?? []) as Array<{ nombre: string; cantidad: number }>) {
        masPedidos.set(it.nombre, (masPedidos.get(it.nombre) ?? 0) + it.cantidad)
      }
    }

    // Pedidos por día (hora argentina), del más viejo al de hoy.
    const porDia: Array<{ dia: string; pedidos: number; cobrado: number }> = []
    for (let i = 6; i >= 0; i--) {
      const dia = new Date(Date.now() - 3 * 3600_000 - i * 86_400_000).toISOString().slice(0, 10)
      porDia.push({ dia, pedidos: 0, cobrado: 0 })
    }
    for (const f of filas) {
      const dia = new Date(new Date(f.created_at).getTime() - 3 * 3600_000).toISOString().slice(0, 10)
      const d = porDia.find((x) => x.dia === dia)
      if (!d) continue
      d.pedidos++
      if (f.estado !== 'cancelado' && f.estado !== 'pendiente_pago') d.cobrado += Number(f.total)
    }

    return NextResponse.json({
      pedidos: filas.length,
      cobradas: cobradas.length,
      cobrado,
      ticket_promedio: cobradas.length > 0 ? Math.round(cobrado / cobradas.length) : 0,
      caidas: filas.filter((f) => f.estado === 'cancelado').length,
      con_mp: cobradas.filter((f) => f.pago_metodo === 'mercadopago').length,
      con_envio: cobradas.filter((f) => f.entrega_tipo === 'envio').length,
      mas_pedidos: [...masPedidos.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([nombre, cantidad]) => ({ nombre, cantidad })),
      por_dia: porDia,
    })
  } catch (err) {
    console.error('[tienda] GET numeros:', detalleError(err))
    return NextResponse.json({ error: 'No se pudieron calcular los números' }, { status: 500 })
  }
}
