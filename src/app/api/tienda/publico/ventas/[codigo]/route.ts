import { protegerRutaPublica } from '@/lib/tienda/auth'
import { leerConfig } from '@/lib/tienda/config'
import { conciliarVenta } from '@/lib/tienda/mercadopago'
import { faltaMigracion, tiendaAdmin } from '@/lib/tienda/db'
import { detalleError, errorInterno, jsonPublico, noEncontrada } from '@/lib/tienda/respuestas'
import type { ConsultarVentaRespuesta } from '@/lib/tienda/tipos'
import {
  aVentaPublica,
  cargarVenta,
  codigoConForma,
  hashToken,
  hashesIguales,
  tokenConForma,
  vencerPendientes,
} from '@/lib/tienda/ventas'

// ---------------------------------------------------------------------------
// GET /api/tienda/publico/ventas/{codigo} — contrato v1 con la landing
// ---------------------------------------------------------------------------
// Estado de una venta para el ticket del cliente. Además del secreto de la
// landing pide el token de esa venta en el header X-Venta-Token.
// Código inexistente y token incorrecto devuelven EXACTAMENTE el mismo 404.
// Antes de leer se vencen las pendientes (así el ticket muestra "cancelado"
// aunque no haya pg_cron).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

/** Hash de relleno para comparar igual cuando el código no existe. */
const HASH_RELLENO = '0'.repeat(64)

export async function GET(request: Request, context: { params: Promise<{ codigo: string }> }) {
  const rechazo = protegerRutaPublica(request)
  if (rechazo) return rechazo

  const { codigo: crudo } = await context.params
  const codigo = crudo.trim().toUpperCase()
  const token = request.headers.get('x-venta-token')?.trim() ?? null
  if (!codigoConForma(codigo) || !tokenConForma(token)) return noEncontrada()

  try {
    const admin = tiendaAdmin()
    await vencerPendientes(admin)

    let cargada = await cargarVenta(admin, { codigo })
    // Se compara siempre (aunque no exista) para que el tiempo no delate nada.
    const coincide = hashesIguales(hashToken(token), cargada?.venta.token_hash ?? HASH_RELLENO)
    if (!cargada || !coincide || cargada.items.length === 0) return noEncontrada()

    // Si pidió link de Mercado Pago y sigue sin pagar, se pregunta a MP (por si el aviso no llegó).
    if (await conciliarVenta(admin, cargada.venta)) {
      cargada = (await cargarVenta(admin, { codigo })) ?? cargada
    }

    const config = await leerConfig(admin)
    const respuesta: ConsultarVentaRespuesta = { venta: aVentaPublica(cargada, config) }
    return jsonPublico(respuesta)
  } catch (err) {
    console.error(
      `[tienda] GET ventas/{codigo}: ${faltaMigracion(err) ? 'falta la migración 20261004_tienda_web.sql' : detalleError(err)}`,
    )
    return errorInterno()
  }
}
