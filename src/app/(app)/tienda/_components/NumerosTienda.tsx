'use client'

import useSWR from 'swr'
import { apiFetcher } from '@/lib/swr/fetchers'
import { LoadingState } from '@/components/ui/LoadingState'
import { fmtPesos } from './formato'

// ---------------------------------------------------------------------------
// Números de la tienda web en los últimos 7 días.
// ---------------------------------------------------------------------------

type Numeros = {
  pedidos: number
  cobradas: number
  cobrado: number
  ticket_promedio: number
  caidas: number
  con_mp: number
  con_envio: number
  mas_pedidos: Array<{ nombre: string; cantidad: number }>
  por_dia: Array<{ dia: string; pedidos: number; cobrado: number }>
}

const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']

export function NumerosTienda() {
  const { data, error } = useSWR<Numeros>('/api/tienda/numeros', apiFetcher)
  if (error) return <p className="px-1 text-xs text-[#ea504c]">No se pudieron calcular los números.</p>
  if (!data) return <LoadingState message="Sumando la semana..." />

  const max = Math.max(1, ...data.por_dia.map((d) => d.cobrado))
  const tarjetas = [
    { label: 'Cobrado', valor: fmtPesos(data.cobrado) },
    { label: 'Pedidos cobrados', valor: `${data.cobradas} de ${data.pedidos}` },
    { label: 'Ticket promedio', valor: fmtPesos(data.ticket_promedio) },
    { label: 'Se cayeron', valor: String(data.caidas) },
  ]

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        {tarjetas.map((t) => (
          <div key={t.label} className="rounded-2xl bg-white px-3 py-2.5 ring-1 ring-[#ebe6df]">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#a39e97]">{t.label}</p>
            <p className="mt-0.5 font-display text-lg font-bold tabular-nums text-[#3d2c24]">{t.valor}</p>
          </div>
        ))}
      </div>

      <div className="rounded-2xl bg-white px-3 py-3 ring-1 ring-[#ebe6df]">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-[#a39e97]">Cobrado por día</p>
        <div className="mt-2 flex h-28 items-end gap-1.5" role="list">
          {data.por_dia.map((d) => {
            const fecha = new Date(`${d.dia}T12:00:00Z`)
            return (
              <div
                key={d.dia}
                role="listitem"
                aria-label={`${DIAS[fecha.getUTCDay()]} ${fecha.getUTCDate()}: ${fmtPesos(d.cobrado)}, ${d.pedidos} pedidos`}
                className="flex h-full flex-1 flex-col items-center justify-end gap-1"
              >
                <div
                  className="w-full rounded-t-md bg-[#006d5a]"
                  style={{ height: `${Math.max(d.cobrado > 0 ? 6 : 2, (d.cobrado / max) * 100)}%`, opacity: d.cobrado > 0 ? 1 : 0.2 }}
                />
                <span className="text-[10px] text-[#7d6c64]">{DIAS[fecha.getUTCDay()]}</span>
              </div>
            )
          })}
        </div>
      </div>

      <div className="rounded-2xl bg-white px-3 py-3 ring-1 ring-[#ebe6df]">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-[#a39e97]">Lo más pedido</p>
        {data.mas_pedidos.length === 0 ? (
          <p className="mt-1 text-xs text-[#7d6c64]">Todavía no hay ventas cobradas esta semana.</p>
        ) : (
          <ol className="mt-1 space-y-1 text-sm text-[#3d2c24]">
            {data.mas_pedidos.map((p) => (
              <li key={p.nombre} className="flex justify-between gap-2">
                <span className="truncate">{p.nombre}</span>
                <span className="shrink-0 font-semibold tabular-nums">{p.cantidad}</span>
              </li>
            ))}
          </ol>
        )}
        <p className="mt-2 text-[11px] text-[#7d6c64]">
          {data.con_mp} con Mercado Pago · {data.con_envio} con envío
        </p>
      </div>
    </div>
  )
}
