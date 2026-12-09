'use client'

import { useId, type ReactNode } from 'react'
import { ChevronDown, Eye } from 'lucide-react'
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

/** Marco con fondo de la web, para mostrar lo que ve el cliente. */
export function VistaCliente({ children, titulo = 'Así lo ve el cliente en la web' }: { children: ReactNode; titulo?: string }) {
  return (
    <figure className="overflow-hidden rounded-xl ring-1 ring-[#ebe6df]">
      <figcaption className="flex items-center gap-1.5 bg-[#3d2c24] px-3 py-1.5 text-[10px] font-semibold text-white/80">
        <Eye className="size-3.5" aria-hidden />
        {titulo}
      </figcaption>
      <div className="space-y-2 bg-[#f4ede1] p-3 text-[13px] leading-snug text-[#1e1a15]">{children}</div>
    </figure>
  )
}

/**
 * Sección plegable de Ajustes: título, resumen de cómo está ahora, qué hace
 * y (opcional) la vista de lo que ve el cliente. Cerrada se lee de un vistazo.
 */
export function Seccion({
  titulo, resumen, que, vista, alerta, children,
}: {
  titulo: string
  /** Cómo está configurado ahora, en una línea. */
  resumen: string
  /** Para qué sirve esta sección. */
  que: string
  vista?: ReactNode
  /** Resumen en rojo: falta algo importante. */
  alerta?: boolean
  children: ReactNode
}) {
  return (
    <details className="group rounded-2xl bg-white ring-1 ring-[#ebe6df] open:ring-[#006d5a]/40 [&_summary::-webkit-details-marker]:hidden">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-3">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-[#3d2c24]">{titulo}</span>
          <span className={cn('block truncate text-[11px]', alerta ? 'font-semibold text-[#ea504c]' : 'text-[#7d6c64]')}>{resumen}</span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-[#a39e97] transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-3 border-t border-[#f5f0ea] px-4 pb-4 pt-3">
        <p className="rounded-lg bg-[#faf8f5] px-3 py-2 text-[11px] text-[#7d6c64]">{que}</p>
        {children}
        {vista && <VistaCliente>{vista}</VistaCliente>}
      </div>
    </details>
  )
}
