import { after } from 'next/server'
import { notifyEvent } from '@/lib/push/notify-event'
import { protegerRutaPublica } from '@/lib/tienda/auth'
import { dentroDeHorario, leerConfig, leerProductos, prefijoCodigo, textoFranja, textoHorario } from '@/lib/tienda/config'
import { aplicarFudo, faltaStockFudo } from '@/lib/tienda/fudo-stock'
import { avisarCliente } from '@/lib/tienda/emails'
import { cotizarEnvio } from '@/lib/tienda/geo'
import { faltaMigracion, tiendaAdmin } from '@/lib/tienda/db'
import { detalleError, errorInterno, errorPublico, jsonPublico } from '@/lib/tienda/respuestas'
import { esCodigoError, type CrearVentaRespuesta, type ResultadoCrearVenta } from '@/lib/tienda/tipos'
import { validarCrearVenta } from '@/lib/tienda/validar'
import { aplicarDescuentoTransferencia, aVentaPublica, cargarVenta, generarToken, nombreDePila, pesos } from '@/lib/tienda/ventas'

// ---------------------------------------------------------------------------
// POST /api/tienda/publico/ventas — contrato v1 con la landing
// ---------------------------------------------------------------------------
// Crea una venta 'pendiente_pago' con public.tienda_crear_venta(), que valida
// de nuevo todo, toma el precio de esta base, aplica el límite por teléfono y
// es idempotente por idempotency_key.
//   201 { venta, token }  venta nueva
//   200 { venta, token }  repetición de la misma idempotency_key (token nuevo)
//   4xx { error, codigo, campo? } según STATUS_POR_ERROR
// El token se devuelve UNA vez; acá se guarda solo su sha-256.
// No se loguean datos del cliente (nombre, teléfono, email, nota).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const rechazo = protegerRutaPublica(request)
  if (rechazo) return rechazo

  const body = await request.json().catch(() => null)
  const validacion = validarCrearVenta(body)
  if (!validacion.ok) {
    return errorPublico('datos_invalidos', validacion.error, { campo: validacion.campo })
  }

  try {
    const admin = tiendaAdmin()
    const { token, hash } = generarToken()
    const config = await leerConfig(admin)
    const pedido = validacion.data

    // Fuera del horario de venta no se toman pedidos (la base no conoce el horario).
    if (config.venta_habilitada && !dentroDeHorario(config.horario)) {
      return errorPublico('venta_deshabilitada', `Ahora no estamos tomando pedidos. ${textoHorario(config.horario)}`)
    }

    // Lo que viaja a la base: la franja como texto y, con envío por distancia,
    // el costo calculado acá (nunca uno que mande el cliente).
    const pVenta: Record<string, unknown> = { ...pedido }
    delete pVenta.retiro_franja
    if (pedido.entrega?.tipo !== 'envio' && config.retiro.franjas.length > 0) {
      if (!pedido.retiro_franja) return errorPublico('datos_invalidos', 'Elegí cuándo pasás a retirar.', { campo: 'retiro_franja' })
      const texto = textoFranja(config.retiro, pedido.retiro_franja)
      if (!texto) {
        return errorPublico('datos_invalidos', 'Ese horario de retiro ya no está disponible. Elegí otro.', {
          campo: 'retiro_franja',
        })
      }
      pVenta.retiro_franja = texto
    }
    if (pedido.entrega?.tipo === 'envio' && config.envio.habilitado && config.envio.modo === 'distancia') {
      const cot = await cotizarEnvio(config.envio, config.retiro.direccion, pedido.entrega.direccion ?? '').catch(
        (e: unknown) => {
          console.error('[tienda] cotizar envío:', detalleError(e))
          return null
        },
      )
      if (!cot) {
        return errorPublico('datos_invalidos', 'No pudimos calcular el envío ahora. Probá de nuevo en un rato.', {
          campo: 'entrega.direccion',
        })
      }
      if (!cot.ok) return errorPublico('datos_invalidos', cot.error, { campo: 'entrega.direccion' })
      pVenta.entrega = { ...pedido.entrega, costo_calculado: cot.costo, distancia_km: cot.distancia_km }
    }

    // Productos vinculados a Fudo: precio al día (la base calcula con el guardado)
    // y que haya stock para lo pedido.
    await aplicarFudo(admin, await leerProductos(admin))
    const faltante = await faltaStockFudo(
      admin,
      pedido.items.map((i) => ({ producto_id: i.producto_id, cantidad: i.cantidad })),
    )
    if (faltante) return errorPublico('datos_invalidos', faltante, { campo: 'items' })

    // tienda_crear_venta_v2 (20261208_tienda_productos_promos.sql) suma el envío
    // y aplica la mejor promo (o el código del cliente), todo con precios de esta base.
    const { data, error } = await admin.rpc('tienda_crear_venta_v2', {
      p_venta: pVenta,
      p_prefijo: prefijoCodigo(),
      p_token_hash: hash,
    })
    if (error) throw error

    const r = data as ResultadoCrearVenta | null
    if (!r || typeof r !== 'object') throw new Error('tienda_crear_venta devolvió una respuesta vacía')

    if (!r.ok) {
      if (!esCodigoError(r.codigo) || r.codigo === 'error_interno') {
        throw new Error(`tienda_crear_venta devolvió un código desconocido: ${String(r.codigo)}`)
      }
      return errorPublico(r.codigo, r.error, { campo: r.campo })
    }

    // La transferencia es el medio por defecto: el pedido nace con su descuento.
    // Si después paga con Mercado Pago, se cobra el total sin descuento.
    if (!r.repetida) await aplicarDescuentoTransferencia(admin, r.venta_id, config.descuento_transferencia)

    const cargada = await cargarVenta(admin, { id: r.venta_id })
    if (!cargada || cargada.items.length === 0) throw new Error(`venta ${r.codigo} creada pero no se pudo leer`)

    const respuesta: CrearVentaRespuesta = { venta: aVentaPublica(cargada, config), token }

    if (!r.repetida) {
      const v = respuesta.venta
      const bolsas = v.items.reduce((acc, it) => acc + it.cantidad, 0)
      after(() =>
        notifyEvent(admin, 'tienda_venta_nueva', {
          title: 'Nueva venta web',
          body: `${v.codigo} · ${nombreDePila(v.cliente_nombre)} · ${bolsas} ${bolsas === 1 ? 'producto' : 'productos'} · ${pesos(v.total)}${v.entrega.tipo === 'envio' ? ' · con envío' : ''}. Esperando la transferencia.`,
          url: '/tienda',
        }).catch(() => {}),
      )
      after(() => avisarCliente(admin, r.venta_id, 'creada', { token }).catch(() => {}))
    }

    return jsonPublico(respuesta, r.repetida ? 200 : 201)
  } catch (err) {
    console.error(
      `[tienda] POST ventas: ${faltaMigracion(err) ? 'falta la migración 20261004_tienda_web.sql' : detalleError(err)}`,
    )
    return errorInterno()
  }
}
