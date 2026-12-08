import { TELEFONO_REGEX, type CrearVentaBody, type Entrega, type ItemPedido } from './tipos'

// ---------------------------------------------------------------------------
// Validación del body de POST /api/tienda/publico/ventas
// ---------------------------------------------------------------------------
// Equivale a CrearVentaBodySchema del contrato (la landing usa zod; esta app
// no lo tiene, así que va a mano). Los errores traen `campo` con la misma ruta
// que daría zod ("items.0.cantidad", "cliente.telefono"), índices desde 0.
// La base vuelve a validar todo en tienda_crear_venta(): esto es la primera
// barrera y la que da mensajes claros.
// ---------------------------------------------------------------------------

export type ResultadoValidacion<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; campo?: string }

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Mismo criterio que la migración (^[^@\s]+@[^@\s]+\.[^@\s]+$)
const EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export const LIMITES_PEDIDO = {
  itemsMin: 1,
  itemsMax: 10,
  cantidadMin: 1,
  cantidadMax: 20,
  nombreMin: 2,
  nombreMax: 80,
  notaMax: 300,
  emailMax: 254,
  opcionesMax: 10,
} as const

function esObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function falla(error: string, campo?: string): { ok: false; error: string; campo?: string } {
  return campo ? { ok: false, error, campo } : { ok: false, error }
}

function validarItem(v: unknown, i: number): ResultadoValidacion<ItemPedido> {
  const base = `items.${i}`
  if (!esObjeto(v)) return falla('Hay un producto mal cargado en el pedido.', base)

  if (typeof v.producto_id !== 'string' || v.producto_id.trim().length === 0) {
    return falla('Falta el producto.', `${base}.producto_id`)
  }

  const cantidad = v.cantidad
  if (
    typeof cantidad !== 'number' ||
    !Number.isInteger(cantidad) ||
    cantidad < LIMITES_PEDIDO.cantidadMin ||
    cantidad > LIMITES_PEDIDO.cantidadMax
  ) {
    return falla(
      `La cantidad tiene que ser un número entero entre ${LIMITES_PEDIDO.cantidadMin} y ${LIMITES_PEDIDO.cantidadMax}.`,
      `${base}.cantidad`,
    )
  }

  // opciones: { [opcion.id]: valor.id }. Se acepta que falte (= sin opciones);
  // si el producto exige una, la base responde opcion_invalida con el campo exacto.
  const opciones: Record<string, string> = {}
  if (v.opciones !== undefined && v.opciones !== null) {
    if (!esObjeto(v.opciones)) return falla('Las opciones del producto llegaron mal armadas.', `${base}.opciones`)
    const entradas = Object.entries(v.opciones)
    if (entradas.length > LIMITES_PEDIDO.opcionesMax) {
      return falla('Demasiadas opciones para un producto.', `${base}.opciones`)
    }
    for (const [clave, valor] of entradas) {
      if (typeof valor !== 'string' || valor.length === 0 || valor.length > 60 || clave.length > 60) {
        return falla('Elegí una opción válida.', `${base}.opciones.${clave}`)
      }
      opciones[clave] = valor
    }
  }

  return { ok: true, data: { producto_id: v.producto_id.trim(), cantidad, opciones } }
}

export function validarCrearVenta(body: unknown): ResultadoValidacion<CrearVentaBody> {
  if (!esObjeto(body)) return falla('El pedido llegó vacío o mal armado.')

  // idempotency_key
  if (typeof body.idempotency_key !== 'string' || !UUID_REGEX.test(body.idempotency_key)) {
    return falla('Falta la clave del pedido.', 'idempotency_key')
  }

  // origen: el contrato v1 solo conoce "landing"
  if (body.origen !== undefined && body.origen !== 'landing') {
    return falla('Origen del pedido inválido.', 'origen')
  }

  // items
  if (!Array.isArray(body.items) || body.items.length < LIMITES_PEDIDO.itemsMin || body.items.length > LIMITES_PEDIDO.itemsMax) {
    return falla(
      `El pedido tiene que tener entre ${LIMITES_PEDIDO.itemsMin} y ${LIMITES_PEDIDO.itemsMax} productos.`,
      'items',
    )
  }
  const items: ItemPedido[] = []
  for (let i = 0; i < body.items.length; i++) {
    const r = validarItem(body.items[i], i)
    if (!r.ok) return r
    items.push(r.data)
  }

  // cliente
  const c = body.cliente
  if (!esObjeto(c)) return falla('Faltan tu nombre y tu teléfono.', 'cliente')

  const nombre = typeof c.nombre === 'string' ? c.nombre.trim().replace(/\s+/g, ' ') : ''
  if (nombre.length < LIMITES_PEDIDO.nombreMin) return falla('Escribí tu nombre', 'cliente.nombre')
  if (nombre.length > LIMITES_PEDIDO.nombreMax) {
    return falla(`El nombre puede tener hasta ${LIMITES_PEDIDO.nombreMax} letras.`, 'cliente.nombre')
  }

  const telefono = typeof c.telefono === 'string' ? c.telefono.trim() : ''
  const digitos = telefono.replace(/\D/g, '')
  if (!TELEFONO_REGEX.test(telefono) || digitos.length < 8 || digitos.length > 15) {
    return falla('Revisá el teléfono: solo números, con característica', 'cliente.telefono')
  }

  let email: string | null = null
  if (c.email !== undefined && c.email !== null) {
    if (typeof c.email !== 'string') return falla('Revisá el email', 'cliente.email')
    const e = c.email.trim()
    if (e.length > 0) {
      if (e.length > LIMITES_PEDIDO.emailMax || !EMAIL_REGEX.test(e)) return falla('Revisá el email', 'cliente.email')
      email = e
    }
  }

  // nota
  let nota: string | null = null
  if (body.nota !== undefined && body.nota !== null) {
    if (typeof body.nota !== 'string') return falla('La nota tiene que ser texto.', 'nota')
    const n = body.nota.trim()
    if (n.length > LIMITES_PEDIDO.notaMax) {
      return falla(`La nota puede tener hasta ${LIMITES_PEDIDO.notaMax} caracteres.`, 'nota')
    }
    nota = n.length > 0 ? n : null
  }

  // entrega (opcional): sin ella es retiro en el local
  let entrega: Entrega | undefined
  if (body.entrega !== undefined && body.entrega !== null) {
    const e = body.entrega
    if (!esObjeto(e)) return falla('Los datos de la entrega llegaron mal armados.', 'entrega')
    if (e.tipo !== 'retiro' && e.tipo !== 'envio') return falla('Elegí si lo retirás o te lo mandamos.', 'entrega.tipo')
    if (e.tipo === 'envio') {
      const direccion = typeof e.direccion === 'string' ? e.direccion.trim().replace(/\s+/g, ' ') : ''
      if (direccion.length < 5 || direccion.length > 200) {
        return falla('Escribí la dirección de entrega: calle, número y barrio.', 'entrega.direccion')
      }
      let referencias: string | null = null
      if (e.referencias !== undefined && e.referencias !== null) {
        if (typeof e.referencias !== 'string') return falla('Las referencias tienen que ser texto.', 'entrega.referencias')
        const r = e.referencias.trim()
        if (r.length > 200) return falla('Las referencias pueden tener hasta 200 caracteres.', 'entrega.referencias')
        referencias = r.length > 0 ? r : null
      }
      entrega = { tipo: 'envio', direccion, referencias }
    } else {
      entrega = { tipo: 'retiro', direccion: null, referencias: null }
    }
  }

  // código de descuento (opcional): letras, números y guiones
  let codigoPromo: string | null = null
  if (body.codigo_promo !== undefined && body.codigo_promo !== null) {
    if (typeof body.codigo_promo !== 'string') return falla('Revisá el código de descuento.', 'codigo_promo')
    const c = body.codigo_promo.trim().toUpperCase()
    if (c.length > 0) {
      if (!/^[A-Z0-9-]{3,30}$/.test(c)) return falla('Revisá el código de descuento.', 'codigo_promo')
      codigoPromo = c
    }
  }

  // franja de retiro (opcional): la ruta controla que el día y la franja existan
  let retiroFranja: { dia: string; franja: string } | null = null
  if (body.retiro_franja !== undefined && body.retiro_franja !== null) {
    const f = body.retiro_franja
    if (
      !esObjeto(f) ||
      typeof f.dia !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(f.dia) ||
      typeof f.franja !== 'string' ||
      f.franja.trim().length === 0 ||
      f.franja.length > 60
    ) {
      return falla('Elegí cuándo pasás a retirar.', 'retiro_franja')
    }
    retiroFranja = { dia: f.dia, franja: f.franja.trim() }
  }

  return {
    ok: true,
    data: {
      idempotency_key: body.idempotency_key.toLowerCase(),
      items,
      cliente: { nombre, telefono, email },
      nota,
      origen: 'landing',
      ...(entrega ? { entrega } : {}),
      ...(codigoPromo ? { codigo_promo: codigoPromo } : {}),
      ...(retiroFranja ? { retiro_franja: retiroFranja } : {}),
    },
  }
}

export function esUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_REGEX.test(v)
}
