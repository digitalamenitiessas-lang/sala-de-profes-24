'use client'

import { useState } from 'react'
import {
  Check, Clock, Loader2, MessageCircle, Package, Phone, StickyNote, X, Ban, AlertTriangle,
  Bike, Copy, MapPin, ExternalLink, BellRing, Printer, CalendarClock, Eye,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import type { VentaStaff } from '@/lib/tienda/tipos'
import {
  ESTADO_UI, fmtFechaHora, fmtPesos, fmtRelativo, linkMapa, linkTelefono, linkWhatsAppCliente, mensajeCliente, textoParaEnvio, unidades,
} from './formato'

// ---------------------------------------------------------------------------
// Tarjeta de una venta web, con las acciones que corresponden al rol.
// Confirmación inline en dos pasos (como en /pedidos/cuentas).
// ---------------------------------------------------------------------------

export type AccionVenta = 'pagado' | 'listo' | 'en_camino' | 'retirado' | 'cancelado'

type Props = {
  venta: VentaStaff
  /** socio o encargado: puede cobrar y cancelar */
  esManager: boolean
  ahora: number
  /** Devuelve true si salió bien (para cerrar la confirmación). */
  onAccion: (
    venta: VentaStaff,
    accion: AccionVenta,
    motivo: string | null,
    seguimientoUrl?: string | null,
  ) => Promise<boolean>
}

const SEIS_HORAS = 6 * 60 * 60 * 1000

/** Lo que dice ahora el ticket del cliente en la web (mismos títulos que la landing). */
function loQueVeElCliente(v: VentaStaff): { titulo: string; detalle: string } {
  const envio = v.entrega_tipo === 'envio'
  switch (v.estado) {
    case 'pendiente_pago':
      return {
        titulo: 'Los pasos para pagar',
        detalle: `Copiar el alias, transferir ${fmtPesos(v.total)} y mandar el comprobante. Le guardamos el pedido hasta el ${fmtFechaHora(v.vence_at)}.`,
      }
    case 'pagado':
      return envio
        ? { titulo: '«¡Listo, ya está pago!»', detalle: 'Estamos preparando tu envío. Cuando salga, ve el link para seguirlo.' }
        : { titulo: '«¡Ya está pago!»', detalle: `Lo estamos preparando. Cuando toques "Está listo" le avisamos${v.cliente_email ? ' (también por mail)' : ''}.` }
    case 'listo':
      return { titulo: '«¡Listo para retirar!»', detalle: `Con la dirección del local y el código ${v.codigo} para mostrar en la barra.` }
    case 'en_camino':
      return {
        titulo: '«¡Tu pedido está en camino!»',
        detalle: v.seguimiento_url ? 'Con el botón "Seguir el envío".' : 'Sin link de seguimiento: solo que tenga el teléfono a mano.',
      }
    case 'retirado':
      return { titulo: '«¡Presente! Que lo disfrutes.»', detalle: 'Con el botón para repetir el pedido.' }
    case 'cancelado':
      return v.motivo_cancelacion === 'vencido'
        ? { titulo: '«Este pedido venció»', detalle: 'La reserva venció sin que confirmáramos el pago.' }
        : { titulo: '«Este pedido se canceló»', detalle: 'Con el motivo, si lo cargaron.' }
  }
}

export function VentaCard({ venta, esManager, ahora, onAccion }: Props) {
  const [confirmando, setConfirmando] = useState<AccionVenta | null>(null)
  const [motivo, setMotivo] = useState('')
  const [seguimiento, setSeguimiento] = useState('')
  const [enviando, setEnviando] = useState(false)
  const conEnvio = venta.entrega_tipo === 'envio'

  const ui = ESTADO_UI[venta.estado]
  const bolsas = unidades(venta.items)
  const mensaje = mensajeCliente(venta)
  const wa = linkWhatsAppCliente(venta.cliente_telefono, mensaje.texto)

  const venceMs = new Date(venta.vence_at).getTime() - ahora
  const pendiente = venta.estado === 'pendiente_pago'
  const vencePronto = pendiente && venceMs < SEIS_HORAS
  const motivoObligatorio =
    confirmando === 'cancelado' && (venta.estado === 'pagado' || venta.estado === 'listo' || venta.estado === 'en_camino')
  // Cancelada sola por vencimiento: si el cliente había transferido a tiempo y el
  // comprobante se vio tarde, un encargado o un socio todavía la puede cobrar.
  const vencida = venta.estado === 'cancelado' && venta.motivo_cancelacion === 'vencido'

  async function confirmar() {
    if (!confirmando) return
    if (motivoObligatorio && motivo.trim().length < 3) return
    setEnviando(true)
    const ok = await onAccion(
      venta,
      confirmando,
      motivo.trim() || null,
      confirmando === 'en_camino' ? seguimiento.trim() || null : undefined,
    )
    setEnviando(false)
    if (ok) {
      setConfirmando(null)
      setMotivo('')
      setSeguimiento('')
    }
  }

  function abrir(accion: AccionVenta) {
    setMotivo('')
    setSeguimiento('')
    setConfirmando(accion)
  }

  async function copiarParaEnvio() {
    try {
      await navigator.clipboard.writeText(textoParaEnvio(venta))
      toast.success('Datos copiados: pegalos en Uber Envíos')
    } catch {
      toast.error('No se pudo copiar')
    }
  }

  const pregunta: Record<AccionVenta, string> = {
    pagado: vencida
      ? `Este pedido venció el ${fmtFechaHora(venta.vence_at)}. ¿Llegó el comprobante por el monto exacto (${fmtPesos(venta.total)})? Vuelve a "Para preparar" y el cliente lo ve pagado en su ticket.`
      : `¿Llegó el comprobante por el monto exacto (${fmtPesos(venta.total)})?`,
    listo: `¿Está armado y listo para que ${venta.cliente_nombre} lo retire? Le avisamos por mail${venta.cliente_email ? '' : ' (no dejó mail: mandale el WhatsApp)'} y lo ve en su ticket.`,
    en_camino: `¿Ya salió el envío a ${venta.entrega_direccion ?? 'la dirección del cliente'}? Si Uber te dio un link para seguirlo, pegalo: el cliente lo ve en su ticket.`,
    retirado: conEnvio
      ? `¿Le llegó el pedido a ${venta.cliente_nombre}?`
      : `¿Le entregaste ${bolsas === 1 ? 'el pedido' : `los ${bolsas} productos`} a ${venta.cliente_nombre}? Pedile el código ${venta.codigo}.`,
    cancelado:
      venta.estado === 'pagado' || venta.estado === 'listo' || venta.estado === 'en_camino'
        ? 'Esta venta ya está pagada: si la cancelás, hay que devolver la transferencia. ¿Por qué se cancela?'
        : '¿Cancelamos este pedido? El cliente lo va a ver cancelado en su ticket.',
  }

  return (
    <article
      aria-labelledby={`venta-${venta.id}`}
      className="overflow-hidden rounded-2xl bg-white ring-1 ring-[#ebe6df]"
    >
      {/* Encabezado: código, estado y total */}
      <div className="flex items-start gap-3 px-4 pt-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={`venta-${venta.id}`} className="font-mono text-sm font-bold tracking-tight text-[#3d2c24]">
              {venta.codigo}
            </h3>
            <span
              className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider"
              style={{ color: ui.color, backgroundColor: ui.bg }}
            >
              {ui.label}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[#a39e97]">
            {fmtFechaHora(venta.creado_at)} · {fmtRelativo(venta.creado_at, ahora)}
          </p>
        </div>
        <p className="shrink-0 font-display text-xl font-bold tabular-nums text-[#3d2c24]">{fmtPesos(venta.total)}</p>
      </div>

      {/* Qué ve el cliente en su ticket */}
      {(() => {
        const vista = loQueVeElCliente(venta)
        return (
          <p className="mx-4 mt-2 flex items-start gap-1.5 rounded-lg bg-[#faf8f5] px-2.5 py-1.5 text-[11px] text-[#7d6c64]">
            <Eye className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              <span className="font-semibold text-[#3d2c24]">El cliente ve en su ticket: {vista.titulo}</span> {vista.detalle}
            </span>
          </p>
        )
      })()}

      {/* Cliente */}
      <div className="mt-3 flex items-center gap-2 px-4">
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-[#3d2c24]">{venta.cliente_nombre}</p>
        <a
          href={linkTelefono(venta.cliente_telefono)}
          className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[#f3efe9] px-3 text-xs font-semibold text-[#3d2c24] active:scale-95"
          aria-label={`Llamar a ${venta.cliente_nombre} al ${venta.cliente_telefono}`}
        >
          <Phone className="size-3.5" aria-hidden />
          <span className="tabular-nums">{venta.cliente_telefono}</span>
        </a>
      </div>
      {wa && (
        <div className="mt-2 px-4">
          <a
            href={wa}
            target="_blank"
            rel="noopener noreferrer"
            title={mensaje.texto}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#e8f5f1] px-3 text-xs font-semibold text-[#006d5a] active:scale-95"
            aria-label={`WhatsApp a ${venta.cliente_nombre}: ${mensaje.accion} (abre el mensaje armado para revisarlo)`}
          >
            <MessageCircle className="size-4" aria-hidden />
            WhatsApp · {mensaje.accion}
          </a>
        </div>
      )}
      {venta.cliente_email && (
        <p className="mt-1 truncate px-4 text-[11px] text-[#a39e97]">{venta.cliente_email}</p>
      )}

      {/* Items */}
      <ul className="mx-4 mt-3 divide-y divide-[#f5f0ea] rounded-xl bg-[#faf8f5] px-3">
        {venta.items.map((it, i) => (
          <li key={i} className="flex items-start gap-2 py-2">
            <Package className="mt-0.5 size-3.5 shrink-0 text-[#a39e97]" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-[#3d2c24]">
                <span className="tabular-nums">{it.cantidad} ×</span> {it.nombre}
              </p>
              {it.detalle && <p className="text-[11px] font-semibold text-[#006d5a]">{it.detalle}</p>}
            </div>
            <span className="shrink-0 text-xs font-semibold tabular-nums text-[#3d2c24]">{fmtPesos(it.subtotal)}</span>
          </li>
        ))}
      </ul>

      {venta.descuento > 0 && (
        <p className="mx-4 mt-2 rounded-xl bg-[#fdf6ec] px-3 py-2 text-xs text-[#3d2c24]">
          Promo {venta.promo_nombre ?? ''}{venta.codigo_promo ? ` (código ${venta.codigo_promo})` : ''}: −{fmtPesos(venta.descuento)}
        </p>
      )}

      {venta.descuento_transferencia > 0 && (
        <p className="mx-4 mt-2 rounded-xl bg-[#e6f4ef] px-3 py-2 text-xs text-[#3d2c24]">
          Descuento por transferencia ({venta.descuento_transferencia_pct} %): −{fmtPesos(venta.descuento_transferencia)}
        </p>
      )}

      {conEnvio && (
        <div className="mx-4 mt-2 rounded-xl bg-[#eaf2fb] px-3 py-2 text-xs text-[#3d2c24]">
          <p className="flex items-start gap-1.5 font-semibold">
            <Bike className="mt-0.5 size-3.5 shrink-0 text-[#2f6fb0]" aria-hidden />
            <span className="min-w-0 break-words">Envío a {venta.entrega_direccion}</span>
          </p>
          {venta.entrega_referencias && (
            <p className="mt-0.5 pl-5 text-[11px] text-[#7d6c64]">{venta.entrega_referencias}</p>
          )}
          <p className="mt-0.5 pl-5 text-[11px] text-[#7d6c64]">
            Cobrado por el envío: {fmtPesos(venta.costo_envio)}
            {venta.entrega_distancia_km ? ` · ${venta.entrega_distancia_km.toLocaleString('es-AR')} km aprox.` : ''}
          </p>
          {(venta.estado === 'pagado' || venta.estado === 'en_camino') && (
            <div className="mt-2 flex flex-wrap gap-2 pl-5">
              <button
                type="button"
                onClick={() => void copiarParaEnvio()}
                className="flex h-9 items-center gap-1.5 rounded-lg bg-white px-2.5 text-[11px] font-semibold text-[#2f6fb0] ring-1 ring-[#2f6fb0]/30 active:scale-95"
              >
                <Copy className="size-3.5" aria-hidden />
                Copiar para Uber
              </button>
              {venta.entrega_direccion && (
                <a
                  href={linkMapa(venta.entrega_direccion)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex h-9 items-center gap-1.5 rounded-lg bg-white px-2.5 text-[11px] font-semibold text-[#2f6fb0] ring-1 ring-[#2f6fb0]/30 active:scale-95"
                >
                  <MapPin className="size-3.5" aria-hidden />
                  Ver en el mapa
                </a>
              )}
              {venta.seguimiento_url && (
                <a
                  href={venta.seguimiento_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex h-9 items-center gap-1.5 rounded-lg bg-white px-2.5 text-[11px] font-semibold text-[#2f6fb0] ring-1 ring-[#2f6fb0]/30 active:scale-95"
                >
                  <ExternalLink className="size-3.5" aria-hidden />
                  Seguimiento
                </a>
              )}
            </div>
          )}
        </div>
      )}

      {!conEnvio && venta.retiro_franja && (
        <p className="mx-4 mt-2 flex items-start gap-1.5 rounded-xl bg-[#f3edfb] px-3 py-2 text-xs font-semibold text-[#3d2c24]">
          <CalendarClock className="mt-0.5 size-3.5 shrink-0 text-[#7a4fb0]" aria-hidden />
          <span className="min-w-0 break-words">Pasa a retirar: {venta.retiro_franja}</span>
        </p>
      )}

      {venta.nota && (
        <p className="mx-4 mt-2 flex items-start gap-1.5 rounded-xl bg-[#fdf6ec] px-3 py-2 text-xs text-[#3d2c24]">
          <StickyNote className="mt-0.5 size-3.5 shrink-0 text-[#d4943a]" aria-hidden />
          <span className="min-w-0 break-words">{venta.nota}</span>
        </p>
      )}

      {/* Vencimiento y recorrido */}
      <div className="mt-2 space-y-1 px-4 text-[11px]">
        {pendiente && (
          <p
            className={cn(
              'flex items-center gap-1.5 font-semibold',
              vencePronto ? 'rounded-lg bg-[#fdf6ec] px-2 py-1 text-[#d4943a]' : 'text-[#a39e97]',
            )}
          >
            <Clock className="size-3.5" aria-hidden />
            {venceMs > 0
              ? `Vence ${fmtRelativo(venta.vence_at, ahora)} (${fmtFechaHora(venta.vence_at)})`
              : 'Vencido: se cancela solo en la próxima actualización'}
          </p>
        )}
        {venta.pagado_at && (
          <p className="text-[#a39e97]">
            Cobrado {fmtFechaHora(venta.pagado_at)}{venta.pago_metodo === 'mercadopago' ? ` con Mercado Pago${venta.mp_payment_id ? ` (operación ${venta.mp_payment_id})` : ''}` : venta.pagado_por_nombre ? ` por ${venta.pagado_por_nombre}` : ''}
          </p>
        )}
        {venta.listo_at && (
          <p className="text-[#a39e97]">
            Listo para retirar {fmtFechaHora(venta.listo_at)}{venta.listo_por_nombre ? ` · lo marcó ${venta.listo_por_nombre}` : ''}
          </p>
        )}
        {venta.enviado_at && (
          <p className="text-[#a39e97]">
            Salió el envío {fmtFechaHora(venta.enviado_at)}{venta.enviado_por_nombre ? ` · lo despachó ${venta.enviado_por_nombre}` : ''}
          </p>
        )}
        {venta.retirado_at && (
          <p className="text-[#a39e97]">
            Entregado {fmtFechaHora(venta.retirado_at)}{venta.retirado_por_nombre ? ` por ${venta.retirado_por_nombre}` : ''}
          </p>
        )}
        {venta.cancelado_at && (
          <p className="text-[#ea504c]">
            Cancelado {fmtFechaHora(venta.cancelado_at)}
            {venta.motivo_cancelacion === 'vencido'
              ? ' · venció sin pago'
              : `${venta.cancelado_por_nombre ? ` por ${venta.cancelado_por_nombre}` : ''}${venta.motivo_cancelacion ? ` · ${venta.motivo_cancelacion}` : ''}`}
          </p>
        )}
      </div>

      {/* Acciones */}
      <div className="mt-3 border-t border-[#f5f0ea] px-4 py-3">
        {confirmando ? (
          <div role="group" aria-label="Confirmar acción">
            <p className="text-xs font-semibold text-[#3d2c24]">{pregunta[confirmando]}</p>
            {confirmando === 'en_camino' && (
              <label className="mt-2 block">
                <span className="sr-only">Link de seguimiento</span>
                <input
                  type="url"
                  inputMode="url"
                  value={seguimiento}
                  onChange={(e) => setSeguimiento(e.target.value)}
                  maxLength={500}
                  placeholder="Link de seguimiento de Uber (opcional)"
                  className="h-11 w-full rounded-xl border border-[#ebe6df] bg-white px-3 text-sm text-[#3d2c24] placeholder:text-[#a39e97] focus:border-[#006d5a] focus:outline-none focus:ring-1 focus:ring-[#006d5a]"
                />
              </label>
            )}
            {confirmando === 'cancelado' && (
              <label className="mt-2 block">
                <span className="sr-only">Motivo de la cancelación</span>
                <input
                  type="text"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  maxLength={200}
                  placeholder={motivoObligatorio ? 'Motivo (obligatorio)' : 'Motivo (opcional)'}
                  className="h-11 w-full rounded-xl border border-[#ebe6df] bg-white px-3 text-sm text-[#3d2c24] placeholder:text-[#a39e97] focus:border-[#006d5a] focus:outline-none focus:ring-1 focus:ring-[#006d5a]"
                />
              </label>
            )}
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmando(null)}
                disabled={enviando}
                className="flex h-11 flex-1 items-center justify-center gap-1 rounded-xl bg-[#f3efe9] text-xs font-semibold text-[#7d6c64] active:scale-95 disabled:opacity-60"
              >
                <X className="size-3.5" aria-hidden />
                {confirmando === 'cancelado' ? 'Volver' : 'Cancelar'}
              </button>
              <button
                type="button"
                onClick={() => void confirmar()}
                disabled={enviando || (motivoObligatorio && motivo.trim().length < 3)}
                className="flex h-11 flex-1 items-center justify-center gap-1 rounded-xl bg-[#3d2c24] text-xs font-semibold text-white active:scale-95 disabled:opacity-40"
              >
                {enviando ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Check className="size-3.5" aria-hidden />}
                {confirmando === 'pagado'
                  ? 'Sí, llegó'
                  : confirmando === 'listo'
                    ? 'Sí, está listo'
                    : confirmando === 'en_camino'
                    ? 'Sí, salió'
                    : confirmando === 'retirado'
                      ? 'Sí, entregado'
                      : 'Cancelar venta'}
              </button>
            </div>
          </div>
        ) : venta.estado === 'pendiente_pago' ? (
          esManager ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => abrir('pagado')}
                className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#006d5a] text-xs font-semibold text-white active:scale-95"
              >
                <Check className="size-3.5" aria-hidden />
                Marcar pagado
              </button>
              <button
                type="button"
                onClick={() => abrir('cancelado')}
                className="flex h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-[#ea504c] ring-1 ring-[#ea504c]/30 active:scale-95"
              >
                <Ban className="size-3.5" aria-hidden />
                Cancelar
              </button>
            </div>
          ) : (
            <p className="flex items-center gap-1.5 text-[11px] text-[#7d6c64]">
              <AlertTriangle className="size-3.5 text-[#d4943a]" aria-hidden />
              Lo cobra un encargado o un socio cuando llegue el comprobante.
            </p>
          )
        ) : venta.estado === 'pagado' || venta.estado === 'listo' || venta.estado === 'en_camino' ? (
          <div className="flex items-center gap-2">
            {!conEnvio && venta.estado === 'pagado' ? (
              <button
                type="button"
                onClick={() => abrir('listo')}
                className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#7a4fb0] text-xs font-semibold text-white active:scale-95"
              >
                <BellRing className="size-3.5" aria-hidden />
                Está listo
              </button>
            ) : null}
            {conEnvio && venta.estado === 'pagado' ? (
              <button
                type="button"
                onClick={() => abrir('en_camino')}
                className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#2f6fb0] text-xs font-semibold text-white active:scale-95"
              >
                <Bike className="size-3.5" aria-hidden />
                Salió el envío
              </button>
            ) : (
              <button
                type="button"
                onClick={() => abrir('retirado')}
                className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#006d5a] text-xs font-semibold text-white active:scale-95"
              >
                <Package className="size-3.5" aria-hidden />
                {venta.estado === 'en_camino' ? 'Llegó' : 'Entregado'}
              </button>
            )}
            <a
              href={`/tienda/etiqueta/${venta.id}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Imprimir la etiqueta de ${venta.codigo}`}
              className="flex size-11 shrink-0 items-center justify-center rounded-xl text-[#7d6c64] ring-1 ring-[#ebe6df] active:scale-95"
            >
              <Printer className="size-4" aria-hidden />
            </a>
            {esManager && (
              <button
                type="button"
                onClick={() => abrir('cancelado')}
                className="flex h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-[#ea504c] ring-1 ring-[#ea504c]/30 active:scale-95"
              >
                <Ban className="size-3.5" aria-hidden />
                Cancelar
              </button>
            )}
          </div>
        ) : vencida && esManager ? (
          <button
            type="button"
            onClick={() => abrir('pagado')}
            className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-[#006d5a] ring-1 ring-[#006d5a]/30 active:scale-95"
          >
            <Check className="size-3.5" aria-hidden />
            Marcar pagado (llegó el comprobante)
          </button>
        ) : (
          <p className="text-[11px] text-[#a39e97]">
            {venta.estado === 'retirado' ? 'Venta cerrada.' : 'Venta cancelada.'}
          </p>
        )}
      </div>
    </article>
  )
}
