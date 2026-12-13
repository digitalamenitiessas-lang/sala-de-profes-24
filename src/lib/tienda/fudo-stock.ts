import { fudoHttp } from '@/lib/fudoClient'
import { writeFudoStockDelta } from '@/lib/fudo/stock-sync'
import { recordFudoIncident } from '@/lib/fudo/sync-events'
import { logAudit } from '@/lib/audit'
import { notifyEvent } from '@/lib/push/notify-event'
import type { TiendaDb } from './db'
import { detalleError } from './respuestas'
import type { TiendaProductoRow } from './tipos'

// ---------------------------------------------------------------------------
// Tienda web ↔ Fudo: un producto de la web puede estar vinculado a un producto
// de Fudo (tienda_productos.fudo_product_id). Entonces:
//   - el PRECIO de la web es el de Fudo (se copia a tienda_productos al leer
//     el catálogo, porque tienda_crear_venta_v2 calcula con el precio guardado);
//   - el STOCK es el de Fudo: sin stock, la web lo muestra agotado y no se
//     puede pedir más de lo que hay;
//   - cuando una venta se PAGA se descuenta en Fudo (delta: si Fudo vendió en
//     la barra mientras tanto, no se pisa) y si una venta pagada se CANCELA,
//     se devuelve.
// Fudo es la fuente de verdad. Si Fudo no responde, la web sigue con lo último
// guardado y el descuento fallido avisa al equipo para hacerlo a mano.
// ---------------------------------------------------------------------------

export type ProductoFudo = {
  id: string
  nombre: string
  precio: number
  /** null si Fudo no controla stock de este producto. */
  stock: number | null
  activo: boolean
}

const CACHE_MS = 60_000
const cache = new Map<string, { t: number; v: ProductoFudo }>()

function aProducto(id: string, a: Record<string, unknown> | undefined): ProductoFudo | null {
  if (!a) return null
  const precio = typeof a.price === 'number' && Number.isFinite(a.price) ? a.price : null
  if (precio === null) return null
  // Con control de stock pero sin stock cargado en Fudo cuenta como 0 (agotado),
  // para que la web nunca venda sin límite.
  const control = a.stockControl !== false
  const stock = !control ? null : typeof a.stock === 'number' && Number.isFinite(a.stock) ? a.stock : 0
  return { id, nombre: String(a.name ?? ''), precio, stock, activo: a.active !== false }
}

/** Producto de Fudo (cache de 1 minuto). null si Fudo no responde o no existe. */
export async function leerProductoFudo(id: string, { fresco = false } = {}): Promise<ProductoFudo | null> {
  const enCache = cache.get(id)
  if (!fresco && enCache && Date.now() - enCache.t < CACHE_MS) return enCache.v
  try {
    const res = await fudoHttp(`https://api.fu.do/v1alpha1/products/${encodeURIComponent(id)}`, {}, 8_000)
    if (!res.ok) return null
    const data = (await res.json()) as { data?: { attributes?: Record<string, unknown> } }
    const p = aProducto(id, data.data?.attributes)
    if (p) cache.set(id, { t: Date.now(), v: p })
    return p
  } catch (err) {
    console.error(`[tienda] no se pudo leer el producto ${id} de Fudo:`, detalleError(err))
    return enCache?.v ?? null
  }
}

/** Busca productos de Fudo por nombre o categoría (para vincular en Productos). */
export async function buscarProductosFudo(texto: string): Promise<ProductoFudo[]> {
  const { fudo } = await import('@/lib/fudoClient')
  const todos = await fudo.getProducts()
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const q = norm(texto.trim())
  return todos
    .filter((p) => p.active !== false && (!q || norm(p.name ?? '').includes(q)))
    .slice(0, 30)
    .map((p) => ({
      id: String(p.id),
      nombre: p.name,
      precio: p.price,
      stock: p.stockControl === false ? null : typeof p.stock === 'number' ? p.stock : 0,
      activo: p.active !== false,
    }))
}

/**
 * Pone al día precio y disponibilidad de los productos vinculados a Fudo.
 * Devuelve las filas con los valores de Fudo y, si cambió el precio, lo guarda
 * (la venta se calcula en la base con el precio guardado). Nunca tira error:
 * si Fudo no responde, quedan los valores guardados.
 */
export async function aplicarFudo(admin: TiendaDb, filas: TiendaProductoRow[]): Promise<TiendaProductoRow[]> {
  return Promise.all(
    filas.map(async (f) => {
      if (!f.fudo_product_id) return f
      const p = await leerProductoFudo(f.fudo_product_id)
      if (!p) return f
      const precioGuardado = f.precio == null ? null : Number(f.precio)
      if (precioGuardado !== p.precio) {
        const { error } = await admin.from('tienda_productos').update({ precio: p.precio }).eq('id', f.id)
        if (error) console.error('[tienda] no se pudo copiar el precio de Fudo:', detalleError(error))
      }
      const sinStock = p.stock !== null && p.stock < 1
      const tope = p.stock !== null ? Math.max(0, Math.floor(p.stock)) : null
      return {
        ...f,
        precio: p.precio,
        disponible: f.disponible && p.activo && !sinStock,
        max_por_pedido: tope !== null ? Math.min(f.max_por_pedido, tope) : f.max_por_pedido,
      }
    }),
  )
}

/**
 * Antes de crear la venta: que haya stock en Fudo para lo pedido. Devuelve el
 * mensaje para el cliente si no alcanza (null si está todo bien o si Fudo no
 * responde: en ese caso se deja pasar y el equipo lo ve al cobrar).
 */
export async function faltaStockFudo(
  admin: TiendaDb,
  items: Array<{ producto_id: string; cantidad: number }>,
): Promise<string | null> {
  const ids = [...new Set(items.map((i) => i.producto_id))]
  if (ids.length === 0) return null
  const { data } = await admin.from('tienda_productos').select('id, nombre, fudo_product_id').in('id', ids)
  for (const prod of (data ?? []) as Array<{ id: string; nombre: string; fudo_product_id: string | null }>) {
    if (!prod.fudo_product_id) continue
    const p = await leerProductoFudo(prod.fudo_product_id, { fresco: true })
    if (!p || p.stock === null) continue
    const pedido = items.filter((i) => i.producto_id === prod.id).reduce((a, i) => a + i.cantidad, 0)
    const hay = Math.max(0, Math.floor(p.stock))
    if (pedido > hay) {
      return hay === 0
        ? `Se nos terminó ${prod.nombre}. Probá más tarde o en la otra sucursal.`
        : `De ${prod.nombre} nos quedan ${hay}. Bajá la cantidad y volvé a intentar.`
    }
  }
  return null
}

/**
 * Mueve en Fudo el stock de una venta: 'descontar' al pagarse, 'devolver' si
 * se cancela ya pagada. Idempotente: cada movimiento se marca en la venta
 * (stock_descontado_at / stock_devuelto_at) antes de tocar Fudo, así dos avisos
 * del mismo pago no descuentan dos veces. Si Fudo falla, avisa al equipo.
 */
export async function moverStockVenta(admin: TiendaDb, ventaId: string, accion: 'descontar' | 'devolver'): Promise<void> {
  try {
    const ahora = new Date().toISOString()
    let marca = admin.from('tienda_ventas').update(
      accion === 'descontar' ? { stock_descontado_at: ahora } : { stock_devuelto_at: ahora },
    ).eq('id', ventaId)
    marca =
      accion === 'descontar'
        ? marca.is('stock_descontado_at', null)
        : marca.not('stock_descontado_at', 'is', null).is('stock_devuelto_at', null)
    const { data: tomada, error: marcaErr } = await marca.select('id, codigo').maybeSingle()
    if (marcaErr) throw marcaErr
    if (!tomada) return // ya se movió (o no había nada que devolver)
    const codigo = (tomada as { codigo: string }).codigo

    const { data: items, error: itemsErr } = await admin
      .from('tienda_venta_items')
      .select('producto_id, nombre, cantidad')
      .eq('venta_id', ventaId)
    if (itemsErr) throw itemsErr
    const porProducto = new Map<string, number>()
    for (const it of (items ?? []) as Array<{ producto_id: string | null; cantidad: number }>) {
      if (it.producto_id) porProducto.set(it.producto_id, (porProducto.get(it.producto_id) ?? 0) + Number(it.cantidad))
    }
    if (porProducto.size === 0) return
    const { data: prods } = await admin
      .from('tienda_productos')
      .select('id, nombre, fudo_product_id')
      .in('id', [...porProducto.keys()])

    for (const prod of (prods ?? []) as Array<{ id: string; nombre: string; fudo_product_id: string | null }>) {
      if (!prod.fudo_product_id) continue
      const cant = porProducto.get(prod.id) ?? 0
      if (cant <= 0) continue
      const delta = accion === 'descontar' ? -cant : cant
      const res = await writeFudoStockDelta({ fudoProductId: prod.fudo_product_id }, delta, {
        admin,
        operation: accion === 'descontar' ? 'tienda_web_venta' : 'tienda_web_cancelacion',
        entityType: 'tienda_venta',
        entityId: ventaId,
        reason: accion === 'descontar' ? 'manual_adjustment' : 'waste_return',
        note: `Tienda web ${codigo}: ${accion === 'descontar' ? 'vendido' : 'devuelto'} ${cant} × ${prod.nombre}`,
        idempotencyKey: `tienda:${ventaId}:${prod.id}:${accion}`,
      })
      cache.delete(prod.fudo_product_id)
      if (res.success) {
        void logAudit(admin, {
          userId: null,
          userName: 'Tienda web',
          action: accion === 'descontar' ? 'tienda_stock_fudo' : 'tienda_stock_fudo_devuelto',
          module: 'tienda',
          entityType: 'tienda_venta',
          entityId: ventaId,
          description: `${accion === 'descontar' ? 'Descontó' : 'Devolvió'} ${cant} × ${prod.nombre} en Fudo por la venta ${codigo} (quedan ${res.fudoAfter ?? '?'})`,
          metadata: { codigo, fudo_product_id: prod.fudo_product_id, delta, antes: res.fudoBefore ?? null, despues: res.fudoAfter ?? null },
        })
        continue
      }
      await recordFudoIncident(admin, {
        source: 'write_stock',
        code: 'tienda_web_stock_fallo',
        severity: 'high',
        entityType: 'tienda_venta',
        entityId: ventaId,
        fudoType: 'product',
        fudoId: prod.fudo_product_id,
        title: `No se pudo ${accion} en Fudo el stock de la venta web ${codigo}`,
        detail: res.error ?? 'Fudo no aceptó el movimiento',
        payload: { delta },
      }).catch(() => null)
      await notifyEvent(admin, 'tienda_venta_pagada', {
        title: 'Revisar stock en Fudo',
        body: `No se pudo ${accion === 'descontar' ? 'descontar' : 'devolver'} ${cant} × ${prod.nombre} en Fudo (venta ${codigo}). Hacelo a mano en Fudo.`,
        url: '/tienda',
      }).catch(() => {})
    }
  } catch (err) {
    console.error(`[tienda] stock Fudo (${accion}) venta ${ventaId}:`, detalleError(err))
  }
}
