'use client'

// ---------------------------------------------------------------------------
// "Lista para vender": de un vistazo, qué tiene la tienda y qué le falta para
// que la web venda (cobro, contacto, productos con precio y stock de Fudo).
// Cada punto que falta lleva directo a donde se arregla.
// ---------------------------------------------------------------------------

import useSWR from 'swr'
import { CheckCircle2, AlertTriangle, XCircle, ChevronRight } from 'lucide-react'
import { apiFetcher } from '@/lib/swr/fetchers'
import { cn } from '@/lib/utils'
import type { RespuestaConfigStaff } from '@/lib/tienda/tipos'

type Destino = 'productos' | 'ajustes'
type Punto = { nivel: 'ok' | 'aviso' | 'falta'; titulo: string; detalle: string; ir?: Destino }

function puntos(d: RespuestaConfigStaff): Punto[] {
  const { config, web, productos, mercadopago } = d
  const enVenta = productos.filter((p) => p.activo && p.disponible && p.precio > 0)
  const sinVincular = productos.filter((p) => p.activo && !p.fudo_product_id)
  const agotadosFudo = productos.filter((p) => p.activo && p.fudo && p.fudo.stock !== null && p.fudo.stock < 1)
  const transferencia = Boolean(config.pago.alias || config.pago.cbu)
  return [
    transferencia
      ? { nivel: 'ok', titulo: 'Cobro por transferencia', detalle: `Alias ${config.pago.alias ?? config.pago.cbu}${config.descuento_transferencia > 0 ? ` · ${config.descuento_transferencia} % off` : ''}` }
      : { nivel: 'falta', titulo: 'Cobro por transferencia', detalle: 'Falta el alias o el CBU.', ir: 'ajustes' },
    mercadopago.configurado
      ? { nivel: 'ok', titulo: 'Mercado Pago', detalle: mercadopago.prueba ? 'Conectado en modo prueba.' : 'Conectado.' }
      : { nivel: 'aviso', titulo: 'Mercado Pago', detalle: 'Sin conectar: solo se cobra por transferencia.' },
    config.whatsapp
      ? { nivel: 'ok', titulo: 'WhatsApp para comprobantes', detalle: `+${config.whatsapp}` }
      : { nivel: 'falta', titulo: 'WhatsApp para comprobantes', detalle: 'Falta el número donde mandan el comprobante.', ir: 'ajustes' },
    enVenta.length > 0
      ? { nivel: 'ok', titulo: 'Productos a la venta', detalle: enVenta.map((p) => p.nombre).join(', ') }
      : { nivel: 'falta', titulo: 'Productos a la venta', detalle: 'Ninguno tiene precio y stock.', ir: 'productos' },
    agotadosFudo.length > 0
      ? { nivel: 'aviso', titulo: 'Stock en Fudo', detalle: `Sin stock en Fudo: ${agotadosFudo.map((p) => p.nombre).join(', ')}. Cargalo en Fudo y la web lo toma sola.` }
      : sinVincular.length > 0
        ? { nivel: 'aviso', titulo: 'Stock en Fudo', detalle: `Sin vincular a Fudo (precio y stock a mano): ${sinVincular.map((p) => p.nombre).join(', ')}.`, ir: 'productos' }
        : { nivel: 'ok', titulo: 'Stock en Fudo', detalle: 'Todos los productos toman precio y stock de Fudo.' },
    web.estado === 'abierta'
      ? { nivel: 'ok', titulo: 'Venta web', detalle: 'Activa: los clientes pueden comprar.' }
      : web.estado === 'fuera_de_horario'
        ? { nivel: 'aviso', titulo: 'Venta web', detalle: 'Activa, pero ahora está fuera de horario.', ir: 'ajustes' }
        : { nivel: 'falta', titulo: 'Venta web', detalle: 'Apagada: tocá "Activar" arriba cuando esté todo.' },
  ]
}

const ICONO = {
  ok: { Icono: CheckCircle2, color: 'text-[#006d5a]' },
  aviso: { Icono: AlertTriangle, color: 'text-[#d4943a]' },
  falta: { Icono: XCircle, color: 'text-[#c2413d]' },
} as const

export function ListaParaVender({ onIr }: { onIr: (d: Destino) => void }) {
  const { data } = useSWR<RespuestaConfigStaff>('/api/tienda/config', apiFetcher, { revalidateOnFocus: false })
  if (!data) return null
  const lista = puntos(data)
  const faltan = lista.filter((p) => p.nivel === 'falta').length
  return (
    <section aria-labelledby="lista-vender" className="rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 id="lista-vender" className="text-sm font-bold text-[#3d2c24]">Lista para vender</h2>
        <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', faltan ? 'bg-[#fef2f2] text-[#c2413d]' : 'bg-[#e8f5f1] text-[#006d5a]')}>
          {faltan ? `Faltan ${faltan}` : 'Todo listo'}
        </span>
      </div>
      <ul className="divide-y divide-[#f2efeb]">
        {lista.map((p) => {
          const { Icono, color } = ICONO[p.nivel]
          const contenido = (
            <>
              <Icono className={cn('mt-0.5 size-4 shrink-0', color)} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold text-[#3d2c24]">{p.titulo}</span>
                <span className="block text-[11px] text-[#7d6c64]">{p.detalle}</span>
              </span>
              {p.ir && <ChevronRight className="mt-0.5 size-4 shrink-0 text-[#a39e97]" aria-hidden />}
            </>
          )
          return (
            <li key={p.titulo}>
              {p.ir ? (
                <button type="button" onClick={() => onIr(p.ir!)} className="flex min-h-11 w-full items-start gap-2 py-2 text-left">
                  {contenido}
                </button>
              ) : (
                <div className="flex min-h-11 items-start gap-2 py-2">{contenido}</div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
