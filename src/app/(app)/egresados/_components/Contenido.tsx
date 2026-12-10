'use client'

import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { cn } from '@/lib/utils'
import { errorToast, successToast } from '@/lib/toast-helpers'
import { NOMBRE_CANJE, NOMBRE_SUCURSAL, type ContenidoStaff, type PanelEgresados } from '@/lib/egresados/tipos'
import { fmtFechaHora, postJson, relativo } from './util'
import { usePregunta } from './Pregunta'

type Central = Extract<PanelEgresados, { modo: 'central' }>

export function Contenido({ data, onCambio, puedeRevisar }: { data: Central; onCambio: () => void; puedeRevisar: boolean }) {
  const revisar = data.contenidos.filter((c) => c.estado === 'enviado')
  const esperando = data.contenidos.filter((c) => c.estado === 'pendiente')
  const deuda = data.contenidos.filter((c) => c.estado === 'vencido' || c.estado === 'rechazado')

  return (
    <div className="space-y-4">
      <p className="rounded-xl bg-[#faf8f5] px-3 py-2 text-xs text-[#7d6c64]">
        Cada plato a la carta o menú del día genera una publicación a subir en {data.config.horas_contenido} horas. El abanderado pega
        el link en su libreta y acá se aprueba.{' '}
        {data.config.vencidas_para_suspender > 0
          ? `Con ${data.config.vencidas_para_suspender} vencidas o rechazadas, la libreta se suspende sola.`
          : 'La suspensión automática está apagada.'}
      </p>

      <Grupo titulo="Para revisar" vacio="No hay publicaciones nuevas para revisar." items={revisar} render={(c) => <Item key={c.id} c={c} onCambio={onCambio} puedeRevisar={puedeRevisar} />} />
      <Grupo titulo="Esperando que la suban" vacio="Nadie debe publicaciones." items={esperando} render={(c) => <Item key={c.id} c={c} onCambio={onCambio} puedeRevisar={puedeRevisar} />} />
      <Grupo titulo="Vencidas o rechazadas" vacio="Ninguna." items={deuda} render={(c) => <Item key={c.id} c={c} onCambio={onCambio} puedeRevisar={puedeRevisar} />} />
    </div>
  )
}

function Grupo({ titulo, vacio, items, render }: { titulo: string; vacio: string; items: ContenidoStaff[]; render: (c: ContenidoStaff) => React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">
        {titulo} {items.length > 0 && `(${items.length})`}
      </h3>
      {items.length === 0 ? <p className="text-xs text-[#7d6c64]">{vacio}</p> : <ul className="space-y-2">{items.map(render)}</ul>}
    </section>
  )
}

function Item({ c, onCambio, puedeRevisar }: { c: ContenidoStaff; onCambio: () => void; puedeRevisar: boolean }) {
  const [ocupado, setOcupado] = useState(false)
  const { preguntar, ventana } = usePregunta()

  async function decidir(decision: 'aprobado' | 'rechazado' | 'perdonado') {
    let nota: string | null = null
    if (decision === 'rechazado') {
      nota = await preguntar({
        titulo: `¿Rechazar la publicación de ${c.egresado}?`,
        descripcion: 'Puede volver a subirla antes de que venza.',
        confirmar: 'Rechazar',
        variante: 'aviso',
        campo: { etiqueta: 'Qué tiene que corregir (lo ve en su libreta)', placeholder: 'Ej.: no se ve el plato ni la mención', minimo: 5 },
      })
      if (nota === null) return
    }
    setOcupado(true)
    try {
      await postJson('/api/egresados', { accion: 'contenido', id: c.id, decision, nota })
      successToast(decision === 'aprobado' ? 'Publicación aprobada' : decision === 'rechazado' ? 'Publicación rechazada' : 'Perdonada')
      onCambio()
    } catch (e) {
      errorToast('No se pudo guardar', e)
    } finally {
      setOcupado(false)
    }
  }

  const vencida = c.estado === 'vencido'
  return (
    <li className="rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
      <p className="text-sm font-bold text-[#3d2c24]">
        {c.egresado}
        {c.instagram && <span className="font-normal text-[#7d6c64]"> · @{c.instagram}</span>}
      </p>
      <p className="text-[11px] text-[#7d6c64]">
        {c.canje ? `${NOMBRE_CANJE[c.canje.tipo]} en ${NOMBRE_SUCURSAL[c.canje.sucursal]} el ${fmtFechaHora(c.canje.fecha)}` : 'Consumo anulado'}
      </p>
      <p className={cn('text-[11px] font-semibold', vencida || c.estado === 'rechazado' ? 'text-[#c2413d]' : 'text-[#8a5410]')}>
        {c.estado === 'enviado' && c.enviado_at
          ? `La subió ${relativo(c.enviado_at)}`
          : c.estado === 'rechazado'
            ? `Rechazada${c.nota ? `: ${c.nota}` : ''}`
            : vencida
              ? `Venció ${relativo(c.vence_at)}`
              : `Vence ${relativo(c.vence_at)}`}
      </p>
      {c.link && (
        <a href={c.link} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-10 items-center gap-1 text-xs font-semibold text-[#006d5a] underline">
          Ver la publicación <ExternalLink className="size-3.5" aria-hidden />
        </a>
      )}
      {puedeRevisar && (
        <div className="mt-2 flex flex-wrap gap-2">
          {c.estado === 'enviado' && (
            <>
              <button type="button" disabled={ocupado} onClick={() => void decidir('aprobado')} className="h-10 rounded-xl bg-[#006d5a] px-4 text-xs font-semibold text-white disabled:opacity-50">
                Aprobar
              </button>
              <button type="button" disabled={ocupado} onClick={() => void decidir('rechazado')} className="h-10 rounded-xl px-4 text-xs font-semibold text-[#c2413d] ring-1 ring-[#ebe6df]">
                Rechazar
              </button>
            </>
          )}
          {c.estado !== 'enviado' && (
            <button type="button" disabled={ocupado} onClick={() => void decidir('perdonado')} className="h-10 rounded-xl px-4 text-xs font-semibold text-[#7d6c64] ring-1 ring-[#ebe6df]">
              Perdonar
            </button>
          )}
        </div>
      )}
      {ventana}
    </li>
  )
}
