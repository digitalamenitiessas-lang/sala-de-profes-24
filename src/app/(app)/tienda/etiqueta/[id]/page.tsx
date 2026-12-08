'use client'

// ---------------------------------------------------------------------------
// /tienda/etiqueta/[id] — etiqueta para pegar en la bolsa de un pedido web.
// Se abre en otra pestaña e imprime sola (solo la etiqueta, sin el menú).
// ---------------------------------------------------------------------------

import { use, useEffect } from 'react'
import useSWR from 'swr'
import { Printer } from 'lucide-react'
import { apiFetcher } from '@/lib/swr/fetchers'
import { LoadingState } from '@/components/ui/LoadingState'
import type { VentaStaff } from '@/lib/tienda/tipos'
import { fmtPesos } from '../../_components/formato'

export default function EtiquetaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const { data, error } = useSWR<{ venta: VentaStaff }>(`/api/tienda/ventas/${id}`, apiFetcher)
  const v = data?.venta

  useEffect(() => {
    if (!v) return
    const t = setTimeout(() => window.print(), 400)
    return () => clearTimeout(t)
  }, [v])

  if (error) return <p className="p-6 text-sm text-[#ea504c]">No se pudo cargar el pedido.</p>
  if (!v) return <LoadingState message="Armando la etiqueta..." />

  const envio = v.entrega_tipo === 'envio'
  return (
    <>
      <style>{`
        @media print {
          @page { margin: 6mm; }
          body * { visibility: hidden !important; }
          #etiqueta, #etiqueta * { visibility: visible !important; }
          #etiqueta { position: absolute; left: 0; top: 0; width: 100%; box-shadow: none !important; }
        }
      `}</style>
      <div className="mx-auto max-w-sm space-y-3 pb-28">
        <button
          type="button"
          onClick={() => window.print()}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#3d2c24] text-sm font-semibold text-white active:scale-95"
        >
          <Printer className="size-4" aria-hidden />
          Imprimir etiqueta
        </button>
        <section id="etiqueta" className="rounded-2xl bg-white p-5 text-black ring-1 ring-[#ebe6df]">
          <p className="text-xs font-semibold uppercase tracking-widest">La Vieja Escuela · Pedido web</p>
          <p className="mt-1 font-mono text-3xl font-black tracking-tight">{v.codigo}</p>
          <p className="mt-2 text-xl font-bold">{v.cliente_nombre}</p>
          <p className="text-sm">{v.cliente_telefono}</p>
          <p className="mt-2 text-sm font-bold uppercase">
            {envio ? `Envío · ${v.entrega_direccion ?? ''}` : `Retira en el local${v.retiro_franja ? ` · ${v.retiro_franja}` : ''}`}
          </p>
          {envio && v.entrega_referencias && <p className="text-xs">{v.entrega_referencias}</p>}
          <ul className="mt-3 space-y-1 border-t border-black pt-2 text-sm">
            {v.items.map((it, i) => (
              <li key={i}>
                <strong>{it.cantidad} ×</strong> {it.nombre}
                {it.detalle ? ` — ${it.detalle}` : ''}
              </li>
            ))}
          </ul>
          {v.nota && <p className="mt-2 border-t border-dashed border-black pt-2 text-xs">Nota: {v.nota}</p>}
          <p className="mt-3 text-right text-sm font-bold">
            {v.estado === 'pendiente_pago' ? 'SIN PAGAR · ' : 'PAGADO · '}
            {fmtPesos(v.total)}
          </p>
        </section>
      </div>
    </>
  )
}
