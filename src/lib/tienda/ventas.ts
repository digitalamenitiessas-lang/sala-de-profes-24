import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { TiendaDb } from './db'
import { detalleError } from './respuestas'
import type {
  ItemVenta,
  TiendaConfig,
  TiendaVentaItemRow,
  TiendaVentaRow,
  VentaPublica,
  VentaStaff,
} from './tipos'

/** Igual que mpConfigurado() de mercadopago.ts (sin importarlo: evita el ciclo). */
function mpConfigurado(): boolean {
  const t = process.env.MP_ACCESS_TOKEN?.trim()
  return Boolean(t && t.length >= 20)
}

// ---------------------------------------------------------------------------
// Tienda web — ventas: tokens, lectura y mapeo a la forma del contrato
// ---------------------------------------------------------------------------

/* ------------------------------------------------------------------ */
/* Token del ticket                                                    */
/* ------------------------------------------------------------------ */

/**
 * Token que la landing guarda en el link del ticket (#t=...). Acá se guarda
 * solo su sha-256: con la base en la mano no se puede consultar un pedido.
 */
export function generarToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url') // 43 caracteres
  return { token, hash: hashToken(token) }
}

/** sha-256 en hex minúscula (lo que espera tienda_crear_venta). */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** Compara dos hashes hex de sha-256 en tiempo constante. */
export function hashesIguales(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex')
  const bb = Buffer.from(b, 'hex')
  if (ba.length !== 32 || bb.length !== 32) return false
  return timingSafeEqual(ba, bb)
}

/** Forma plausible de un token: base64url de 32 a 128 caracteres. */
export function tokenConForma(token: string | null): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(token)
}

/** Forma plausible de un código de venta: "WEB-SF-0042". */
export function codigoConForma(codigo: string): boolean {
  return /^[A-Z0-9-]{3,40}$/.test(codigo)
}

/* ------------------------------------------------------------------ */
/* Vencimiento perezoso                                                */
/* ------------------------------------------------------------------ */

/**
 * Pasa a 'cancelado' (motivo 'vencido') las pendientes que ya vencieron.
 * Se llama antes de leer, así no hace falta pg_cron (si está, mejor).
 * Si falla, no corta la lectura: solo se loguea.
 */
export async function vencerPendientes(admin: TiendaDb): Promise<void> {
  const { error } = await admin.rpc('tienda_vencer_pendientes')
  if (error) console.error('[tienda] tienda_vencer_pendientes falló:', detalleError(error))
}

/* ------------------------------------------------------------------ */
/* Lectura                                                             */
/* ------------------------------------------------------------------ */

// Todas las columnas (lee siempre el servidor con service_role). Con '*' las
// columnas de envío (20261207_tienda_envios.sql) llegan si existen y, si esa
// migración todavía no corrió, la lectura no falla.
export const COLUMNAS_VENTA = '*'

export const COLUMNAS_ITEM =
  'id, venta_id, producto_id, nombre, detalle, opciones, cantidad, precio_unitario, subtotal, created_at'

export type VentaConItems = { venta: TiendaVentaRow; items: TiendaVentaItemRow[] }

/**
 * Los items de una venta comparten created_at y no tienen columna de orden:
 * se ordenan por nombre y detalle para que la respuesta sea siempre la misma.
 */
function ordenarItems(items: TiendaVentaItemRow[]): TiendaVentaItemRow[] {
  return [...items].sort(
    (a, b) =>
      a.created_at.localeCompare(b.created_at) ||
      a.nombre.localeCompare(b.nombre, 'es') ||
      (a.detalle ?? '').localeCompare(b.detalle ?? '', 'es') ||
      a.id.localeCompare(b.id),
  )
}

export async function cargarItems(admin: TiendaDb, ventaIds: string[]): Promise<Map<string, TiendaVentaItemRow[]>> {
  const porVenta = new Map<string, TiendaVentaItemRow[]>()
  if (ventaIds.length === 0) return porVenta
  const { data, error } = await admin.from('tienda_venta_items').select(COLUMNAS_ITEM).in('venta_id', ventaIds)
  if (error) throw error
  for (const it of (data ?? []) as unknown as TiendaVentaItemRow[]) {
    const lista = porVenta.get(it.venta_id) ?? []
    lista.push(it)
    porVenta.set(it.venta_id, lista)
  }
  for (const [id, lista] of porVenta) porVenta.set(id, ordenarItems(lista))
  return porVenta
}

/** Carga una venta con sus items, por id o por código. null si no existe. */
export async function cargarVenta(
  admin: TiendaDb,
  por: { id: string } | { codigo: string },
): Promise<VentaConItems | null> {
  let q = admin.from('tienda_ventas').select(COLUMNAS_VENTA)
  q = 'id' in por ? q.eq('id', por.id) : q.eq('codigo', por.codigo)
  const { data, error } = await q.maybeSingle()
  if (error) throw error
  if (!data) return null
  const venta = data as unknown as TiendaVentaRow
  const items = await cargarItems(admin, [venta.id])
  return { venta, items: items.get(venta.id) ?? [] }
}

/* ------------------------------------------------------------------ */
/* Mapeos                                                              */
/* ------------------------------------------------------------------ */

/** "Juan Pérez" → "Juan" */
export function nombreDePila(nombre: string): string {
  return nombre.trim().split(/\s+/)[0] ?? nombre
}

function numero(v: number | string | undefined | null): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

function opcionesDe(v: unknown): Record<string, string> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {}
  const out: Record<string, string> = {}
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (typeof x === 'string') out[k] = x
  }
  return out
}

export function aItemVenta(it: TiendaVentaItemRow): ItemVenta {
  return {
    producto_id: it.producto_id,
    opciones: opcionesDe(it.opciones),
    nombre: it.nombre,
    detalle: it.detalle,
    cantidad: it.cantidad,
    precio_unitario: numero(it.precio_unitario),
    subtotal: numero(it.subtotal),
  }
}

/**
 * Venta para la landing. Nunca lleva teléfono, email, nota ni ids internos;
 * del nombre, solo el de pila. Pago, WhatsApp y retiro salen de la config
 * actual de la sucursal.
 */
export function aVentaPublica({ venta, items }: VentaConItems, config: TiendaConfig): VentaPublica {
  return {
    codigo: venta.codigo,
    estado: venta.estado,
    total: numero(venta.total),
    items: items.map(aItemVenta),
    cliente_nombre: nombreDePila(venta.cliente_nombre),
    creado_at: venta.created_at,
    pagado_at: venta.pagado_at,
    retirado_at: venta.retirado_at,
    cancelado_at: venta.cancelado_at,
    vence_at: venta.vence_at,
    pago: config.pago,
    whatsapp: config.whatsapp,
    retiro: config.retiro,
    entrega: {
      tipo: venta.entrega_tipo === 'envio' ? 'envio' : 'retiro',
      costo_envio: numero(venta.costo_envio),
      seguimiento_url: venta.seguimiento_url ?? null,
      enviado_at: venta.enviado_at ?? null,
    },
    descuento: numero(venta.descuento) > 0 ? { monto: numero(venta.descuento), promo: venta.promo_nombre ?? null } : null,
    pago_online: { mercadopago: mpConfigurado() },
    descuento_transferencia:
      numero(venta.descuento_transferencia) > 0
        ? { porcentaje: venta.descuento_transferencia_pct ?? 0, monto: numero(venta.descuento_transferencia) }
        : null,
    total_mercadopago: totalMercadoPago(venta),
    pago_metodo: venta.pago_metodo ?? null,
    retiro_franja: venta.retiro_franja ?? null,
    listo_at: venta.listo_at ?? null,
  }
}

/** Nombres "Nombre Apellido" de los perfiles que movieron las ventas. */
export async function nombresDePerfiles(admin: TiendaDb, ids: Array<string | null>): Promise<Map<string, string>> {
  const unicos = [...new Set(ids.filter((x): x is string => Boolean(x)))]
  const out = new Map<string, string>()
  if (unicos.length === 0) return out
  const { data } = await admin.from('profiles').select('id, first_name, last_name').in('id', unicos)
  for (const p of (data ?? []) as Array<{ id: string; first_name: string | null; last_name: string | null }>) {
    out.set(p.id, `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim() || 'Alguien del equipo')
  }
  return out
}

/** Venta para el equipo: con teléfono, email, nota y quién la movió. */
export function aVentaStaff(
  venta: TiendaVentaRow,
  items: TiendaVentaItemRow[],
  nombres: Map<string, string>,
): VentaStaff {
  const quien = (id: string | null) => (id ? nombres.get(id) ?? 'Alguien del equipo' : null)
  return {
    id: venta.id,
    codigo: venta.codigo,
    estado: venta.estado,
    cliente_nombre: venta.cliente_nombre,
    cliente_telefono: venta.cliente_telefono,
    cliente_email: venta.cliente_email,
    nota: venta.nota,
    total: numero(venta.total),
    items: items.map(aItemVenta),
    creado_at: venta.created_at,
    vence_at: venta.vence_at,
    pagado_at: venta.pagado_at,
    pagado_por_nombre: quien(venta.pagado_por),
    retirado_at: venta.retirado_at,
    retirado_por_nombre: quien(venta.retirado_por),
    cancelado_at: venta.cancelado_at,
    cancelado_por_nombre: venta.cancelado_por ? quien(venta.cancelado_por) : null,
    motivo_cancelacion: venta.motivo_cancelacion,
    entrega_tipo: venta.entrega_tipo === 'envio' ? 'envio' : 'retiro',
    entrega_direccion: venta.entrega_direccion ?? null,
    entrega_referencias: venta.entrega_referencias ?? null,
    costo_envio: numero(venta.costo_envio),
    seguimiento_url: venta.seguimiento_url ?? null,
    enviado_at: venta.enviado_at ?? null,
    enviado_por_nombre: quien(venta.enviado_por ?? null),
    descuento: numero(venta.descuento),
    promo_nombre: venta.promo_nombre ?? null,
    codigo_promo: venta.codigo_promo ?? null,
    descuento_transferencia: numero(venta.descuento_transferencia),
    descuento_transferencia_pct: venta.descuento_transferencia_pct ?? 0,
    pago_metodo: venta.pago_metodo ?? null,
    mp_payment_id: venta.mp_payment_id ?? null,
    retiro_franja: venta.retiro_franja ?? null,
    listo_at: venta.listo_at ?? null,
    listo_por_nombre: quien(venta.listo_por ?? null),
    entrega_distancia_km: venta.entrega_distancia_km == null ? null : numero(venta.entrega_distancia_km),
  }
}

/* ------------------------------------------------------------------ */
/* Descuento por transferencia                                         */
/* ------------------------------------------------------------------ */

/** Lo que cobra Mercado Pago: el total sin el descuento por transferencia. */
export function totalMercadoPago(venta: Pick<TiendaVentaRow, 'total' | 'descuento_transferencia'>): number {
  return Math.round((numero(venta.total) + numero(venta.descuento_transferencia)) * 100) / 100
}

/**
 * Pesos que se descuentan por pagar con transferencia: el porcentaje sobre los
 * productos (ya con la promo restada; el envío no se descuenta), redondeado a
 * pesos enteros.
 */
export function calcularDescuentoTransferencia(totalSinDescuento: number, costoEnvio: number, porcentaje: number): number {
  const base = Math.max(0, totalSinDescuento - Math.max(0, costoEnvio))
  if (porcentaje <= 0 || base <= 0) return 0
  return Math.min(base, Math.round((base * porcentaje) / 100))
}

/**
 * Aplica el descuento por transferencia a una venta recién creada. Idempotente:
 * solo toca la venta si sigue pendiente y sin descuento. Si falla, la venta
 * queda a precio de lista (se loguea y no se corta la compra).
 */
export async function aplicarDescuentoTransferencia(admin: TiendaDb, ventaId: string, porcentaje: number): Promise<void> {
  if (porcentaje <= 0) return
  const { data, error } = await admin
    .from('tienda_ventas')
    .select('total, costo_envio, descuento_transferencia, estado')
    .eq('id', ventaId)
    .maybeSingle()
  if (error || !data) {
    console.error('[tienda] descuento por transferencia: no se pudo leer la venta', error ? detalleError(error) : ventaId)
    return
  }
  const v = data as { total: number | string; costo_envio: number | string | null; descuento_transferencia: number | string | null; estado: string }
  if (v.estado !== 'pendiente_pago' || numero(v.descuento_transferencia) > 0) return
  const total = numero(v.total)
  const monto = calcularDescuentoTransferencia(total, numero(v.costo_envio), porcentaje)
  if (monto <= 0) return
  const { error: updErr } = await admin
    .from('tienda_ventas')
    .update({
      total: Math.round((total - monto) * 100) / 100,
      descuento_transferencia: monto,
      descuento_transferencia_pct: porcentaje,
    })
    .eq('id', ventaId)
    .eq('estado', 'pendiente_pago')
    .eq('descuento_transferencia', 0)
  if (updErr) console.error('[tienda] descuento por transferencia: no se pudo aplicar', detalleError(updErr))
}

/** "$ 9.500" para textos del servidor (push, auditoría). */
export function pesos(n: number): string {
  return `$ ${Math.round(n).toLocaleString('es-AR')}`
}
