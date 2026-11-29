import type { SupabaseClient } from '@supabase/supabase-js'
import { fechaOperativa } from '@/lib/attendance/jornada'
import { esCostoConfiable } from '@/lib/costos/confiable'

// ---------------------------------------------------------------------------
// Chequeos automáticos de stock (pedido de Joaquín, 27/11/2026) — solo leen
// ---------------------------------------------------------------------------
// 1. Unidades en recetas: un ingrediente en kg o l con más de 2 por porción, o
//    uno en g o ml con menos de 0,5 (ej. 40 kg de panceta en un sándwich).
// 2. Stock imposible: insumos en negativo, o con más de 10 veces lo que se
//    compra por mes (los 500 kg de ketchup), o sin compras en 3 meses y con
//    una cantidad que no tiene sentido.
// 3. Diferencias de conteo: en la última semana, lo que se contó contra lo que
//    decía el sistema en ese momento, por insumo, en $ (solo con costo real,
//    lib/costos/confiable) y en %.
// Se muestran en el Centro de control (/control).
// ---------------------------------------------------------------------------

/** Más de esto por porción en kg o l es casi seguro un error de unidad */
const MAX_KG_POR_PORCION = 2
/** Menos de esto por porción en g o ml también */
const MIN_G_POR_PORCION = 0.5
/** Veces lo que se compra por mes que ya no tiene sentido */
const VECES_COMPRA_MES = 10
/** Sin compras en 3 meses: desde cuánto llama la atención */
const ABSURDO_KG_L = 100
const ABSURDO_UNIDADES = 1000
const DIAS_VARIANZA = 7

export type ChequeoReceta = {
  receta: string
  insumo: string
  cantidad: number
  unidad: string
  /** La receta viene de Fudo (se corrige allá y se vuelve a importar) */
  deFudo: boolean
  problema: 'muy_grande' | 'muy_chica'
}

export type ChequeoStock = {
  id: string
  nombre: string
  cantidad: number
  unidad: string
  /** Comprado por mes (promedio de los últimos 3 meses) */
  compraMes: number
  motivo: 'negativo' | 'muchas_veces_la_compra' | 'sin_compras'
  /** cantidad × costo, solo si el costo es real */
  valor: number | null
}

export type ChequeoVarianza = {
  id: string
  nombre: string
  unidad: string
  /** contado − sistema, sumado en la semana (negativo = faltó) */
  diferencia: number
  /** diferencia ÷ lo que decía el sistema */
  pct: number | null
  /** diferencia × costo; null si no hay costo real */
  valor: number | null
  conteos: number
  ultimo: string
}

export type ChequeosStock = {
  recetas: ChequeoReceta[]
  stock: ChequeoStock[]
  varianza: { desde: string; hasta: string; items: ChequeoVarianza[] }
}

const unidadDe = (u: string | null | undefined) => {
  const v = (u ?? '').trim().toLowerCase()
  if (['kg', 'kilo', 'kilos', 'kgs'].includes(v)) return 'kg'
  if (['l', 'lt', 'litro', 'litros'].includes(v)) return 'l'
  if (['g', 'gr', 'grs', 'gramos'].includes(v)) return 'g'
  if (['ml', 'cc'].includes(v)) return 'ml'
  return v || 'unidad'
}

type Respuesta<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>
async function todas<T>(q: (desde: number, hasta: number) => Respuesta<T>): Promise<T[]> {
  const out: T[] = []
  for (let a = 0; a < 50_000; a += 1000) {
    const { data, error } = await q(a, a + 999)
    if (error) throw new Error(error.message)
    out.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  return out
}

async function chequearRecetas(db: SupabaseClient): Promise<ChequeoReceta[]> {
  type Fila = {
    qty_per_portion: number | null
    ingredient_unit: string | null
    recipes: { name: string; is_active: boolean; fudo_synced_at: string | null } | null
    stock_items: { name: string; unit: string; is_active: boolean } | null
  }
  const filas = await todas<Fila>((a, b) => db.from('recipe_ingredients')
    .select('qty_per_portion, ingredient_unit, recipes(name, is_active, fudo_synced_at), stock_items(name, unit, is_active)')
    .order('id').range(a, b) as unknown as Respuesta<Fila>)
  const out: ChequeoReceta[] = []
  for (const f of filas) {
    if (!f.recipes?.is_active || !f.stock_items?.is_active) continue
    const q = Number(f.qty_per_portion ?? 0)
    if (!(q > 0)) continue
    const u = unidadDe(f.ingredient_unit ?? f.stock_items.unit)
    const problema = (u === 'kg' || u === 'l') && q > MAX_KG_POR_PORCION ? 'muy_grande'
      : (u === 'g' || u === 'ml') && q < MIN_G_POR_PORCION ? 'muy_chica' : null
    if (!problema) continue
    out.push({ receta: f.recipes.name, insumo: f.stock_items.name, cantidad: q, unidad: u, deFudo: !!f.recipes.fudo_synced_at, problema })
  }
  // Primero las de Fudo (descuentan stock de verdad), después las de la app
  return out.sort((x, y) => Number(y.deFudo) - Number(x.deFudo) || y.cantidad - x.cantidad)
}

async function chequearStock(db: SupabaseClient): Promise<ChequeoStock[]> {
  type Item = { id: string; name: string; unit: string; current_qty: number | null; cost_per_unit: number | null; cost_source?: string | null; is_produced: boolean | null }
  const leer = (sel: string) => db.from('stock_items').select(sel).eq('is_active', true).neq('fudo_skip', true) as unknown as PromiseLike<{ data: Item[] | null; error: { message: string } | null }>
  let res = await leer('id, name, unit, current_qty, cost_per_unit, cost_source, is_produced')
  // Sin la columna cost_source (migración vieja): sin costo real, sin valor en $
  if (res.error && /cost_source/.test(res.error.message)) res = await leer('id, name, unit, current_qty, cost_per_unit, is_produced')
  if (res.error) throw new Error(res.error.message)
  const items = res.data ?? []

  const desde = new Date(Date.now() - 90 * 86_400_000).toISOString()
  const recibos = await todas<{ stock_item_id: string | null; qty: number | null }>((a, b) => db.from('stock_receipts')
    .select('stock_item_id, qty').gte('received_at', desde).order('id').range(a, b) as unknown as Respuesta<{ stock_item_id: string | null; qty: number | null }>)
  const comprado = new Map<string, number>()
  for (const r of recibos) if (r.stock_item_id) comprado.set(r.stock_item_id, (comprado.get(r.stock_item_id) ?? 0) + Number(r.qty ?? 0))

  const out: ChequeoStock[] = []
  for (const it of items) {
    const qty = Number(it.current_qty ?? 0)
    const u = unidadDe(it.unit)
    const compraMes = (comprado.get(it.id) ?? 0) / 3
    let motivo: ChequeoStock['motivo'] | null = null
    if (qty < 0) motivo = 'negativo'
    // Mínimo para no marcar sueltos chicos (16 ramitos de menta, 16 latas)
    else if (!it.is_produced && compraMes > 0 && qty > VECES_COMPRA_MES * compraMes && qty > (u === 'unidad' ? 20 : 5)) motivo = 'muchas_veces_la_compra'
    else if (!it.is_produced && compraMes === 0 && (((u === 'kg' || u === 'l') && qty > ABSURDO_KG_L) || (u === 'unidad' && qty > ABSURDO_UNIDADES))) motivo = 'sin_compras'
    if (!motivo) continue
    const costoReal = esCostoConfiable(it.cost_source ?? null, it.cost_per_unit)
    out.push({
      id: it.id, nombre: it.name, cantidad: Math.round(qty * 100) / 100, unidad: it.unit,
      compraMes: Math.round(compraMes * 100) / 100, motivo,
      valor: costoReal ? Math.round(qty * Number(it.cost_per_unit)) : null,
    })
  }
  // Los más grandes en plata primero; sin costo real, por cantidad
  return out.sort((x, y) => Math.abs(y.valor ?? 0) - Math.abs(x.valor ?? 0) || Math.abs(y.cantidad) - Math.abs(x.cantidad))
}

async function chequearVarianza(db: SupabaseClient): Promise<ChequeosStock['varianza']> {
  const hasta = fechaOperativa()
  const desdeFecha = new Date(Date.parse(`${hasta}T12:00:00Z`) - (DIAS_VARIANZA - 1) * 86_400_000).toISOString().slice(0, 10)
  type Mov = {
    stock_item_id: string
    previous_qty: number | null
    new_qty: number | null
    created_at: string
    stock_items: { name: string; unit: string; cost_per_unit: number | null; cost_source?: string | null } | null
  }
  const consulta = (sel: string) => todas<Mov>((a, b) => db.from('stock_movements')
    .select(sel).eq('reason', 'physical_count').gte('created_at', `${desdeFecha}T06:00:00-03:00`)
    .order('created_at').range(a, b) as unknown as Respuesta<Mov>)
  let movs: Mov[]
  try {
    movs = await consulta('stock_item_id, previous_qty, new_qty, created_at, stock_items(name, unit, cost_per_unit, cost_source)')
  } catch (e) {
    if (!(e instanceof Error) || !/cost_source/.test(e.message)) throw e
    movs = await consulta('stock_item_id, previous_qty, new_qty, created_at, stock_items(name, unit, cost_per_unit)')
  }

  const por = new Map<string, ChequeoVarianza & { base: number; costo: number | null }>()
  for (const m of movs) {
    if (!m.stock_items) continue
    const antes = Number(m.previous_qty ?? 0)
    const dif = Number(m.new_qty ?? 0) - antes
    const costo = esCostoConfiable(m.stock_items.cost_source ?? null, m.stock_items.cost_per_unit) ? Number(m.stock_items.cost_per_unit) : null
    const v = por.get(m.stock_item_id) ?? {
      id: m.stock_item_id, nombre: m.stock_items.name, unidad: m.stock_items.unit,
      diferencia: 0, pct: null, valor: null, conteos: 0, ultimo: m.created_at, base: 0, costo,
    }
    v.diferencia += dif
    v.base += Math.max(0, antes)
    v.conteos++
    v.ultimo = m.created_at
    por.set(m.stock_item_id, v)
  }
  const items: ChequeoVarianza[] = [...por.values()]
    .filter((v) => Math.abs(v.diferencia) >= 0.005)
    .map(({ base, costo, ...v }) => ({
      ...v,
      diferencia: Math.round(v.diferencia * 1000) / 1000,
      pct: base > 0 ? v.diferencia / base : null,
      valor: costo != null ? Math.round(v.diferencia * costo) : null,
    }))
    // Primero lo que más plata mueve; sin costo real, por % de diferencia
    .sort((x, y) => Math.abs(y.valor ?? 0) - Math.abs(x.valor ?? 0) || Math.abs(y.pct ?? 0) - Math.abs(x.pct ?? 0))
  return { desde: desdeFecha, hasta, items }
}

export async function chequeosStock(db: SupabaseClient): Promise<ChequeosStock> {
  const [recetas, stock, varianza] = await Promise.all([chequearRecetas(db), chequearStock(db), chequearVarianza(db)])
  return { recetas, stock, varianza }
}
