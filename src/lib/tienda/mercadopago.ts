import { createHmac, timingSafeEqual } from 'node:crypto'
import { logAudit } from '@/lib/audit'
import { notifyEvent } from '@/lib/push/notify-event'
import type { TiendaDb } from './db'
import { avisarCliente } from './emails'
import { moverStockVenta } from './fudo-stock'
import { detalleError } from './respuestas'
import type { TiendaVentaRow } from './tipos'
import { esUuid } from './validar'
import { COLUMNAS_VENTA, nombreDePila, pesos, totalMercadoPago } from './ventas'

// ---------------------------------------------------------------------------
// Tienda web — cobro con Mercado Pago (Checkout Pro)
// ---------------------------------------------------------------------------
// Variables (en el app.env de la VPS, nunca en el código):
//   MP_ACCESS_TOKEN    Access Token de PRODUCCIÓN de la cuenta de la sucursal.
//   MP_WEBHOOK_SECRET  Clave secreta de las notificaciones (Webhooks) de la app.
// Sin MP_ACCESS_TOKEN la web solo ofrece transferencia, como antes.
//
// Flujo: el ticket pide un link de pago (preferencia con external_reference =
// id de la venta), el cliente paga en Mercado Pago, MP avisa al webhook y acá
// se consulta el pago a la API de MP (la fuente de verdad: el cuerpo del aviso
// no se usa para nada más que el id). Si el aviso se pierde, al consultar el
// ticket se buscan los pagos de esa venta (conciliar).
// ---------------------------------------------------------------------------

const API = 'https://api.mercadopago.com'
const TIMEOUT_MS = 10_000

function accessToken(): string | null {
  const t = process.env.MP_ACCESS_TOKEN?.trim()
  return t && t.length >= 20 ? t : null
}

/** Si la sucursal cobra con Mercado Pago (nunca devuelve el token). */
export function mpConfigurado(): boolean {
  return accessToken() !== null
}

/** Si el token es de prueba (TEST-...): los pagos no son reales. */
export function mpModoPrueba(): boolean {
  return accessToken()?.startsWith('TEST-') ?? false
}

async function mp<T>(ruta: string, init?: { method?: 'GET' | 'POST'; body?: unknown; idempotencia?: string }): Promise<T> {
  const token = accessToken()
  if (!token) throw new Error('MP_ACCESS_TOKEN no configurado')
  const res = await fetch(`${API}${ruta}`, {
    method: init?.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.idempotencia ? { 'X-Idempotency-Key': init.idempotencia } : {}),
    },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) {
    // Solo el status y el mensaje de MP: nunca el token.
    const txt = await res.text().catch(() => '')
    throw new Error(`Mercado Pago ${init?.method ?? 'GET'} ${ruta.split('?')[0]} → HTTP ${res.status} ${txt.slice(0, 200)}`)
  }
  return (await res.json()) as T
}

/* ------------------------------------------------------------------ */
/* Preferencia (link de pago)                                          */
/* ------------------------------------------------------------------ */

type Preferencia = { id: string; init_point: string; sandbox_init_point?: string }

export async function crearPreferencia(
  venta: TiendaVentaRow,
  opts: { volverUrl: string; notificacionUrl: string; descripcion: string },
): Promise<{ id: string; url: string }> {
  // Mercado Pago cobra el precio de lista: sin el descuento por transferencia.
  const total = totalMercadoPago(venta)
  const pref = await mp<Preferencia>('/checkout/preferences', {
    method: 'POST',
    body: {
      items: [
        {
          id: venta.codigo,
          title: `La Vieja Escuela · Pedido ${venta.codigo}`,
          description: opts.descripcion.slice(0, 250),
          quantity: 1,
          currency_id: 'ARS',
          unit_price: total,
        },
      ],
      payer: { name: nombreDePila(venta.cliente_nombre) },
      external_reference: venta.id,
      metadata: { codigo: venta.codigo },
      notification_url: opts.notificacionUrl,
      back_urls: { success: opts.volverUrl, pending: opts.volverUrl, failure: opts.volverUrl },
      auto_return: 'approved',
      statement_descriptor: 'LA VIEJA ESCUELA',
      // No se puede pagar después de que vence la reserva.
      expires: true,
      expiration_date_to: venta.vence_at,
      date_of_expiration: venta.vence_at,
      binary_mode: false,
    },
  })
  const url = mpModoPrueba() ? pref.sandbox_init_point ?? pref.init_point : pref.init_point
  return { id: pref.id, url }
}

/* ------------------------------------------------------------------ */
/* Pagos                                                               */
/* ------------------------------------------------------------------ */

export type PagoMp = {
  id: number
  status: string
  status_detail?: string
  transaction_amount: number
  currency_id: string
  external_reference: string | null
  date_approved: string | null
  payment_method_id?: string
}

export function leerPago(id: string): Promise<PagoMp> {
  return mp<PagoMp>(`/v1/payments/${encodeURIComponent(id)}`)
}

/** Pagos de una venta, el más nuevo primero. */
export async function buscarPagos(ventaId: string): Promise<PagoMp[]> {
  const r = await mp<{ results?: PagoMp[] }>(
    `/v1/payments/search?external_reference=${encodeURIComponent(ventaId)}&sort=date_created&criteria=desc&limit=10`,
  )
  return r.results ?? []
}

/* ------------------------------------------------------------------ */
/* Firma del webhook                                                   */
/* ------------------------------------------------------------------ */

/**
 * Valida x-signature ("ts=...,v1=...") con MP_WEBHOOK_SECRET.
 * Plantilla de MP: "id:{data.id};request-id:{x-request-id};ts:{ts};".
 * Sin secreto configurado devuelve null (no se puede validar): igual es seguro
 * porque el pago se vuelve a leer de la API con nuestro token.
 */
export function firmaWebhookValida(request: Request, dataId: string): boolean | null {
  const secreto = process.env.MP_WEBHOOK_SECRET?.trim()
  if (!secreto) return null
  const firma = request.headers.get('x-signature') ?? ''
  const requestId = request.headers.get('x-request-id') ?? ''
  const partes = Object.fromEntries(
    firma.split(',').map((p) => {
      const [k, ...v] = p.trim().split('=')
      return [k, v.join('=')]
    }),
  ) as Record<string, string | undefined>
  const ts = partes.ts
  const v1 = partes.v1
  if (!ts || !v1 || !/^[0-9a-f]{64}$/i.test(v1)) return false
  const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId
  let manifiesto = `id:${id};`
  if (requestId) manifiesto += `request-id:${requestId};`
  manifiesto += `ts:${ts};`
  const esperado = createHmac('sha256', secreto).update(manifiesto).digest()
  const recibido = Buffer.from(v1, 'hex')
  return recibido.length === esperado.length && timingSafeEqual(recibido, esperado)
}

/* ------------------------------------------------------------------ */
/* Aplicar un pago a la venta                                          */
/* ------------------------------------------------------------------ */

export type ResultadoPago =
  | 'aplicado' // la venta pasó a pagada
  | 'ya_aplicado' // ese pago ya estaba registrado
  | 'no_aprobado' // pendiente, rechazado, etc.
  | 'sin_venta' // external_reference que no es nuestro
  | 'monto_distinto' // se avisa al equipo y no se marca
  | 'estado_no_cobrable' // la venta ya estaba pagada por otro medio o cancelada

/** Tolerancia de redondeo entre el total y lo cobrado por MP. */
const TOLERANCIA = 0.5

export async function aplicarPago(admin: TiendaDb, pago: PagoMp): Promise<ResultadoPago> {
  if (pago.status !== 'approved') return 'no_aprobado'
  const ventaId = pago.external_reference ?? ''
  if (!esUuid(ventaId)) return 'sin_venta'

  const { data, error } = await admin.from('tienda_ventas').select(COLUMNAS_VENTA).eq('id', ventaId).maybeSingle()
  if (error) throw error
  if (!data) return 'sin_venta'
  const venta = data as unknown as TiendaVentaRow & { mp_payment_id?: string | null }
  const pagoId = String(pago.id)
  if (venta.mp_payment_id === pagoId) return 'ya_aplicado'

  // Con MP se cobra el precio de lista (total + descuento por transferencia).
  // Se acepta también el total con descuento (links creados antes del descuento).
  const descTransf = Number(venta.descuento_transferencia ?? 0)
  const totalConDescuento = Number(venta.total)
  const lista = totalMercadoPago(venta)
  const cobrado = Number(pago.transaction_amount)
  const pagoLista = descTransf > 0 && Math.abs(cobrado - lista) <= TOLERANCIA
  const total = pagoLista ? lista : totalConDescuento
  const auditar = (accion: string, descripcion: string) =>
    logAudit(admin, {
      userId: null,
      userName: 'Mercado Pago',
      action: accion,
      module: 'tienda',
      entityType: 'tienda_venta',
      entityId: venta.id,
      description: descripcion,
      metadata: { codigo: venta.codigo, mp_payment_id: pagoId, total, cobrado, estado: venta.estado },
    })

  if (pago.currency_id !== 'ARS' || (!pagoLista && Math.abs(cobrado - totalConDescuento) > TOLERANCIA)) {
    await auditar('tienda_mp_monto_distinto', `Mercado Pago cobró ${pesos(cobrado)} por la venta ${venta.codigo} (total ${pesos(total)}): revisar a mano`)
    await notifyEvent(admin, 'tienda_venta_pagada', {
      title: 'Revisar pago de Mercado Pago',
      body: `${venta.codigo}: MP cobró ${pesos(cobrado)} y el pedido es de ${pesos(total)}. Revisalo en /tienda.`,
      url: '/tienda',
    }).catch(() => {})
    return 'monto_distinto'
  }

  const vencida = venta.estado === 'cancelado' && venta.motivo_cancelacion === 'vencido'
  if (venta.estado !== 'pendiente_pago' && !vencida) {
    await auditar('tienda_mp_pago_extra', `Llegó un pago de Mercado Pago (${pesos(cobrado)}) para la venta ${venta.codigo}, que ya estaba ${venta.estado}: revisar si hay que devolverlo`)
    await notifyEvent(admin, 'tienda_venta_pagada', {
      title: 'Pago de Mercado Pago para revisar',
      body: `${venta.codigo} ya estaba ${venta.estado.replace('_', ' ')} y entró un pago de ${pesos(cobrado)}. Revisá si hay que devolverlo.`,
      url: '/tienda',
    }).catch(() => {})
    return 'estado_no_cobrable'
  }

  const cambios: Record<string, unknown> = {
    estado: 'pagado',
    pagado_at: pago.date_approved ?? new Date().toISOString(),
    pagado_por: null,
    pago_metodo: 'mercadopago',
    mp_payment_id: pagoId,
  }
  // Pagó con MP el precio de lista: el pedido pierde el descuento por transferencia.
  if (pagoLista) Object.assign(cambios, { total: lista, descuento_transferencia: 0, descuento_transferencia_pct: 0 })
  if (vencida) Object.assign(cambios, { cancelado_at: null, cancelado_por: null, motivo_cancelacion: null })

  const { data: movida, error: updErr } = await admin
    .from('tienda_ventas')
    .update(cambios)
    .eq('id', venta.id)
    .eq('estado', venta.estado)
    .select('id')
    .maybeSingle()
  if (updErr) {
    // Otro aviso del mismo pago ganó la carrera (índice único de mp_payment_id).
    if ((updErr as { code?: string }).code === '23505') return 'ya_aplicado'
    throw updErr
  }
  if (!movida) return 'ya_aplicado'

  // Pagada: sale del stock de Fudo (los productos vinculados).
  await moverStockVenta(admin, venta.id, 'descontar')

  await auditar('tienda_venta_pagado', `Venta web ${venta.codigo} (${pesos(total)}) pagada con Mercado Pago${vencida ? ' (había vencido)' : ''}`)
  await notifyEvent(admin, 'tienda_venta_pagada', {
    title: 'Venta web pagada',
    body: `${venta.codigo} · ${nombreDePila(venta.cliente_nombre)} · ${pesos(total)} con Mercado Pago${venta.entrega_tipo === 'envio' ? ' · con envío' : ''}. Ya se puede preparar.`,
    url: '/tienda',
  }).catch(() => {})
  await avisarCliente(admin, venta.id, 'pagado')
  return 'aplicado'
}

const ultimaConsulta = new Map<string, number>()

/**
 * Busca en MP los pagos aprobados de una venta pendiente y los aplica.
 * Respaldo por si el webhook no llegó. Nunca tira: si falla, solo loguea.
 */
export async function conciliarVenta(admin: TiendaDb, venta: TiendaVentaRow & { mp_preference_id?: string | null }): Promise<boolean> {
  if (!mpConfigurado() || !venta.mp_preference_id) return false
  if (venta.estado !== 'pendiente_pago' && !(venta.estado === 'cancelado' && venta.motivo_cancelacion === 'vencido')) return false
  // El ticket consulta cada 15 s: a MP se le pregunta como mucho cada 30 s por venta.
  const ahora = Date.now()
  if (ahora - (ultimaConsulta.get(venta.id) ?? 0) < 30_000) return false
  ultimaConsulta.set(venta.id, ahora)
  if (ultimaConsulta.size > 500) ultimaConsulta.clear()
  try {
    const pagos = await buscarPagos(venta.id)
    for (const p of pagos) {
      if (p.status !== 'approved') continue
      const r = await aplicarPago(admin, p)
      if (r === 'aplicado' || r === 'ya_aplicado') return true
    }
  } catch (err) {
    console.error(`[tienda] conciliar ${venta.codigo} con Mercado Pago: ${detalleError(err)}`)
  }
  return false
}
