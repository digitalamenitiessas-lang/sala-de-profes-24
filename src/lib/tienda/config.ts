import type { TiendaDb } from './db'
import type {
  ConfigPatchBody,
  DatosEnvio,
  DatosPago,
  DatosRetiro,
  HorarioVenta,
  Opcion,
  NuevoProductoBody,
  Producto,
  ProductoStaff,
  PromoBody,
  PromoPublica,
  PromoStaff,
  TiendaConfig,
  TiendaProductoRow,
  TiendaPromoRow,
  TipoPromo,
} from './tipos'
import { TIPOS_PROMO } from './tipos'

// ---------------------------------------------------------------------------
// Tienda web — configuración (app_settings 'tienda') y productos
// ---------------------------------------------------------------------------

export const SETTINGS_KEY = 'tienda'

/** Lo mismo que siembra la migración: arranca apagada. */
export const CONFIG_DEFAULT: TiendaConfig = {
  venta_habilitada: false,
  mensaje: null,
  pago: { alias: null, cbu: null, titular: null, banco: null, cuit: null },
  whatsapp: null,
  retiro: { direccion: null, horario: null, indicaciones: null, franjas: [], dias_franja: 1 },
  envio: { habilitado: false, costo: 0, zona: null, indicaciones: null, modo: 'fijo', costo_km: 0, radio_km: 0 },
  vencimiento_horas: 48,
  horario: { activo: false, dias: [0, 1, 2, 3, 4, 5, 6], desde: '09:00', hasta: '21:00' },
  descuento_transferencia: 0,
}

/** Tope del descuento por transferencia (%). */
export const DESCUENTO_TRANSFERENCIA_MAX = 50

/** Tope de pesos por km y de radio de envío. */
export const COSTO_KM_MAX = 50_000
export const RADIO_KM_MAX = 60
export const DIAS_FRANJA_MAX = 7
const HORA_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/

function numeroEn(v: unknown, min: number, max: number, def: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : def
}

function franjasDe(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  for (const x of v) {
    const t = texto(x, 60)
    if (t && !out.includes(t)) out.push(t)
    if (out.length >= 8) break
  }
  return out
}

function diasDe(v: unknown): number[] {
  if (!Array.isArray(v)) return [...CONFIG_DEFAULT.horario.dias]
  return [...new Set(v.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
}

function horarioDe(v: unknown): HorarioVenta {
  const h = esObjeto(v) ? v : {}
  return {
    activo: h.activo === true,
    dias: diasDe(h.dias),
    desde: typeof h.desde === 'string' && HORA_REGEX.test(h.desde) ? h.desde : CONFIG_DEFAULT.horario.desde,
    hasta: typeof h.hasta === 'string' && HORA_REGEX.test(h.hasta) ? h.hasta : CONFIG_DEFAULT.horario.hasta,
  }
}

const DIAS_NOMBRE = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

/** Día de la semana (0 = domingo) y minutos del día en hora argentina. */
export function ahoraArgentina(d = new Date()): { dia: number; minutos: number; fecha: string } {
  const ar = new Date(d.getTime() - 3 * 3600_000)
  return {
    dia: ar.getUTCDay(),
    minutos: ar.getUTCHours() * 60 + ar.getUTCMinutes(),
    fecha: ar.toISOString().slice(0, 10),
  }
}

function aMinutos(h: string): number {
  const [hh, mm] = h.split(':').map(Number)
  return hh * 60 + mm
}

/**
 * true si ahora la web toma pedidos según el horario. Sin horario activo, siempre.
 * Si `hasta` es menor que `desde`, el horario cruza la medianoche.
 */
export function dentroDeHorario(h: HorarioVenta, d = new Date()): boolean {
  if (!h.activo) return true
  const { dia, minutos } = ahoraArgentina(d)
  const desde = aMinutos(h.desde)
  const hasta = aMinutos(h.hasta)
  if (desde === hasta) return h.dias.includes(dia)
  if (desde < hasta) return h.dias.includes(dia) && minutos >= desde && minutos < hasta
  // Cruza la medianoche: la parte de después de las 0 corresponde al día anterior.
  if (minutos >= desde) return h.dias.includes(dia)
  if (minutos < hasta) return h.dias.includes((dia + 6) % 7)
  return false
}

const DIAS_CORTO = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']

export type DiaRetiro = { dia: string; etiqueta: string }

/** Días que se pueden elegir para retirar: hoy y los `dias_franja` siguientes. */
export function diasDeRetiro(retiro: TiendaConfig['retiro'], d = new Date()): DiaRetiro[] {
  if (retiro.franjas.length === 0) return []
  const out: DiaRetiro[] = []
  for (let i = 0; i <= retiro.dias_franja; i++) {
    const f = new Date(d.getTime() - 3 * 3600_000 + i * 86_400_000)
    const dia = f.toISOString().slice(0, 10)
    const fecha = `${DIAS_CORTO[f.getUTCDay()]} ${f.getUTCDate()}/${f.getUTCMonth() + 1}`
    out.push({ dia, etiqueta: i === 0 ? `Hoy (${fecha})` : i === 1 ? `Mañana (${fecha})` : fecha })
  }
  return out
}

/** "Mié 10/12 · Tarde (16 a 20)" o null si el día o la franja no se ofrecen. */
export function textoFranja(retiro: TiendaConfig['retiro'], elegida: { dia: string; franja: string }): string | null {
  if (!retiro.franjas.includes(elegida.franja)) return null
  const dia = diasDeRetiro(retiro).find((x) => x.dia === elegida.dia)
  return dia ? `${dia.etiqueta} · ${elegida.franja}` : null
}

/** "Tomamos pedidos de lunes a viernes de 09:00 a 21:00." */
export function textoHorario(h: HorarioVenta): string {
  const dias = h.dias.length === 7 ? 'todos los días' : h.dias.map((d) => DIAS_NOMBRE[d]).join(', ')
  return `Tomamos pedidos ${dias} de ${h.desde} a ${h.hasta}.`
}

/** Tope del costo de envío que se puede cargar en Ajustes. */
export const COSTO_ENVIO_MAX = 200_000

/** Tope de horas de reserva (el mismo que aplica tienda_crear_venta). */
export const VENCIMIENTO_MAX_HORAS = 720

const PREFIJO_REGEX = /^[A-Z0-9-]{2,12}$/

/**
 * Prefijo de los códigos de venta de esta sucursal: TIENDA_PREFIJO_CODIGO
 * (WEB-SF en Santa Fe, WEB-24 en la 24). Si falta o es inválido, 'WEB'.
 */
export function prefijoCodigo(): string {
  const p = process.env.TIENDA_PREFIJO_CODIGO?.trim().toUpperCase()
  return p && PREFIJO_REGEX.test(p) ? p : 'WEB'
}

/* ------------------------------------------------------------------ */
/* Lectura defensiva                                                   */
/* ------------------------------------------------------------------ */

function texto(v: unknown, max = 300): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t.length > 0 ? t.slice(0, max) : null
}

function esObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * Normaliza lo guardado en app_settings a la forma del contrato. Si alguien
 * editó el JSON a mano y dejó algo raro, se cae al default de ese campo en
 * lugar de mandarle a la landing algo que no valida.
 */
export function normalizarConfig(value: unknown): TiendaConfig {
  const v = esObjeto(value) ? value : {}
  const pago = esObjeto(v.pago) ? v.pago : {}
  const retiro = esObjeto(v.retiro) ? v.retiro : {}
  const envio = esObjeto(v.envio) ? v.envio : {}
  const costo = typeof envio.costo === 'number' && Number.isFinite(envio.costo) && envio.costo >= 0 ? envio.costo : 0
  const wa = typeof v.whatsapp === 'string' ? v.whatsapp.replace(/\D/g, '') : ''
  const horas = v.vencimiento_horas
  return {
    venta_habilitada: v.venta_habilitada === true,
    mensaje: texto(v.mensaje, 280),
    pago: {
      alias: texto(pago.alias, 40),
      cbu: texto(pago.cbu, 40),
      titular: texto(pago.titular, 120),
      banco: texto(pago.banco, 80),
      cuit: texto(pago.cuit, 20),
    },
    whatsapp: /^\d{10,15}$/.test(wa) ? wa : null,
    retiro: {
      direccion: texto(retiro.direccion, 200),
      horario: texto(retiro.horario, 200),
      indicaciones: texto(retiro.indicaciones, 300),
      franjas: franjasDe(retiro.franjas),
      dias_franja: Math.round(numeroEn(retiro.dias_franja, 0, DIAS_FRANJA_MAX, 1)),
    },
    envio: {
      habilitado: envio.habilitado === true,
      costo: Math.min(Math.round(costo * 100) / 100, COSTO_ENVIO_MAX),
      zona: texto(envio.zona, 200),
      indicaciones: texto(envio.indicaciones, 300),
      modo: envio.modo === 'distancia' ? 'distancia' : 'fijo',
      costo_km: numeroEn(envio.costo_km, 0, COSTO_KM_MAX, 0),
      radio_km: numeroEn(envio.radio_km, 0, RADIO_KM_MAX, 0),
    },
    horario: horarioDe(v.horario),
    vencimiento_horas:
      typeof horas === 'number' && Number.isInteger(horas) && horas > 0
        ? Math.min(horas, VENCIMIENTO_MAX_HORAS)
        : CONFIG_DEFAULT.vencimiento_horas,
    descuento_transferencia: Math.round(numeroEn(v.descuento_transferencia, 0, DESCUENTO_TRANSFERENCIA_MAX, 0)),
  }
}

export async function leerConfig(admin: TiendaDb): Promise<TiendaConfig> {
  const { data, error } = await admin.from('app_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle()
  if (error) throw error
  return normalizarConfig((data as { value?: unknown } | null)?.value)
}

/* ------------------------------------------------------------------ */
/* Productos                                                           */
/* ------------------------------------------------------------------ */

// '*': imagen_url y activo (20261208) llegan si existen. Lee siempre service_role.
export const COLUMNAS_PRODUCTO = '*'

/**
 * Opciones con la forma del contrato. Se descartan las mal armadas (sin id,
 * sin nombre o sin valores) para que la landing no rechace el catálogo entero.
 */
export function normalizarOpciones(v: unknown): Opcion[] {
  if (!Array.isArray(v)) return []
  const out: Opcion[] = []
  for (const o of v) {
    if (!esObjeto(o)) continue
    const id = texto(o.id, 60)
    const nombre = texto(o.nombre, 80)
    if (!id || !nombre || !Array.isArray(o.valores)) continue
    const valores = o.valores
      .filter(esObjeto)
      .map((x) => ({ id: texto(x.id, 60), nombre: texto(x.nombre, 120) }))
      .filter((x): x is { id: string; nombre: string } => Boolean(x.id && x.nombre))
    if (valores.length === 0) continue
    out.push({ id, nombre, requerida: o.requerida === true, valores })
  }
  return out
}

/**
 * true si normalizarOpciones no tiene que descartar ni recortar nada. tienda_crear_venta
 * valida contra el JSON crudo (ids exactos, todas las requeridas): si el catálogo
 * publicara la versión "limpia" de unas opciones mal cargadas, la landing mandaría
 * ids que la base rechaza (o no mostraría una requerida) y nadie podría comprar
 * ese producto. En ese caso el producto se publica como no disponible.
 */
export function opcionesCrudasValidas(v: unknown): boolean {
  if (!Array.isArray(v)) return false
  const exacto = (x: unknown, max: number) => typeof x === 'string' && texto(x, max) === x
  return v.every(
    (o) =>
      esObjeto(o) &&
      exacto(o.id, 60) &&
      texto(o.nombre, 80) !== null &&
      Array.isArray(o.valores) &&
      o.valores.length > 0 &&
      o.valores.every((x) => esObjeto(x) && exacto(x.id, 60) && texto(x.nombre, 120) !== null),
  )
}

function maxPorPedido(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? Math.min(v, 20) : 1
}

/** Producto para la landing: sin precio cargado (o con opciones mal cargadas) no está disponible. */
export function aProductoPublico(row: TiendaProductoRow): Producto {
  const precio = Number(row.precio)
  const precioOk = Number.isFinite(precio) && precio > 0
  return {
    id: row.id,
    slug: row.slug,
    nombre: row.nombre,
    descripcion: row.descripcion,
    presentacion: row.presentacion,
    precio: precioOk ? precio : 0,
    disponible: Boolean(row.disponible) && row.activo !== false && precioOk && opcionesCrudasValidas(row.opciones),
    opciones: normalizarOpciones(row.opciones),
    max_por_pedido: maxPorPedido(row.max_por_pedido),
    imagen_url: row.imagen_url ?? null,
  }
}

export function aProductoStaff(row: TiendaProductoRow): ProductoStaff {
  const precio = Number(row.precio)
  return {
    id: row.id,
    slug: row.slug,
    nombre: row.nombre,
    descripcion: row.descripcion,
    presentacion: row.presentacion,
    precio: Number.isFinite(precio) ? precio : 0,
    disponible: Boolean(row.disponible),
    max_por_pedido: maxPorPedido(row.max_por_pedido),
    orden: row.orden,
    imagen_url: row.imagen_url ?? null,
    activo: row.activo !== false,
    con_opciones: normalizarOpciones(row.opciones).length > 0,
    fudo_product_id: row.fudo_product_id ?? null,
    fudo: null,
  }
}

export async function leerProductos(admin: TiendaDb): Promise<TiendaProductoRow[]> {
  const { data, error } = await admin
    .from('tienda_productos')
    .select(COLUMNAS_PRODUCTO)
    .order('orden', { ascending: true })
    .order('nombre', { ascending: true })
  if (error) throw error
  return (data ?? []) as unknown as TiendaProductoRow[]
}

/* ------------------------------------------------------------------ */
/* Validación de los ajustes que manda el staff                        */
/* ------------------------------------------------------------------ */

type Fallo = { ok: false; error: string; campo: string }
type Ok<T> = { ok: true; data: T }

const ALIAS_REGEX = /^[A-Za-z0-9.-]{6,20}$/

/**
 * Campo de texto opcional del PATCH: undefined = no cambia; null o "" = se borra.
 * Devuelve el valor recortado o un fallo si es demasiado largo o no es texto.
 */
function textoOpcional(
  v: unknown,
  campo: string,
  max: number,
): { ok: true; cambia: false } | { ok: true; cambia: true; valor: string | null } | Fallo {
  if (v === undefined) return { ok: true, cambia: false }
  if (v === null) return { ok: true, cambia: true, valor: null }
  if (typeof v !== 'string') return { ok: false, error: 'Tiene que ser texto.', campo }
  const t = v.trim()
  if (t.length > max) return { ok: false, error: `Puede tener hasta ${max} caracteres.`, campo }
  return { ok: true, cambia: true, valor: t.length > 0 ? t : null }
}

/**
 * Aplica los cambios de `patch` sobre la config actual, validando cada campo.
 * Devuelve la config completa resultante (lista para guardar).
 */
export function aplicarPatchConfig(actual: TiendaConfig, patch: unknown): Ok<TiendaConfig> | Fallo {
  if (patch === undefined) return { ok: true, data: actual }
  if (!esObjeto(patch)) return { ok: false, error: 'Ajustes mal armados.', campo: 'config' }
  const p = patch as NonNullable<ConfigPatchBody['config']> & Record<string, unknown>
  const nueva: TiendaConfig = {
    ...actual,
    pago: { ...actual.pago },
    retiro: { ...actual.retiro },
    envio: { ...actual.envio },
    horario: { ...actual.horario },
  }

  if (p.venta_habilitada !== undefined) {
    if (typeof p.venta_habilitada !== 'boolean') {
      return { ok: false, error: 'Tiene que ser sí o no.', campo: 'config.venta_habilitada' }
    }
    nueva.venta_habilitada = p.venta_habilitada
  }

  const mensaje = textoOpcional(p.mensaje, 'config.mensaje', 280)
  if (!mensaje.ok) return mensaje
  if (mensaje.cambia) nueva.mensaje = mensaje.valor

  if (p.whatsapp !== undefined) {
    if (p.whatsapp === null || (typeof p.whatsapp === 'string' && p.whatsapp.trim() === '')) {
      nueva.whatsapp = null
    } else if (typeof p.whatsapp === 'string') {
      const wa = p.whatsapp.replace(/[\s()+-]/g, '')
      if (!/^\d{10,15}$/.test(wa)) {
        return {
          ok: false,
          error: 'El WhatsApp va con código de país y sin el 15, solo números: 549381XXXXXXX.',
          campo: 'config.whatsapp',
        }
      }
      nueva.whatsapp = wa
    } else {
      return { ok: false, error: 'Tiene que ser texto.', campo: 'config.whatsapp' }
    }
  }

  if (p.vencimiento_horas !== undefined) {
    const h = p.vencimiento_horas
    if (typeof h !== 'number' || !Number.isInteger(h) || h < 1 || h > VENCIMIENTO_MAX_HORAS) {
      return {
        ok: false,
        error: `Las horas de reserva van de 1 a ${VENCIMIENTO_MAX_HORAS}.`,
        campo: 'config.vencimiento_horas',
      }
    }
    nueva.vencimiento_horas = h
  }

  if (p.descuento_transferencia !== undefined) {
    const d = p.descuento_transferencia
    if (typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d > DESCUENTO_TRANSFERENCIA_MAX) {
      return {
        ok: false,
        error: `El descuento por transferencia va de 0 a ${DESCUENTO_TRANSFERENCIA_MAX} %.`,
        campo: 'config.descuento_transferencia',
      }
    }
    nueva.descuento_transferencia = d
  }

  if (p.pago !== undefined) {
    if (!esObjeto(p.pago)) return { ok: false, error: 'Datos de pago mal armados.', campo: 'config.pago' }
    const pago = p.pago as Partial<DatosPago>

    const alias = textoOpcional(pago.alias, 'config.pago.alias', 20)
    if (!alias.ok) return alias
    if (alias.cambia) {
      if (alias.valor !== null && !ALIAS_REGEX.test(alias.valor)) {
        return {
          ok: false,
          error: 'El alias tiene entre 6 y 20 caracteres: letras, números, puntos o guiones.',
          campo: 'config.pago.alias',
        }
      }
      nueva.pago.alias = alias.valor
    }

    const cbu = textoOpcional(pago.cbu, 'config.pago.cbu', 40)
    if (!cbu.ok) return cbu
    if (cbu.cambia) {
      const limpio = cbu.valor?.replace(/[\s-]/g, '') ?? null
      if (limpio !== null && !/^\d{22}$/.test(limpio)) {
        return { ok: false, error: 'El CBU/CVU tiene 22 números.', campo: 'config.pago.cbu' }
      }
      nueva.pago.cbu = limpio
    }

    const titular = textoOpcional(pago.titular, 'config.pago.titular', 120)
    if (!titular.ok) return titular
    if (titular.cambia) nueva.pago.titular = titular.valor

    const banco = textoOpcional(pago.banco, 'config.pago.banco', 80)
    if (!banco.ok) return banco
    if (banco.cambia) nueva.pago.banco = banco.valor

    const cuit = textoOpcional(pago.cuit, 'config.pago.cuit', 20)
    if (!cuit.ok) return cuit
    if (cuit.cambia) {
      if (cuit.valor !== null && cuit.valor.replace(/\D/g, '').length !== 11) {
        return { ok: false, error: 'El CUIT tiene 11 números (20-12345678-9).', campo: 'config.pago.cuit' }
      }
      nueva.pago.cuit = cuit.valor
    }
  }

  if (p.retiro !== undefined) {
    if (!esObjeto(p.retiro)) return { ok: false, error: 'Datos de retiro mal armados.', campo: 'config.retiro' }
    const retiro = p.retiro as Partial<DatosRetiro>
    const campos: Array<['direccion' | 'horario' | 'indicaciones', number]> = [
      ['direccion', 200],
      ['horario', 200],
      ['indicaciones', 300],
    ]
    for (const [k, max] of campos) {
      const r = textoOpcional(retiro[k], `config.retiro.${k}`, max)
      if (!r.ok) return r
      if (r.cambia) nueva.retiro[k] = r.valor
    }
    if (retiro.franjas !== undefined) {
      if (!Array.isArray(retiro.franjas) || retiro.franjas.some((f) => typeof f !== 'string' || f.trim().length > 60)) {
        return { ok: false, error: 'Cada franja es un texto de hasta 60 caracteres.', campo: 'config.retiro.franjas' }
      }
      if (retiro.franjas.length > 8) {
        return { ok: false, error: 'Hasta 8 franjas.', campo: 'config.retiro.franjas' }
      }
      nueva.retiro.franjas = franjasDe(retiro.franjas)
    }
    if (retiro.dias_franja !== undefined) {
      const d = retiro.dias_franja
      if (typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d > DIAS_FRANJA_MAX) {
        return { ok: false, error: `Los días para elegir van de 0 a ${DIAS_FRANJA_MAX}.`, campo: 'config.retiro.dias_franja' }
      }
      nueva.retiro.dias_franja = d
    }
  }

  if (p.envio !== undefined) {
    if (!esObjeto(p.envio)) return { ok: false, error: 'Datos de envío mal armados.', campo: 'config.envio' }
    const envio = p.envio as Partial<DatosEnvio>
    if (envio.habilitado !== undefined) {
      if (typeof envio.habilitado !== 'boolean') {
        return { ok: false, error: 'Tiene que ser sí o no.', campo: 'config.envio.habilitado' }
      }
      nueva.envio.habilitado = envio.habilitado
    }
    if (envio.costo !== undefined) {
      const c = envio.costo
      if (typeof c !== 'number' || !Number.isFinite(c) || c < 0 || c > COSTO_ENVIO_MAX) {
        return { ok: false, error: 'El costo de envío va de $ 0 a $ 200.000.', campo: 'config.envio.costo' }
      }
      nueva.envio.costo = Math.round(c * 100) / 100
    }
    const campos: Array<['zona' | 'indicaciones', number]> = [
      ['zona', 200],
      ['indicaciones', 300],
    ]
    for (const [k, max] of campos) {
      const r = textoOpcional(envio[k], `config.envio.${k}`, max)
      if (!r.ok) return r
      if (r.cambia) nueva.envio[k] = r.valor
    }
    if (envio.modo !== undefined) {
      if (envio.modo !== 'fijo' && envio.modo !== 'distancia') {
        return { ok: false, error: 'El costo es fijo o por distancia.', campo: 'config.envio.modo' }
      }
      nueva.envio.modo = envio.modo
    }
    if (envio.costo_km !== undefined) {
      const c = envio.costo_km
      if (typeof c !== 'number' || !Number.isFinite(c) || c < 0 || c > COSTO_KM_MAX) {
        return { ok: false, error: 'El costo por km va de $ 0 a $ 50.000.', campo: 'config.envio.costo_km' }
      }
      nueva.envio.costo_km = Math.round(c * 100) / 100
    }
    if (envio.radio_km !== undefined) {
      const r = envio.radio_km
      if (typeof r !== 'number' || !Number.isFinite(r) || r < 0 || r > RADIO_KM_MAX) {
        return { ok: false, error: `El radio va de 0 a ${RADIO_KM_MAX} km.`, campo: 'config.envio.radio_km' }
      }
      nueva.envio.radio_km = Math.round(r * 10) / 10
    }
    if (nueva.envio.habilitado && nueva.envio.modo === 'distancia') {
      if (!nueva.retiro.direccion) {
        return {
          ok: false,
          error: 'Para cobrar por distancia cargá la dirección del local (en Retiro): desde ahí se mide.',
          campo: 'config.envio.modo',
        }
      }
      if (nueva.envio.radio_km <= 0) {
        return { ok: false, error: 'Poné hasta cuántos km llegan los envíos.', campo: 'config.envio.radio_km' }
      }
    }
    if (nueva.envio.habilitado && !nueva.envio.zona) {
      return {
        ok: false,
        error: 'Contá hasta dónde llegan los envíos antes de activarlos.',
        campo: 'config.envio.zona',
      }
    }
  }

  if (p.horario !== undefined) {
    if (!esObjeto(p.horario)) return { ok: false, error: 'Horario mal armado.', campo: 'config.horario' }
    const h = p.horario as Partial<HorarioVenta>
    if (h.activo !== undefined) {
      if (typeof h.activo !== 'boolean') return { ok: false, error: 'Tiene que ser sí o no.', campo: 'config.horario.activo' }
      nueva.horario.activo = h.activo
    }
    if (h.dias !== undefined) {
      if (!Array.isArray(h.dias) || h.dias.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
        return { ok: false, error: 'Días mal elegidos.', campo: 'config.horario.dias' }
      }
      nueva.horario.dias = diasDe(h.dias)
    }
    for (const k of ['desde', 'hasta'] as const) {
      if (h[k] === undefined) continue
      if (typeof h[k] !== 'string' || !HORA_REGEX.test(h[k])) {
        return { ok: false, error: 'La hora va como 09:00.', campo: `config.horario.${k}` }
      }
      nueva.horario[k] = h[k]
    }
    if (nueva.horario.activo && nueva.horario.dias.length === 0) {
      return { ok: false, error: 'Elegí al menos un día.', campo: 'config.horario.dias' }
    }
  }

  // No se puede abrir la venta sin dónde cobrar ni dónde recibir el comprobante.
  if (nueva.venta_habilitada) {
    if (!nueva.pago.alias && !nueva.pago.cbu) {
      return {
        ok: false,
        error: 'Cargá el alias o el CBU antes de activar la venta web.',
        campo: 'config.pago.alias',
      }
    }
    if (!nueva.whatsapp) {
      return {
        ok: false,
        error: 'Cargá el WhatsApp donde llegan los comprobantes antes de activar la venta web.',
        campo: 'config.whatsapp',
      }
    }
  }

  return { ok: true, data: nueva }
}

/* ------------------------------------------------------------------ */
/* Datos de cobro: solo los cambia un socio                            */
/* ------------------------------------------------------------------ */
// A quién le transfiere el cliente y adónde manda el comprobante. Si un
// encargado los pudiera cambiar, podría poner su propia cuenta y quedarse con
// las transferencias. Por eso solo los cambia un socio activo (lo controla
// PATCH /api/tienda/config) y cada cambio queda en la auditoría.

export const MENSAJE_SOLO_SOCIO_COBRO = 'Solo un socio puede cambiar los datos de cobro'

export type CampoCobro =
  | 'pago.alias'
  | 'pago.cbu'
  | 'pago.titular'
  | 'pago.banco'
  | 'pago.cuit'
  | 'whatsapp'
  | 'descuento_transferencia'

const CAMPOS_COBRO: Record<CampoCobro, { etiqueta: string; leer: (c: TiendaConfig) => string | null }> = {
  'pago.alias': { etiqueta: 'alias', leer: (c) => c.pago.alias },
  'pago.cbu': { etiqueta: 'CBU', leer: (c) => c.pago.cbu },
  'pago.titular': { etiqueta: 'titular', leer: (c) => c.pago.titular },
  'pago.banco': { etiqueta: 'banco', leer: (c) => c.pago.banco },
  'pago.cuit': { etiqueta: 'CUIT', leer: (c) => c.pago.cuit },
  whatsapp: { etiqueta: 'WhatsApp', leer: (c) => c.whatsapp },
  descuento_transferencia: {
    etiqueta: 'descuento por transferencia',
    leer: (c) => `${c.descuento_transferencia} %`,
  },
}

/**
 * Datos de cobro que cambian entre `antes` y `despues`. Compara la config ya
 * normalizada (la que devuelve aplicarPatchConfig): reenviar los mismos valores
 * no cuenta como cambio.
 */
export function camposCobroCambiados(antes: TiendaConfig, despues: TiendaConfig): CampoCobro[] {
  return (Object.keys(CAMPOS_COBRO) as CampoCobro[]).filter(
    (k) => CAMPOS_COBRO[k].leer(antes) !== CAMPOS_COBRO[k].leer(despues),
  )
}

/** true si cambia algo que no es dato de cobro: venta, mensaje, retiro u horas de reserva. */
export function cambiaAlgoMasQueCobro(antes: TiendaConfig, despues: TiendaConfig): boolean {
  const sinCobro = (c: TiendaConfig) => JSON.stringify({ ...c, pago: null, whatsapp: null, descuento_transferencia: null })
  return sinCobro(antes) !== sinCobro(despues)
}

/** El CBU para la auditoría: solo los últimos 4 dígitos ("****1234"). */
export function enmascararCbu(cbu: string | null): string | null {
  if (!cbu) return null
  return `****${cbu.replace(/\D/g, '').slice(-4)}`
}

/** La config como se guarda en la auditoría: con el CBU enmascarado. */
export function configParaAuditoria(c: TiendaConfig): TiendaConfig {
  return { ...c, pago: { ...c.pago, cbu: enmascararCbu(c.pago.cbu) } }
}

/**
 * Descripción y metadata del cambio de datos de cobro para la auditoría. El
 * alias y el CBU (enmascarado) van siempre, viejos y nuevos; el resto de los
 * datos de cobro, solo si cambiaron.
 */
export function auditoriaCambioCobro(
  antes: TiendaConfig,
  despues: TiendaConfig,
  campos: CampoCobro[],
): { description: string; metadata: Record<string, unknown> } {
  const a = configParaAuditoria(antes)
  const d = configParaAuditoria(despues)
  const vacio = (v: string | null) => v ?? '(vacío)'
  const metadata: Record<string, unknown> = {
    campos,
    alias: { antes: a.pago.alias, despues: d.pago.alias },
    cbu: { antes: a.pago.cbu, despues: d.pago.cbu },
  }
  const partes: string[] = []
  for (const k of campos) {
    if (k === 'pago.alias') {
      partes.push(`alias ${vacio(a.pago.alias)} → ${vacio(d.pago.alias)}`)
    } else if (k === 'pago.cbu') {
      partes.push(`CBU ${vacio(a.pago.cbu)} → ${vacio(d.pago.cbu)}`)
    } else if (k === 'descuento_transferencia') {
      partes.push(`descuento por transferencia ${antes.descuento_transferencia} % → ${despues.descuento_transferencia} %`)
      metadata[k] = { antes: antes.descuento_transferencia, despues: despues.descuento_transferencia }
    } else {
      partes.push(CAMPOS_COBRO[k].etiqueta)
      metadata[k.replace('pago.', '')] = { antes: CAMPOS_COBRO[k].leer(antes), despues: CAMPOS_COBRO[k].leer(despues) }
    }
  }
  return { description: `Cambió los datos de cobro de la tienda web: ${partes.join(', ')}`, metadata }
}

export type CambioProducto = {
  id: string
  cambios: Partial<Pick<TiendaProductoRow, 'nombre' | 'descripcion' | 'presentacion' | 'disponible' | 'max_por_pedido'>> & {
    precio?: number
    activo?: boolean
    fudo_product_id?: string | null
  }
}

/**
 * Valida los cambios de productos. `actuales` sirve para chequear que existan y el precio final.
 * Devuelve solo lo que cambia de verdad: Ajustes manda todos los productos en cada
 * guardado, y lo que queda igual no se escribe ni se audita.
 */
export function validarPatchProductos(
  patch: unknown,
  actuales: TiendaProductoRow[],
): Ok<CambioProducto[]> | Fallo {
  if (patch === undefined) return { ok: true, data: [] }
  if (!Array.isArray(patch) || patch.length > 50) {
    return { ok: false, error: 'Productos mal armados.', campo: 'productos' }
  }
  const out: CambioProducto[] = []
  for (let i = 0; i < patch.length; i++) {
    const base = `productos.${i}`
    const p = patch[i]
    if (!esObjeto(p) || typeof p.id !== 'string') return { ok: false, error: 'Producto mal armado.', campo: base }
    const actual = actuales.find((a) => a.id === p.id)
    if (!actual) return { ok: false, error: 'Ese producto no existe.', campo: `${base}.id` }

    const cambios: CambioProducto['cambios'] = {}

    if (p.precio !== undefined) {
      const precio = p.precio
      if (typeof precio !== 'number' || !Number.isFinite(precio) || precio < 0 || precio > 10_000_000) {
        return { ok: false, error: 'Precio inválido.', campo: `${base}.precio` }
      }
      const redondeado = Math.round(precio * 100) / 100
      if (redondeado !== Number(actual.precio)) cambios.precio = redondeado
    }

    if (p.disponible !== undefined) {
      if (typeof p.disponible !== 'boolean') {
        return { ok: false, error: 'Tiene que ser sí o no.', campo: `${base}.disponible` }
      }
      if (p.disponible !== actual.disponible) cambios.disponible = p.disponible
    }

    if (p.nombre !== undefined) {
      const n = typeof p.nombre === 'string' ? p.nombre.trim() : ''
      if (n.length < 2 || n.length > 80) {
        return { ok: false, error: 'El nombre va de 2 a 80 caracteres.', campo: `${base}.nombre` }
      }
      if (n !== actual.nombre) cambios.nombre = n
    }

    const desc = textoOpcional(p.descripcion, `${base}.descripcion`, 300)
    if (!desc.ok) return desc
    if (desc.cambia && desc.valor !== actual.descripcion) cambios.descripcion = desc.valor

    const pres = textoOpcional(p.presentacion, `${base}.presentacion`, 40)
    if (!pres.ok) return pres
    if (pres.cambia && pres.valor !== actual.presentacion) cambios.presentacion = pres.valor

    if (p.activo !== undefined) {
      if (typeof p.activo !== 'boolean') return { ok: false, error: 'Tiene que ser sí o no.', campo: `${base}.activo` }
      if (p.activo !== (actual.activo !== false)) cambios.activo = p.activo
    }

    if (p.fudo_product_id !== undefined) {
      const f = p.fudo_product_id
      if (f !== null && (typeof f !== 'string' || !/^\d{1,12}$/.test(f))) {
        return { ok: false, error: 'Producto de Fudo inválido.', campo: `${base}.fudo_product_id` }
      }
      if (f !== (actual.fudo_product_id ?? null)) cambios.fudo_product_id = f
    }

    if (p.max_por_pedido !== undefined) {
      const m = p.max_por_pedido
      if (typeof m !== 'number' || !Number.isInteger(m) || m < 1 || m > 20) {
        return { ok: false, error: 'El máximo por pedido va de 1 a 20.', campo: `${base}.max_por_pedido` }
      }
      if (m !== actual.max_por_pedido) cambios.max_por_pedido = m
    }

    const precioFinal = cambios.precio ?? Number(actual.precio)
    const disponibleFinal = cambios.disponible ?? actual.disponible
    const conFudo = (cambios.fudo_product_id !== undefined ? cambios.fudo_product_id : actual.fudo_product_id) ?? null
    if (disponibleFinal && !(precioFinal > 0) && !conFudo) {
      return {
        ok: false,
        error: `Poné un precio a "${cambios.nombre ?? actual.nombre}" antes de marcarlo disponible.`,
        campo: `${base}.precio`,
      }
    }

    if (Object.keys(cambios).length > 0) out.push({ id: p.id, cambios })
  }
  return { ok: true, data: out }
}

/* ------------------------------------------------------------------ */
/* Productos nuevos                                                    */
/* ------------------------------------------------------------------ */

/** "Box Día del Padre" → "box-dia-del-padre" */
export function slugDe(nombre: string): string {
  return (
    nombre
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'producto'
  )
}

export function validarNuevoProducto(body: unknown): Ok<Required<NuevoProductoBody>> | Fallo {
  if (!esObjeto(body)) return { ok: false, error: 'Producto mal armado.', campo: 'producto' }
  const nombre = typeof body.nombre === 'string' ? body.nombre.trim().replace(/\s+/g, ' ') : ''
  if (nombre.length < 2 || nombre.length > 80) {
    return { ok: false, error: 'El nombre va de 2 a 80 caracteres.', campo: 'nombre' }
  }
  const desc = textoOpcional(body.descripcion, 'descripcion', 300)
  if (!desc.ok) return desc
  const pres = textoOpcional(body.presentacion, 'presentacion', 40)
  if (!pres.ok) return pres
  const precio = body.precio
  if (typeof precio !== 'number' || !Number.isFinite(precio) || precio < 0 || precio > 10_000_000) {
    return { ok: false, error: 'Precio inválido.', campo: 'precio' }
  }
  const max = body.max_por_pedido ?? 6
  if (typeof max !== 'number' || !Number.isInteger(max) || max < 1 || max > 20) {
    return { ok: false, error: 'El máximo por pedido va de 1 a 20.', campo: 'max_por_pedido' }
  }
  return {
    ok: true,
    data: {
      nombre,
      descripcion: desc.cambia ? desc.valor : null,
      presentacion: pres.cambia ? pres.valor : null,
      precio: Math.round(precio * 100) / 100,
      max_por_pedido: max,
    },
  }
}

/* ------------------------------------------------------------------ */
/* Promos                                                              */
/* ------------------------------------------------------------------ */

function vigente(p: TiendaPromoRow, ahora = Date.now()): boolean {
  return (
    p.activa &&
    (!p.desde || new Date(p.desde).getTime() <= ahora) &&
    (!p.hasta || new Date(p.hasta).getTime() > ahora) &&
    (p.usos_max === null || p.usos < p.usos_max)
  )
}

export async function leerPromos(admin: TiendaDb): Promise<TiendaPromoRow[]> {
  const { data, error } = await admin.from('tienda_promos').select('*').order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as unknown as TiendaPromoRow[]
}

/**
 * Promos para la web: las automáticas vigentes y si hay algún código vigente.
 * Si la tabla todavía no existe (falta la migración 20261208), sin promos.
 */
export async function promosParaCatalogo(admin: TiendaDb): Promise<{ promos: PromoPublica[]; acepta_codigos: boolean }> {
  let filas: TiendaPromoRow[]
  try {
    filas = await leerPromos(admin)
  } catch {
    return { promos: [], acepta_codigos: false }
  }
  const vig = filas.filter((p) => vigente(p))
  return {
    promos: vig
      .filter((p) => !p.codigo)
      .map((p) => ({
        id: p.id,
        nombre: p.nombre,
        descripcion: p.descripcion,
        tipo: p.tipo,
        valor: Number(p.valor) || 0,
        lleva: p.lleva,
        paga: p.paga,
        producto_id: p.producto_id,
        min_unidades: p.min_unidades,
        hasta: p.hasta,
      })),
    acepta_codigos: vig.some((p) => Boolean(p.codigo)),
  }
}

export function aPromoStaff(p: TiendaPromoRow, productos: Map<string, string>): PromoStaff {
  return {
    ...p,
    valor: Number(p.valor) || 0,
    producto_nombre: p.producto_id ? productos.get(p.producto_id) ?? 'Producto borrado' : null,
  }
}

const CODIGO_PROMO_REGEX = /^[A-Z0-9-]{3,30}$/

function fechaOpcional(v: unknown, campo: string): { ok: true; valor: string | null } | Fallo {
  if (v === null || v === undefined || v === '') return { ok: true, valor: null }
  if (typeof v !== 'string' || Number.isNaN(new Date(v).getTime())) {
    return { ok: false, error: 'Fecha inválida.', campo }
  }
  return { ok: true, valor: new Date(v).toISOString() }
}

/**
 * Valida una promo. `actual` = la promo que se edita (null si es nueva): se
 * combinan los cambios con lo que ya tenía y se valida el resultado completo.
 */
export function validarPromo(
  body: unknown,
  actual: TiendaPromoRow | null,
  productos: TiendaProductoRow[],
): Ok<Record<string, unknown>> | Fallo {
  if (!esObjeto(body)) return { ok: false, error: 'Promo mal armada.', campo: 'promo' }
  const b = body as PromoBody & Record<string, unknown>
  const out: Record<string, unknown> = {}
  const tiene = (k: keyof PromoBody) => b[k] !== undefined

  if (tiene('nombre') || !actual) {
    const n = typeof b.nombre === 'string' ? b.nombre.trim().replace(/\s+/g, ' ') : ''
    if (n.length < 2 || n.length > 80) return { ok: false, error: 'Poné un nombre (2 a 80 caracteres).', campo: 'nombre' }
    out.nombre = n
  }
  const desc = textoOpcional(b.descripcion, 'descripcion', 300)
  if (!desc.ok) return desc
  if (desc.cambia) out.descripcion = desc.valor

  if (tiene('tipo') || !actual) {
    if (!(TIPOS_PROMO as readonly string[]).includes(b.tipo as string)) {
      return { ok: false, error: 'Elegí el tipo de promo.', campo: 'tipo' }
    }
    out.tipo = b.tipo
  }
  const tipo = (out.tipo ?? actual?.tipo) as TipoPromo

  for (const k of ['valor'] as const) {
    if (tiene(k)) {
      const v = b[k]
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 10_000_000) {
        return { ok: false, error: 'Valor inválido.', campo: k }
      }
      out[k] = Math.round(v * 100) / 100
    }
  }
  for (const k of ['lleva', 'paga', 'usos_max'] as const) {
    if (tiene(k)) {
      const v = b[k]
      if (v === null) out[k] = null
      else if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 100_000) {
        return { ok: false, error: 'Tiene que ser un número entero.', campo: k }
      } else out[k] = v
    }
  }
  if (tiene('min_unidades')) {
    const v = b.min_unidades
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 50) {
      return { ok: false, error: 'El mínimo va de 1 a 50 unidades.', campo: 'min_unidades' }
    }
    out.min_unidades = v
  }
  if (tiene('producto_id')) {
    if (b.producto_id === null || b.producto_id === '') out.producto_id = null
    else if (typeof b.producto_id !== 'string' || !productos.some((p) => p.id === b.producto_id)) {
      return { ok: false, error: 'Ese producto no existe.', campo: 'producto_id' }
    } else out.producto_id = b.producto_id
  }
  if (tiene('codigo')) {
    const c = typeof b.codigo === 'string' ? b.codigo.trim().toUpperCase() : ''
    if (c === '') out.codigo = null
    else if (!CODIGO_PROMO_REGEX.test(c)) {
      return { ok: false, error: 'El código va de 3 a 30 letras, números o guiones (sin espacios).', campo: 'codigo' }
    } else out.codigo = c
  }
  for (const k of ['desde', 'hasta'] as const) {
    if (tiene(k)) {
      const f = fechaOpcional(b[k], k)
      if (!f.ok) return f
      out[k] = f.valor
    }
  }
  if (tiene('activa')) {
    if (typeof b.activa !== 'boolean') return { ok: false, error: 'Tiene que ser sí o no.', campo: 'activa' }
    out.activa = b.activa
  }

  // Validación del resultado completo
  const valor = (out.valor ?? (actual ? Number(actual.valor) : 0)) as number
  const lleva = (out.lleva !== undefined ? out.lleva : actual?.lleva ?? null) as number | null
  const paga = (out.paga !== undefined ? out.paga : actual?.paga ?? null) as number | null
  if (tipo === 'porcentaje' && !(valor > 0 && valor <= 100)) {
    return { ok: false, error: 'El porcentaje va de 1 a 100.', campo: 'valor' }
  }
  if (tipo === 'monto' && !(valor > 0)) return { ok: false, error: 'Poné cuántos pesos se descuentan.', campo: 'valor' }
  if (tipo === 'lleva_paga') {
    if (!lleva || !paga || lleva < 2 || lleva > 20 || paga < 1 || paga >= lleva) {
      return { ok: false, error: 'En "llevá y pagá", lo que se paga tiene que ser menos de lo que se lleva (ej.: 2x1).', campo: 'lleva' }
    }
  }
  const desde = (out.desde !== undefined ? out.desde : actual?.desde ?? null) as string | null
  const hasta = (out.hasta !== undefined ? out.hasta : actual?.hasta ?? null) as string | null
  if (desde && hasta && new Date(hasta) <= new Date(desde)) {
    return { ok: false, error: 'La fecha de fin tiene que ser después de la de inicio.', campo: 'hasta' }
  }
  return { ok: true, data: out }
}
