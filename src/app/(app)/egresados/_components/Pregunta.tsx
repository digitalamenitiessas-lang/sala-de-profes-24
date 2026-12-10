'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { cn } from '@/lib/utils'

type Opciones = {
  titulo: string
  descripcion?: string
  confirmar: string
  variante?: 'peligro' | 'aviso' | 'normal'
  /** Si viene, pide un texto. Con `minimo` > 0 no deja confirmar hasta escribirlo. */
  campo?: { etiqueta: string; placeholder?: string; minimo?: number; max?: number }
}

type Abierta = Opciones & { resolver: (v: string | null) => void }

const COLOR = {
  peligro: { fondo: 'bg-[#fdecec]', icono: 'text-[#c2413d]', boton: 'bg-[#c2413d] hover:bg-[#a12a26]' },
  aviso: { fondo: 'bg-[#fdf3e3]', icono: 'text-[#8a5410]', boton: 'bg-[#8a5410] hover:bg-[#6f430c]' },
  normal: { fondo: 'bg-[#e8f5f1]', icono: 'text-[#006d5a]', boton: 'bg-[#006d5a] hover:bg-[#004d3f]' },
}

/**
 * Reemplaza window.confirm / window.prompt por una ventana propia:
 * se lee bien en el celular, atrapa el foco, cierra con Escape y puede exigir un motivo.
 * `preguntar()` devuelve el texto escrito ('' si no pide texto) o null si se canceló.
 */
export function usePregunta() {
  const [abierta, setAbierta] = useState<Abierta | null>(null)

  const preguntar = useCallback(
    (o: Opciones) => new Promise<string | null>((resolver) => setAbierta({ ...o, resolver })),
    [],
  )

  const ventana = abierta ? (
    <Ventana
      {...abierta}
      onFin={(v) => {
        abierta.resolver(v)
        setAbierta(null)
      }}
    />
  ) : null

  return { preguntar, ventana }
}

function Ventana({ titulo, descripcion, confirmar, variante = 'normal', campo, onFin }: Opciones & { onFin: (v: string | null) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [valor, setValor] = useState('')
  const [tocado, setTocado] = useState(false)
  const id = useId()
  const minimo = campo?.minimo ?? 0
  const falta = campo ? valor.trim().length < minimo : false
  const c = COLOR[variante]

  useEffect(() => {
    const d = ref.current
    const antes = document.activeElement as HTMLElement | null
    d?.showModal()
    return () => antes?.focus?.()
  }, [])

  function enviar(e: React.FormEvent) {
    e.preventDefault()
    setTocado(true)
    if (falta) return
    onFin(campo ? valor.trim() : '')
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-t`}
      aria-describedby={descripcion ? `${id}-d` : undefined}
      onCancel={(e) => {
        e.preventDefault()
        onFin(null)
      }}
      onClick={(e) => {
        if (e.target === ref.current) onFin(null)
      }}
      className="m-auto mb-[calc(0.5rem+env(safe-area-inset-bottom))] w-[calc(100%-1.5rem)] max-w-sm rounded-2xl bg-white p-0 shadow-xl backdrop:bg-black/40 backdrop:backdrop-blur-[2px] sm:mb-auto"
    >
      <form onSubmit={enviar} className="p-5">
        <div className="flex items-start gap-3">
          <div className={cn('flex size-10 shrink-0 items-center justify-center rounded-xl', c.fondo)}>
            <AlertTriangle className={cn('size-5', c.icono)} aria-hidden />
          </div>
          <div className="min-w-0">
            <h2 id={`${id}-t`} className="font-display text-base font-semibold text-[#3d2c24]">
              {titulo}
            </h2>
            {descripcion && (
              <p id={`${id}-d`} className="mt-1 text-sm text-[#6f625b]">
                {descripcion}
              </p>
            )}
          </div>
        </div>

        {campo && (
          <div className="mt-4">
            <label htmlFor={`${id}-c`} className="mb-1 block text-xs font-semibold text-[#3d2c24]">
              {campo.etiqueta}
              {minimo > 0 && <span className="font-normal text-[#6f625b]"> (obligatorio)</span>}
            </label>
            <textarea
              id={`${id}-c`}
              autoFocus
              rows={3}
              maxLength={campo.max ?? 200}
              value={valor}
              placeholder={campo.placeholder}
              onChange={(e) => setValor(e.target.value)}
              aria-invalid={tocado && falta}
              aria-describedby={tocado && falta ? `${id}-e` : undefined}
              className="w-full resize-none rounded-xl border-2 border-[#3d2c24]/30 bg-white px-3 py-2 text-sm text-[#3d2c24] outline-none focus:border-[#006d5a] aria-invalid:border-[#c2413d]"
            />
            {tocado && falta && (
              <p id={`${id}-e`} role="alert" className="mt-1 text-xs font-medium text-[#a12a26]">
                Escribí el motivo (al menos {minimo} letras). Lo ve en su libreta.
              </p>
            )}
          </div>
        )}

        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            autoFocus={!campo}
            onClick={() => onFin(null)}
            className="h-12 flex-1 rounded-xl text-sm font-semibold text-[#3d2c24] ring-1 ring-[#d9d1c7] hover:bg-[#faf8f5]"
          >
            Cancelar
          </button>
          <button type="submit" className={cn('h-12 flex-1 rounded-xl text-sm font-semibold text-white', c.boton)}>
            {confirmar}
          </button>
        </div>
      </form>
    </dialog>
  )
}
