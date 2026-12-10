'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'
import { errorToast, successToast } from '@/lib/toast-helpers'
import { NOMBRE_CANJE, NOMBRE_SUCURSAL, type CanjeStaff } from '@/lib/egresados/tipos'
import { fmtPesos } from '../../tienda/_components/formato'
import { fmtFechaHora, postJson } from './util'
import { usePregunta } from './Pregunta'

export function Canjes({ canjes, puedeAnular, onCambio }: { canjes: CanjeStaff[]; puedeAnular: boolean; onCambio: () => void }) {
  const [ocupado, setOcupado] = useState<string | null>(null)
  const { preguntar, ventana } = usePregunta()
  const activos = canjes.filter((c) => !c.anulado)
  const total = activos.reduce((s, c) => s + c.monto, 0)

  async function anular(c: CanjeStaff) {
    const si = await preguntar({
      titulo: `¿Anular ${NOMBRE_CANJE[c.tipo].toLowerCase()} de ${c.egresado}?`,
      descripcion: 'Vuelve a tener el beneficio disponible. Acordate de anularlo también en Fudo.',
      confirmar: 'Anular consumo',
      variante: 'peligro',
    })
    if (si === null) return
    setOcupado(c.id)
    try {
      await postJson('/api/egresados', { accion: 'anular_canje', id: c.id })
      successToast('Consumo anulado')
      onCambio()
    } catch (e) {
      errorToast('No se pudo anular', e)
    } finally {
      setOcupado(null)
    }
  }

  if (canjes.length === 0) {
    return <p className="rounded-2xl bg-white p-4 text-center text-sm text-[#7d6c64] ring-1 ring-[#ebe6df]">Todavía no hay consumos registrados.</p>
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-[#7d6c64]">
        Últimos {canjes.length} consumos · {fmtPesos(total)} a precio de lista. Cada uno se carga en Fudo con el medio de pago &quot;Abanderados&quot;.
      </p>
      <ul className="divide-y divide-[#f5f0ea] rounded-2xl bg-white ring-1 ring-[#ebe6df]">
        {canjes.map((c) => (
          <li key={c.id} className={cn('flex items-start gap-2 px-3 py-2.5', c.anulado && 'opacity-50')}>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-[#3d2c24]">
                {c.egresado} · {NOMBRE_CANJE[c.tipo]}
                {c.acompanante ? ' + acompañante' : ''}
                {c.anulado ? ' (anulado)' : ''}
              </p>
              <p className="text-[11px] text-[#7d6c64]">
                {c.detalle ? `${c.detalle} · ` : ''}
                {NOMBRE_SUCURSAL[c.sucursal]} · {fmtFechaHora(c.created_at)} · {c.registrado_por}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-sm font-semibold text-[#3d2c24]">{c.monto > 0 ? fmtPesos(c.monto) : '—'}</p>
              {puedeAnular && !c.anulado && (
                <button type="button" disabled={ocupado === c.id} onClick={() => void anular(c)} className="min-h-9 text-[11px] font-semibold text-[#c2413d]">
                  Anular
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {ventana}
    </div>
  )
}
