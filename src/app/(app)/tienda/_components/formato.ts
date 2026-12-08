import { format, formatDistanceStrict } from 'date-fns'
import { es } from 'date-fns/locale/es'
import type { EstadoVenta } from '@/lib/tienda/tipos'

// ---------------------------------------------------------------------------
// Helpers de presentación de /tienda
// ---------------------------------------------------------------------------

/** 9500 → "$ 9.500" */
export function fmtPesos(n: number): string {
  return `$ ${n.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`
}

/** "lun 6 oct, 18:30" */
export function fmtFechaHora(iso: string): string {
  return format(new Date(iso), "EEE d MMM, HH:mm", { locale: es })
}

/** "hace 2 horas" / "en 5 horas" respecto de `ahora`. */
export function fmtRelativo(iso: string, ahora: number): string {
  return formatDistanceStrict(new Date(iso), new Date(ahora), { locale: es, addSuffix: true })
}

export const ESTADO_UI: Record<EstadoVenta, { label: string; color: string; bg: string }> = {
  pendiente_pago: { label: 'Por cobrar', color: '#d4943a', bg: '#fdf6ec' },
  pagado: { label: 'Pagado · para preparar', color: '#006d5a', bg: '#e8f5f1' },
  listo: { label: 'Listo para retirar', color: '#7a4fb0', bg: '#f3edfb' },
  en_camino: { label: 'En camino', color: '#2f6fb0', bg: '#eaf2fb' },
  retirado: { label: 'Entregado', color: '#a39e97', bg: '#f3efe9' },
  cancelado: { label: 'Cancelado', color: '#ea504c', bg: '#fef2f2' },
}

/**
 * Teléfono como lo escribió el cliente → número para wa.me (Argentina).
 * "381 555-1234" → "5493815551234"; "+54 9 381 555-1234" queda igual;
 * "0381 15-555-1234" → "5493815551234". Si no se puede deducir, null.
 */
export function telefonoParaWhatsApp(telefono: string): string | null {
  let d = telefono.replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  if (d.startsWith('54')) {
    d = d.slice(2)
    if (d.startsWith('9')) d = d.slice(1)
  }
  if (d.startsWith('0')) d = d.slice(1)
  // característica (2 a 4 dígitos) + 15 + número: se saca el 15
  if (d.length === 12) {
    for (const largo of [2, 3, 4]) {
      if (d.slice(largo, largo + 2) === '15') {
        d = d.slice(0, largo) + d.slice(largo + 2)
        break
      }
    }
  }
  return d.length === 10 ? `549${d}` : null
}

/** Link para escribirle al cliente por WhatsApp con el código del pedido. */
/** Mensaje para el cliente según en qué anda su pedido (el equipo lo puede editar antes de mandarlo). */
export function mensajeCliente(v: {
  cliente_nombre: string
  codigo: string
  estado: EstadoVenta
  entrega_tipo: 'retiro' | 'envio'
  seguimiento_url: string | null
}): { texto: string; accion: string } {
  const pila = v.cliente_nombre.trim().split(/\s+/)[0] ?? ''
  const hola = `¡Hola ${pila}! Te escribimos de La Vieja Escuela por tu pedido ${v.codigo} de la web.`
  switch (v.estado) {
    case 'pendiente_pago':
      return { texto: `${hola} Todavía lo vemos sin pagar: ¿te ayudamos con el pago?`, accion: 'Recordar el pago' }
    case 'pagado':
      return v.entrega_tipo === 'envio'
        ? { texto: `${hola} Ya recibimos el pago. Te avisamos cuando salga el envío.`, accion: 'Avisar que se pagó' }
        : { texto: `${hola} Ya recibimos el pago. Te avisamos cuando esté listo para retirar.`, accion: 'Avisar que se pagó' }
    case 'listo':
      return {
        texto: `${hola} ¡Ya está listo para retirar! Pasá cuando quieras con el código ${v.codigo}.`,
        accion: 'Avisar que está listo',
      }
    case 'en_camino':
      return {
        texto: `${hola} ¡Ya salió para tu casa!${v.seguimiento_url ? ` Lo podés seguir acá: ${v.seguimiento_url}` : ''}`,
        accion: 'Avisar que salió',
      }
    case 'retirado':
      return { texto: `${hola} ¡Gracias por tu compra! Si querés contarnos qué te pareció, te leemos.`, accion: 'Agradecer' }
    case 'cancelado':
      return { texto: `${hola} Figura cancelado. Si querés, lo armamos de nuevo.`, accion: 'Escribirle' }
  }
}

export function linkWhatsAppCliente(telefono: string, texto: string): string | null {
  const numero = telefonoParaWhatsApp(telefono)
  if (!numero) return null
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`
}

/** Texto para pegar en Uber Envíos (o mandarle al cadete). */
export function textoParaEnvio(v: {
  codigo: string
  cliente_nombre: string
  cliente_telefono: string
  entrega_direccion: string | null
  entrega_referencias: string | null
}): string {
  return [
    `Pedido ${v.codigo} · La Vieja Escuela`,
    `Recibe: ${v.cliente_nombre} · ${v.cliente_telefono}`,
    `Dirección: ${v.entrega_direccion ?? ''}`,
    v.entrega_referencias ? `Referencias: ${v.entrega_referencias}` : null,
  ]
    .filter(Boolean)
    .join('\n')
}

/** Link a Google Maps con la dirección (para ver dónde queda antes de pedir el envío). */
export function linkMapa(direccion: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${direccion}, Tucumán`)}`
}

/** tel: con solo dígitos y el + si lo tenía. */
export function linkTelefono(telefono: string): string {
  const t = telefono.trim()
  return `tel:${t.startsWith('+') ? '+' : ''}${t.replace(/\D/g, '')}`
}

/** Cantidad total de unidades (bolsas) de una venta. */
export function unidades(items: Array<{ cantidad: number }>): number {
  return items.reduce((acc, it) => acc + it.cantidad, 0)
}

/** "9.500" / "9500" / "9500,50" / "$ 9.500" → 9500 | 9500.5. null si no se entiende. */
export function parsePesos(v: string): number | null {
  let t = v.replace(/[$\s]/g, '')
  if (t === '') return 0
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '')
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? n : null
}
