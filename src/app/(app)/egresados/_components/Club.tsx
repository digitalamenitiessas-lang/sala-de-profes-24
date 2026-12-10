'use client'

// Club LVE — planes mensuales de los egresados (Gratis, Premium, Gold).
// Resumen de socios e ingresos, suscripciones de Mercado Pago, edición de los
// planes (socio) y planes de cortesía.

import { useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { Coffee, Crown, ExternalLink, Gift, Medal, RefreshCw, Save, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import { apiFetcher } from '@/lib/swr/fetchers'
import { LoadingState } from '@/components/ui/LoadingState'
import { errorToast } from '@/lib/toast-helpers'
import type { PanelClub } from '@/lib/egresados/club'
import type { EgresadoStaff, PlanClub, PlanId } from '@/lib/egresados/tipos'
import { fmtFecha, postJson } from './util'

const INPUT = 'h-10 w-full rounded-xl bg-white px-3 text-sm text-[#3d2c24] ring-1 ring-[#ebe6df] focus:outline-none focus:ring-2 focus:ring-[#006d5a]'
const ICONO: Record<PlanId, typeof Coffee> = { gratis: Coffee, premium: Medal, gold: Crown }
const COLOR: Record<PlanId, string> = { gratis: 'bg-[#f2efeb] text-[#3d2c24]', premium: 'bg-[#e8f5f1] text-[#006d5a]', gold: 'bg-[#fff4d6] text-[#8a5410]' }
const ESTADO: Record<string, string> = { pendiente: 'Sin autorizar', activa: 'Activa', pausada: 'Pausada', cancelada: 'Cancelada' }

const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-AR')}`

export function Club({ lista, esSocio }: { lista: EgresadoStaff[]; esSocio: boolean }) {
  const { data, error, mutate, isLoading } = useSWR<PanelClub>('/api/egresados/club', apiFetcher, { shouldRetryOnError: false })
  const [repasando, setRepasando] = useState(false)

  if (isLoading) return <LoadingState />
  if (error || !data) return <p className="rounded-xl bg-[#fef2f2] px-3 py-2 text-xs text-[#c2413d]">{error?.message ?? 'No se pudo cargar el Club.'}</p>

  const total = data.socios.reduce((a, s) => a + s.cantidad, 0)

  async function repasar() {
    setRepasando(true)
    try {
      await postJson('/api/egresados/club', { accion: 'repasar' })
      toast.success('Suscripciones al día con Mercado Pago')
      void mutate()
    } catch (e) {
      errorToast('No se pudo repasar', e)
    } finally {
      setRepasando(false)
    }
  }

  return (
    <div className="space-y-4">
      <section className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {data.planes.map((p) => {
          const Icono = ICONO[p.id]
          return (
            <div key={p.id} className={cn('rounded-2xl p-3', COLOR[p.id])}>
              <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide opacity-80">
                <Icono className="size-3.5" aria-hidden /> {p.nombre}
              </p>
              <p className="text-2xl font-black">{data.socios.find((s) => s.plan === p.id)?.cantidad ?? 0}</p>
              <p className="text-[11px] opacity-80">{p.precio ? `${pesos(p.precio)}/mes` : 'Gratis'}</p>
            </div>
          )
        })}
        <div className="rounded-2xl bg-[#005938] p-3 text-white">
          <p className="text-[11px] font-semibold uppercase tracking-wide opacity-80">Ingreso mensual</p>
          <p className="text-2xl font-black">{pesos(data.ingreso_mensual)}</p>
          <p className="text-[11px] opacity-80">Cobrado este mes: {pesos(data.cobrado_mes)}</p>
        </div>
      </section>
      <p className="text-xs text-[#7d6c64]">
        {total} {total === 1 ? 'persona' : 'personas'} en el Club. Se suman gratis desde{' '}
        <a href={`${data.sitio}/club`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-[#006d5a] underline">
          {data.sitio.replace(/^https?:\/\//, '')}/club <ExternalLink className="size-3" aria-hidden />
        </a>
        .
      </p>

      {!data.cobro_disponible && (
        <p className="rounded-xl bg-[#fdf6ec] px-3 py-2 text-xs text-[#8a5410]">
          El cobro con tarjeta no está activo: falta el Access Token de Mercado Pago en el servidor. Mientras tanto, la web solo ofrece el plan Gratis.
        </p>
      )}

      <Suscripciones data={data} repasando={repasando} onRepasar={() => void repasar()} />
      {esSocio && <Regalar lista={lista} planes={data.planes} onHecho={() => void mutate()} />}
      <section className="space-y-2">
        <h2 className="text-sm font-bold text-[#3d2c24]">Planes</h2>
        <p className="text-xs text-[#7d6c64]">
          Los cupos se renuevan el 1° de cada mes. Si cambiás el precio, vale para las suscripciones nuevas: las que ya están siguen con su monto.
        </p>
        {data.planes.map((p) => (
          <EditorPlan key={p.id} plan={p} editable={esSocio} onGuardado={() => void mutate()} />
        ))}
      </section>
    </div>
  )
}

function Suscripciones({ data, repasando, onRepasar }: { data: PanelClub; repasando: boolean; onRepasar: () => void }) {
  const nombre = (id: PlanId) => data.planes.find((p) => p.id === id)?.nombre ?? id
  return (
    <section className="space-y-2 rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-[#3d2c24]">Suscripciones (Mercado Pago)</h2>
        <button type="button" onClick={onRepasar} disabled={repasando} className="flex h-9 items-center gap-1 rounded-xl px-3 text-xs font-semibold text-[#006d5a] ring-1 ring-[#ebe6df] disabled:opacity-50">
          <RefreshCw className={cn('size-3.5', repasando && 'animate-spin')} aria-hidden /> Repasar
        </button>
      </div>
      {data.suscripciones.length === 0 ? (
        <p className="text-xs text-[#7d6c64]">Todavía nadie se suscribió a un plan pago.</p>
      ) : (
        <ul className="divide-y divide-[#f2efeb]">
          {data.suscripciones.map((s) => (
            <li key={s.id} className="flex items-center gap-2 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-[#3d2c24]">{s.egresado}</p>
                <p className="truncate text-[11px] text-[#7d6c64]">
                  {nombre(s.plan)} · {pesos(s.monto)}/mes · {s.cobros} {s.cobros === 1 ? 'cobro' : 'cobros'}
                  {s.proximo_cobro && s.estado === 'activa' ? ` · próximo ${fmtFecha(s.proximo_cobro)}` : ''}
                </p>
              </div>
              <span
                className={cn(
                  'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold',
                  s.estado === 'activa' ? 'bg-[#e8f5f1] text-[#006d5a]' : s.estado === 'cancelada' ? 'bg-[#f2efeb] text-[#7d6c64]' : 'bg-[#fdf6ec] text-[#8a5410]',
                )}
              >
                {ESTADO[s.estado]}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Regalar({ lista, planes, onHecho }: { lista: EgresadoStaff[]; planes: PlanClub[]; onHecho: () => void }) {
  const egresados = lista.filter((e) => e.tipo === 'egresado' && e.estado !== 'baja')
  const [id, setId] = useState('')
  const [plan, setPlan] = useState<PlanId>('premium')
  const [hasta, setHasta] = useState('')
  const [guardando, setGuardando] = useState(false)
  if (!egresados.length) return null

  async function guardar() {
    setGuardando(true)
    try {
      await postJson('/api/egresados/club', { accion: 'regalar', id, plan, hasta })
      toast.success(plan === 'gratis' ? 'Volvió al plan gratis' : 'Plan de cortesía activado')
      setId('')
      onHecho()
    } catch (e) {
      errorToast('No se pudo cambiar el plan', e)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <section className="space-y-2 rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
      <h2 className="flex items-center gap-1.5 text-sm font-bold text-[#3d2c24]">
        <Gift className="size-4 text-[#c2413d]" aria-hidden /> Plan de cortesía
      </h2>
      <p className="text-xs text-[#7d6c64]">Para premios, sorteos o canjes: el plan sin cobro hasta la fecha que elijas.</p>
      <div className="grid gap-2 sm:grid-cols-[1fr_9rem_9rem_auto]">
        <select value={id} onChange={(e) => setId(e.target.value)} aria-label="Persona" className={INPUT}>
          <option value="">Elegí a la persona…</option>
          {egresados.map((e) => (
            <option key={e.id} value={e.id}>
              {e.nombre}
            </option>
          ))}
        </select>
        <select value={plan} onChange={(e) => setPlan(e.target.value as PlanId)} aria-label="Plan" className={INPUT}>
          {planes.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nombre}
            </option>
          ))}
        </select>
        <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} aria-label="Hasta" disabled={plan === 'gratis'} className={INPUT} />
        <button type="button" disabled={!id || guardando} onClick={() => void guardar()} className="h-10 rounded-xl bg-[#006d5a] px-4 text-sm font-bold text-white disabled:opacity-40">
          Dar plan
        </button>
      </div>
    </section>
  )
}

function EditorPlan({ plan, editable, onGuardado }: { plan: PlanClub; editable: boolean; onGuardado: () => void }) {
  const [p, setP] = useState(plan)
  const [extras, setExtras] = useState(plan.extras.join('\n'))
  const [guardando, setGuardando] = useState(false)
  const Icono = ICONO[plan.id]
  const cambiado = JSON.stringify({ ...p, extras: extras.split('\n').map((x) => x.trim()).filter(Boolean) }) !== JSON.stringify(plan)

  async function guardar() {
    setGuardando(true)
    try {
      await postJson('/api/egresados/club', { accion: 'plan', ...p, extras: extras.split('\n') })
      toast.success(`Plan ${p.nombre} guardado`)
      onGuardado()
    } catch (e) {
      errorToast('No se pudo guardar el plan', e)
    } finally {
      setGuardando(false)
    }
  }

  const num = (k: keyof PlanClub, etiqueta: string, sufijo = '') => (
    <label className="space-y-1 text-[11px] font-semibold text-[#7d6c64]">
      <span>{etiqueta}</span>
      <div className="relative">
        <input
          inputMode="numeric"
          disabled={!editable || (k === 'precio' && plan.id === 'gratis')}
          value={String(p[k] ?? 0)}
          onChange={(e) => setP({ ...p, [k]: Number(e.target.value.replace(/\D/g, '')) || 0 })}
          className={cn(INPUT, sufijo && 'pr-8')}
        />
        {sufijo && <span className="absolute right-3 top-2.5 text-xs text-[#7d6c64]">{sufijo}</span>}
      </div>
    </label>
  )

  return (
    <details className="rounded-2xl bg-white ring-1 ring-[#ebe6df]">
      <summary className="flex min-h-12 cursor-pointer items-center gap-2 px-3 text-sm font-semibold text-[#3d2c24]">
        <span className={cn('flex size-8 items-center justify-center rounded-xl', COLOR[plan.id])}>
          <Icono className="size-4" aria-hidden />
        </span>
        <span className="flex-1">
          {plan.nombre} <span className="font-normal text-[#7d6c64]">· {plan.precio ? `${pesos(plan.precio)}/mes` : 'Gratis'}</span>
        </span>
        {!plan.activo && <span className="rounded-full bg-[#f2efeb] px-2 py-0.5 text-[11px] text-[#7d6c64]">Oculto</span>}
      </summary>
      <div className="space-y-3 border-t border-[#f2efeb] p-3">
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1 text-[11px] font-semibold text-[#7d6c64]">
            <span>Nombre</span>
            <input disabled={!editable} value={p.nombre} onChange={(e) => setP({ ...p, nombre: e.target.value })} className={INPUT} />
          </label>
          {num('precio', 'Precio por mes', '$')}
        </div>
        <label className="block space-y-1 text-[11px] font-semibold text-[#7d6c64]">
          <span>Frase corta</span>
          <input disabled={!editable} value={p.lema} onChange={(e) => setP({ ...p, lema: e.target.value })} className={INPUT} />
        </label>
        <div className="grid grid-cols-3 gap-2">
          {num('cafes_mes', 'Cafés por mes')}
          {num('cuarto_mes', '1/4 de café por mes')}
          {num('box_mes', 'Box dulce por mes')}
        </div>
        <label className="block space-y-1 text-[11px] font-semibold text-[#7d6c64]">
          <span>Qué café es el 1/4</span>
          <input disabled={!editable} value={p.cuarto_detalle} onChange={(e) => setP({ ...p, cuarto_detalle: e.target.value })} className={INPUT} />
        </label>
        <div className="grid grid-cols-2 gap-2">
          {num('descuento_salon', 'Descuento en el salón', '%')}
          {num('descuento_cuarto', 'Descuento en cuartos', '%')}
        </div>
        <label className="block space-y-1 text-[11px] font-semibold text-[#7d6c64]">
          <span className="flex items-center gap-1">
            <Sparkles className="size-3" aria-hidden /> Otros beneficios (uno por línea)
          </span>
          <textarea disabled={!editable} rows={3} value={extras} onChange={(e) => setExtras(e.target.value)} className={cn(INPUT, 'h-auto py-2')} />
        </label>
        {plan.id !== 'gratis' && (
          <label className="flex min-h-10 items-center gap-2 text-sm text-[#3d2c24]">
            <input type="checkbox" disabled={!editable} checked={p.activo} onChange={(e) => setP({ ...p, activo: e.target.checked })} className="size-5 accent-[#006d5a]" />
            Se ofrece en la web
          </label>
        )}
        {editable && (
          <button type="button" disabled={!cambiado || guardando} onClick={() => void guardar()} className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-[#006d5a] text-sm font-bold text-white disabled:opacity-40">
            <Save className="size-4" aria-hidden /> {guardando ? 'Guardando…' : 'Guardar plan'}
          </button>
        )}
      </div>
    </details>
  )
}
