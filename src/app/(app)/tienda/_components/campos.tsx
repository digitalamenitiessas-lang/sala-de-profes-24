'use client'

import { useId, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

// ---------------------------------------------------------------------------
// Piezas de formulario compartidas por Ajustes y Productos de la tienda.
// ---------------------------------------------------------------------------

export const INPUT =
  'h-11 w-full rounded-xl border border-[#ebe6df] bg-white px-3 text-sm text-[#3d2c24] placeholder:text-[#a39e97] focus:border-[#006d5a] focus:outline-none focus:ring-1 focus:ring-[#006d5a]'

export function Campo({
  label, ayuda, children,
}: { label: string; ayuda?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">
        {label}
      </label>
      {children(id)}
      {ayuda && <p className="mt-1 text-[11px] text-[#a39e97]">{ayuda}</p>}
    </div>
  )
}

export function Interruptor({
  activo, onChange, label, descripcion,
}: { activo: boolean; onChange: (v: boolean) => void; label: string; descripcion?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={activo}
      onClick={() => onChange(!activo)}
      className="flex min-h-11 w-full items-center gap-3 text-left"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-[#3d2c24]">{label}</span>
        {descripcion && <span className="block text-[11px] text-[#a39e97]">{descripcion}</span>}
      </span>
      <span
        aria-hidden
        className={cn('relative h-7 w-12 shrink-0 rounded-full transition-colors', activo ? 'bg-[#006d5a]' : 'bg-[#d9d3cb]')}
      >
        <span
          className={cn(
            'absolute top-1 size-5 rounded-full bg-white shadow transition-transform',
            activo ? 'translate-x-6' : 'translate-x-1',
          )}
        />
      </span>
    </button>
  )
}
