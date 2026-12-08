import { protegerRutaPublica } from '@/lib/tienda/auth'
import { leerConfig } from '@/lib/tienda/config'
import { tiendaAdmin } from '@/lib/tienda/db'
import { cotizarEnvio } from '@/lib/tienda/geo'
import { detalleError, errorInterno, errorPublico, jsonPublico } from '@/lib/tienda/respuestas'
import type { CotizacionEnvio } from '@/lib/tienda/tipos'

// ---------------------------------------------------------------------------
// POST /api/tienda/publico/envio   body: { direccion }
// ---------------------------------------------------------------------------
// Cotiza el envío por distancia para mostrarlo antes de confirmar. Con costo
// fijo devuelve ese costo. Al crear la venta se vuelve a calcular acá: lo que
// mande la landing como costo nunca se usa.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const rechazo = protegerRutaPublica(request)
  if (rechazo) return rechazo

  const body = (await request.json().catch(() => null)) as { direccion?: unknown } | null
  const direccion = typeof body?.direccion === 'string' ? body.direccion.trim().replace(/\s+/g, ' ') : ''
  if (direccion.length < 5 || direccion.length > 200) {
    return errorPublico('datos_invalidos', 'Escribí la dirección de entrega: calle, número y barrio.', {
      campo: 'direccion',
    })
  }

  try {
    const config = await leerConfig(tiendaAdmin())
    if (!config.envio.habilitado) {
      return errorPublico('datos_invalidos', 'Esta sucursal no hace envíos.', { campo: 'direccion' })
    }
    if (config.envio.modo !== 'distancia') {
      const fijo: CotizacionEnvio = { ok: true, costo: config.envio.costo, distancia_km: 0 }
      return jsonPublico(fijo)
    }
    const cot = await cotizarEnvio(config.envio, config.retiro.direccion, direccion)
    return jsonPublico(cot)
  } catch (err) {
    console.error('[tienda] POST envio:', detalleError(err))
    return errorInterno()
  }
}
