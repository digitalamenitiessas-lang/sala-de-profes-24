import { APP_URL } from '@/lib/app-url'
import { protegerRutaPublica } from '@/lib/tienda/auth'
import { faltaMigracion, tiendaAdmin } from '@/lib/tienda/db'
import { crearPreferencia, mpConfigurado } from '@/lib/tienda/mercadopago'
import { detalleError, errorInterno, errorPublico, jsonPublico, noEncontrada } from '@/lib/tienda/respuestas'
import type { LinkPagoRespuesta } from '@/lib/tienda/tipos'
import {
  cargarVenta,
  codigoConForma,
  hashToken,
  hashesIguales,
  tokenConForma,
  vencerPendientes,
} from '@/lib/tienda/ventas'

// ---------------------------------------------------------------------------
// POST /api/tienda/publico/ventas/{codigo}/pago — link de pago de Mercado Pago
// ---------------------------------------------------------------------------
// Headers: secreto de la landing + X-Venta-Token (como el GET del ticket).
// Body: { volver_url }  → adónde vuelve el cliente después de pagar (el ticket).
// Responde { url } con el checkout de Mercado Pago. Solo para ventas pendientes
// y si la sucursal tiene MP_ACCESS_TOKEN; si no, 409 pago_no_disponible.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const HASH_RELLENO = '0'.repeat(64)

function urlDeVuelta(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 500) return null
  try {
    const u = new URL(v)
    return u.protocol === 'https:' ? u.toString() : null
  } catch {
    return null
  }
}

export async function POST(request: Request, context: { params: Promise<{ codigo: string }> }) {
  const rechazo = protegerRutaPublica(request)
  if (rechazo) return rechazo

  const { codigo: crudo } = await context.params
  const codigo = crudo.trim().toUpperCase()
  const token = request.headers.get('x-venta-token')?.trim() ?? null
  if (!codigoConForma(codigo) || !tokenConForma(token)) return noEncontrada()

  const body = (await request.json().catch(() => null)) as { volver_url?: unknown } | null
  const volverUrl = urlDeVuelta(body?.volver_url)
  if (!volverUrl) return errorPublico('datos_invalidos', 'Falta la dirección del ticket.', { campo: 'volver_url' })

  if (!mpConfigurado()) {
    return errorPublico('pago_no_disponible', 'Esta sucursal todavía no cobra con Mercado Pago: pagá por transferencia.')
  }

  try {
    const admin = tiendaAdmin()
    await vencerPendientes(admin)

    const cargada = await cargarVenta(admin, { codigo })
    const coincide = hashesIguales(hashToken(token), cargada?.venta.token_hash ?? HASH_RELLENO)
    if (!cargada || !coincide) return noEncontrada()
    const { venta, items } = cargada

    if (venta.estado !== 'pendiente_pago') {
      return errorPublico(
        'pago_no_disponible',
        venta.estado === 'cancelado'
          ? 'Este pedido venció o se canceló: ya no se puede pagar. Hacé uno nuevo.'
          : 'Este pedido ya está pagado.',
      )
    }

    const descripcion = items.map((it) => `${it.cantidad} × ${it.nombre}`).join(', ')
    const pref = await crearPreferencia(venta, {
      volverUrl,
      notificacionUrl: `${APP_URL}/api/tienda/mercadopago/webhook`,
      descripcion,
    })

    const { error } = await admin.from('tienda_ventas').update({ mp_preference_id: pref.id }).eq('id', venta.id)
    if (error) throw error

    const respuesta: LinkPagoRespuesta = { url: pref.url }
    return jsonPublico(respuesta)
  } catch (err) {
    console.error(
      `[tienda] POST ventas/{codigo}/pago: ${faltaMigracion(err) ? 'falta la migración 20261209_tienda_mercadopago.sql' : detalleError(err)}`,
    )
    return errorInterno()
  }
}
