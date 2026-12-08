'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { PackageX } from 'lucide-react'
import { apiFetcher } from '@/lib/swr/fetchers'
import { errorToast, successToast } from '@/lib/toast-helpers'

// ---------------------------------------------------------------------------
// Fila de productos: un toque lo marca agotado en la web (y otro lo vuelve a
// poner). Lo usa cualquiera del equipo de la tienda.
// ---------------------------------------------------------------------------

type Producto = { id: string; nombre: string; disponible: boolean }

export function AgotadosTienda() {
  const { data, mutate } = useSWR<{ productos: Producto[] }>('/api/tienda/productos/disponibles', apiFetcher)
  const [cambiando, setCambiando] = useState<string | null>(null)
  const productos = data?.productos ?? []
  if (productos.length === 0) return null

  async function alternar(p: Producto) {
    setCambiando(p.id)
    try {
      const res = await fetch('/api/tienda/productos/disponibles', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: p.id, disponible: !p.disponible }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? `Error ${res.status}`)
      successToast(p.disponible ? `${p.nombre}: agotado en la web` : `${p.nombre}: de nuevo a la venta`)
      void mutate()
    } catch (err) {
      errorToast(`No se pudo cambiar ${p.nombre}`, err)
    } finally {
      setCambiando(null)
    }
  }

  return (
    <section aria-labelledby="agotados-titulo" className="rounded-2xl bg-white px-3 py-2.5 ring-1 ring-[#ebe6df]">
      <h2 id="agotados-titulo" className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#a39e97]">
        <PackageX className="size-3.5" aria-hidden />
        ¿Se terminó algo? Tocalo y deja de venderse en la web
      </h2>
      <div className="-mx-3 mt-2 flex gap-2 overflow-x-auto px-3 pb-1">
        {productos.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={!p.disponible}
            disabled={cambiando === p.id}
            onClick={() => void alternar(p)}
            className={`min-h-10 shrink-0 rounded-xl px-3 text-xs font-semibold active:scale-95 disabled:opacity-50 ${
              p.disponible
                ? 'bg-[#e8f5f1] text-[#006d5a]'
                : 'bg-[#fef2f2] text-[#ea504c] line-through decoration-2'
            }`}
          >
            {p.nombre}
            <span className="sr-only">{p.disponible ? ' (hay)' : ' (agotado)'}</span>
          </button>
        ))}
      </div>
    </section>
  )
}
