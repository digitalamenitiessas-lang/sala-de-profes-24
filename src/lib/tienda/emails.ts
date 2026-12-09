import { Resend } from 'resend'
import { leerConfig } from './config'
import { SITIO_WEB as SITIO, sucursalLanding } from './web'
import type { TiendaDb } from './db'
import { detalleError } from './respuestas'
import { cargarVenta, nombreDePila, pesos, type VentaConItems } from './ventas'
import type { TiendaConfig } from './tipos'

// ---------------------------------------------------------------------------
// Tienda web — mails al cliente en cada cambio de estado (si dejó su email).
// Sin RESEND_API_KEY no se manda nada. Nunca corta el flujo: los errores se
// loguean sin datos del cliente.
// ---------------------------------------------------------------------------

export type EventoCliente = 'creada' | 'pagado' | 'listo' | 'en_camino' | 'cancelado'

function remitente(): string {
  const base = process.env.EMAIL_FROM ?? 'info@laviejaescuelabar.com.ar'
  const direccion = base.match(/<([^>]+)>/)?.[1] ?? base.trim()
  return `La Vieja Escuela <${direccion}>`
}

function linkTicket(codigo: string, token?: string): string {
  const base = `${SITIO}/pedido/${sucursalLanding()}/${encodeURIComponent(codigo)}`
  return token ? `${base}#t=${encodeURIComponent(token)}` : base
}

function esc(t: string): string {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function plantilla(titulo: string, cuerpo: string, boton?: { texto: string; url: string }): string {
  return `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:520px;margin:0 auto;background:#faf8f5;border-radius:16px;overflow:hidden;color:#3d2c24">
    <div style="background:#3d2c24;padding:18px 24px">
      <p style="color:#fff;margin:0;font-size:16px;font-weight:600">La Vieja Escuela</p>
    </div>
    <div style="padding:24px">
      <h1 style="margin:0 0 14px;font-size:20px">${titulo}</h1>
      ${cuerpo}
      ${
        boton
          ? `<p style="margin:22px 0 0"><a href="${esc(boton.url)}" style="display:inline-block;background:#3d2c24;color:#fff;text-decoration:none;padding:11px 20px;border-radius:10px;font-size:14px;font-weight:600">${boton.texto}</a></p>`
          : ''
      }
      <p style="margin:24px 0 0;font-size:12px;color:#8a817a">Te escribimos porque hiciste un pedido en laviejaescuelabar.com.ar. Si no fuiste vos, ignorá este mail.</p>
    </div>
  </div>`
}

function resumen({ venta, items }: VentaConItems): string {
  const filas = items
    .map(
      (it) =>
        `<tr><td style="padding:4px 0">${it.cantidad} × ${esc(it.nombre)}${it.detalle ? ` <span style="color:#8a817a">(${esc(it.detalle)})</span>` : ''}</td><td style="padding:4px 0;text-align:right">${pesos(Number(it.subtotal))}</td></tr>`,
    )
    .join('')
  const envio = Number(venta.costo_envio ?? 0)
  const descuento = Number(venta.descuento ?? 0)
  const descTransf = Number(venta.descuento_transferencia ?? 0)
  return `
    <table style="width:100%;border-collapse:collapse;font-size:14px;background:#fff;border-radius:10px;padding:8px 12px">
      ${filas}
      ${descuento > 0 ? `<tr><td style="padding:4px 0">Descuento</td><td style="text-align:right">− ${pesos(descuento)}</td></tr>` : ''}
      ${descTransf > 0 ? `<tr><td style="padding:4px 0">Descuento por transferencia (${venta.descuento_transferencia_pct ?? 0} %)</td><td style="text-align:right">− ${pesos(descTransf)}</td></tr>` : ''}
      ${envio > 0 ? `<tr><td style="padding:4px 0">Envío</td><td style="text-align:right">${pesos(envio)}</td></tr>` : ''}
      <tr><td style="padding:8px 0 4px;font-weight:700;border-top:1px solid #ebe6df">Total</td><td style="padding:8px 0 4px;text-align:right;font-weight:700;border-top:1px solid #ebe6df">${pesos(Number(venta.total))}</td></tr>
    </table>`
}

function datosPago(config: TiendaConfig, venta: VentaConItems['venta']): string {
  const p = config.pago
  const lineas = [
    p.alias ? `Alias: <strong>${esc(p.alias)}</strong>` : null,
    p.cbu ? `CBU/CVU: <strong>${esc(p.cbu)}</strong>` : null,
    p.titular ? `Titular: ${esc(p.titular)}` : null,
    p.banco ? `Banco: ${esc(p.banco)}` : null,
  ].filter(Boolean)
  if (lineas.length === 0) return ''
  const descTransf = Number(venta.descuento_transferencia ?? 0)
  const ahorro =
    descTransf > 0
      ? `<p style="margin:10px 0 0;font-size:14px;color:#006d5a"><strong>Pagando por transferencia ahorrás ${pesos(descTransf)}</strong> (${venta.descuento_transferencia_pct ?? 0} % menos en los productos).</p>`
      : ''
  return `<p style="margin:14px 0 6px;font-size:14px">Transferí <strong>${pesos(Number(venta.total))}</strong> a:</p><p style="margin:0;font-size:14px;line-height:1.6">${lineas.join('<br>')}</p>${ahorro}`
}

function armar(
  evento: EventoCliente,
  v: VentaConItems,
  config: TiendaConfig,
  token?: string,
): { asunto: string; html: string } {
  const { venta } = v
  const nombre = esc(nombreDePila(venta.cliente_nombre))
  const codigo = esc(venta.codigo)
  const envio = venta.entrega_tipo === 'envio'
  const ticket = { texto: 'Ver mi pedido', url: linkTicket(venta.codigo, token) }
  const dondeRetirar = config.retiro.direccion
    ? `<p style="margin:12px 0 0;font-size:14px">Retirás en <strong>${esc(config.retiro.direccion)}</strong>${config.retiro.horario ? ` (${esc(config.retiro.horario)})` : ''}.</p>`
    : ''
  const franja = venta.retiro_franja ? `<p style="margin:8px 0 0;font-size:14px">Dijiste que pasás: <strong>${esc(venta.retiro_franja)}</strong>.</p>` : ''

  switch (evento) {
    case 'creada': {
      const vence = new Date(venta.vence_at).toLocaleString('es-AR', {
        timeZone: 'America/Argentina/Buenos_Aires',
        weekday: 'long',
        day: 'numeric',
        month: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
      return {
        asunto: `Recibimos tu pedido ${venta.codigo}`,
        html: plantilla(
          `¡Gracias, ${nombre}! Recibimos tu pedido`,
          `<p style="margin:0 0 14px;font-size:14px">Pedido <strong>${codigo}</strong>. Lo reservamos hasta el ${esc(vence)}.</p>
           ${resumen(v)}
           ${datosPago(config, venta)}
           <p style="margin:12px 0 0;font-size:14px">Desde el link de abajo podés ver cómo va tu pedido.</p>
           ${envio ? '' : franja + dondeRetirar}`,
          ticket,
        ),
      }
    }
    case 'pagado':
      return {
        asunto: `Pago recibido · ${venta.codigo}`,
        html: plantilla(
          `Recibimos tu pago, ${nombre}`,
          `<p style="margin:0 0 14px;font-size:14px">Ya estamos preparando el pedido <strong>${codigo}</strong>. ${envio ? 'Te avisamos cuando salga.' : 'Te avisamos cuando esté listo para retirar.'}</p>${resumen(v)}`,
          ticket,
        ),
      }
    case 'listo':
      return {
        asunto: `Tu pedido ${venta.codigo} está listo para retirar`,
        html: plantilla(
          `¡Listo, ${nombre}! Ya podés pasar a buscarlo`,
          `<p style="margin:0;font-size:14px">Pedido <strong>${codigo}</strong>. Decí el código al llegar.</p>${franja}${dondeRetirar}`,
          ticket,
        ),
      }
    case 'en_camino':
      return {
        asunto: `Tu pedido ${venta.codigo} va en camino`,
        html: plantilla(
          `Tu pedido va en camino, ${nombre}`,
          `<p style="margin:0;font-size:14px">El pedido <strong>${codigo}</strong> salió del local.</p>`,
          venta.seguimiento_url ? { texto: 'Seguir el envío', url: venta.seguimiento_url } : ticket,
        ),
      }
    case 'cancelado':
      return {
        asunto: `Pedido ${venta.codigo} cancelado`,
        html: plantilla(
          `Cancelamos tu pedido ${codigo}`,
          `<p style="margin:0;font-size:14px">${
            venta.motivo_cancelacion === 'vencido'
              ? 'No nos llegó el pago a tiempo y la reserva venció.'
              : 'El pedido quedó cancelado.'
          } Si creés que es un error, escribinos${config.whatsapp ? ` por WhatsApp al +${esc(config.whatsapp)}` : ''}.</p>`,
          { texto: 'Hacer otro pedido', url: `${SITIO}/#cafe` },
        ),
      }
  }
}

/**
 * Manda el mail del evento si la venta tiene email. `token` solo existe al
 * crearla (después se guarda solo su hash): el link del primer mail abre el
 * ticket desde cualquier dispositivo.
 */
export async function avisarCliente(
  admin: TiendaDb,
  ventaId: string,
  evento: EventoCliente,
  opts: { token?: string } = {},
): Promise<void> {
  const key = process.env.RESEND_API_KEY
  if (!key) return
  try {
    const [v, config] = await Promise.all([cargarVenta(admin, { id: ventaId }), leerConfig(admin)])
    const email = v?.venta.cliente_email
    if (!v || !email) return
    const { asunto, html } = armar(evento, v, config, opts.token)
    const { error } = await new Resend(key).emails.send({ from: remitente(), to: [email], subject: asunto, html })
    if (error) console.error(`[tienda] mail ${evento} ${v.venta.codigo}: ${error.message}`)
  } catch (err) {
    console.error(`[tienda] mail ${evento}: ${detalleError(err)}`)
  }
}
