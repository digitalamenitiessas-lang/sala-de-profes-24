import { protegerRutaPublica } from '@/lib/tienda/auth'
import { aProductoPublico, dentroDeHorario, diasDeRetiro, leerConfig, textoHorario, leerProductos, promosParaCatalogo } from '@/lib/tienda/config'
import { faltaMigracion, tiendaAdmin } from '@/lib/tienda/db'
import { mpConfigurado } from '@/lib/tienda/mercadopago'
import { detalleError, errorInterno, jsonPublico } from '@/lib/tienda/respuestas'
import { aplicarFudo } from '@/lib/tienda/fudo-stock'
import { CONTRATO_VERSION, type Catalogo } from '@/lib/tienda/tipos'

// ---------------------------------------------------------------------------
// GET /api/tienda/publico/catalogo — contrato v1 con la landing
// ---------------------------------------------------------------------------
// Productos (ordenados por `orden`) + configuración de la tienda de esta
// sucursal. Protegida con Authorization: Bearer <TIENDA_API_SECRET>.
// Un producto sin precio cargado, o con opciones mal cargadas a mano (ver
// opcionesCrudasValidas), sale como no disponible.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const rechazo = protegerRutaPublica(request)
  if (rechazo) return rechazo

  try {
    const admin = tiendaAdmin()
    const [config, filas, promos] = await Promise.all([
      leerConfig(admin),
      // Precio y stock de Fudo para los productos vinculados.
      leerProductos(admin).then((f) => aplicarFudo(admin, f)),
      promosParaCatalogo(admin),
    ])

    const abierta = config.venta_habilitada && dentroDeHorario(config.horario)
    const catalogo: Catalogo = {
      version: CONTRATO_VERSION,
      // Fuera del horario de venta la web se pausa sola y avisa cuándo vuelve.
      venta_habilitada: abierta,
      mensaje: config.venta_habilitada && !abierta ? textoHorario(config.horario) : config.mensaje,
      fuera_de_horario: config.venta_habilitada && !abierta,
      // Los dados de baja no se publican (las ventas viejas los siguen nombrando)
      productos: filas.filter((f) => f.activo !== false).map(aProductoPublico),
      pago: config.pago,
      whatsapp: config.whatsapp,
      retiro: config.retiro,
      envio: config.envio,
      vencimiento_horas: config.vencimiento_horas,
      promos: promos.promos,
      acepta_codigos: promos.acepta_codigos,
      pago_online: { mercadopago: mpConfigurado() },
      descuento_transferencia: config.descuento_transferencia,
      dias_retiro: diasDeRetiro(config.retiro),
    }
    return jsonPublico(catalogo)
  } catch (err) {
    console.error(
      `[tienda] GET catalogo: ${faltaMigracion(err) ? 'falta la migración 20261004_tienda_web.sql' : detalleError(err)}`,
    )
    return errorInterno()
  }
}
