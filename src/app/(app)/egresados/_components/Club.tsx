'use client'

// Club LVE — planes mensuales de los egresados (Gratis, Premium, Gold).
// Resumen de socios e ingresos, suscripciones de Mercado Pago, edición de los
// planes (socio) y planes de cortesía.

import { useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { CalendarPlus, Coffee, Crown, ExternalLink, Gift, GraduationCap, Medal, RefreshCw, Save, Sparkles, UserMinus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { apiFetcher } from '@/lib/swr/fetchers'
import { LoadingState } from '@/components/ui/LoadingState'
import { errorToast } from '@/lib/toast-helpers'
import type { EventoStaff, PanelClub } from '@/lib/egresados/club'
import type { EgresadoStaff, PlanClub, PlanId } from '@/lib/egresados/tipos'
import { fmtFecha, fmtFechaHora, postJson } from './util'
import { Movimientos } from './Movimientos'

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

      <Movimientos planes={data.planes} />
      <Eventos eventos={data.eventos} onCambio={() => void mutate()} />
      <Suscripciones data={data} repasando={repasando} onRepasar={() => void repasar()} />
      <Bajas data={data} esSocio={esSocio} onCambio={() => void mutate()} />
      {esSocio && <Regalar lista={lista} planes={data.planes} onHecho={() => void mutate()} />}
      <section className="space-y-2">
        <h2 className="text-sm font-bold text-[#3d2c24]">Planes</h2>
        <p className="text-xs text-[#7d6c64]">
          El café por día se renueva cada mañana (si un plan tiene café por día, no usa el cupo por mes). Lo mensual (café del mes, 1/4) se renueva cada mes el mismo día en que la persona entró al Club. Si cambiás el precio, vale para las suscripciones nuevas: las que ya están siguen con su monto.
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
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {num('cafes_dia', 'Cafés por día')}
          {num('cafes_mes', 'Cafés por mes')}
          {num('cuarto_mes', '1/4 de café por mes')}
          {num('box_mes', 'Box dulce por mes')}
        </div>
        <div className="grid grid-cols-[1fr_1fr_6rem] gap-2">
          <label className="space-y-1 text-[11px] font-semibold text-[#7d6c64]">
            <span>Regalo de cumpleaños</span>
            <input disabled={!editable} value={p.cumple} onChange={(e) => setP({ ...p, cumple: e.target.value })} className={INPUT} />
          </label>
          <label className="space-y-1 text-[11px] font-semibold text-[#7d6c64]">
            <span>Regalo por quedarse</span>
            <input disabled={!editable} value={p.regalo} placeholder="Ej. Prensa francesa LVE" onChange={(e) => setP({ ...p, regalo: e.target.value })} className={INPUT} />
          </label>
          {num('regalo_mes', 'Desde el cobro')}
        </div>
        <label className="block space-y-1 text-[11px] font-semibold text-[#7d6c64]">
          <span>Qué café es el 1/4</span>
          <input disabled={!editable} value={p.cuarto_detalle} onChange={(e) => setP({ ...p, cuarto_detalle: e.target.value })} className={INPUT} />
        </label>
        <label className="block space-y-1 text-[11px] font-semibold text-[#7d6c64]">
          <span>Qué cafés entran en el café gratis</span>
          <input disabled={!editable} value={p.cafe_detalle} placeholder="Ej. Espresso doble, lungo, americano o cortado" onChange={(e) => setP({ ...p, cafe_detalle: e.target.value })} className={INPUT} />
        </label>
        {plan.id !== 'gratis' && (
          <div className="grid grid-cols-2 items-end gap-2">
            {num('cupo', 'Lugares de socios fundadores (0 = sin tope)')}
            <p className="pb-2 text-[11px] text-[#7d6c64]">{plan.cupo > 0 ? `Quedan ${plan.quedan ?? 0} de ${plan.cupo}. Al llenarse, la web deja de ofrecer este plan.` : 'Sin tope: se puede suscribir cualquiera.'}</p>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          {num('descuento_salon', 'Descuento en el salón', '%')}
          {num('descuento_cuarto', 'Descuento en cuartos', '%')}
        </div>
        <div className="flex flex-wrap gap-4 text-xs font-semibold text-[#3d2c24]">
          <label className="flex min-h-10 items-center gap-2">
            <input type="checkbox" disabled={!editable} checked={p.descuento_llevar} onChange={(e) => setP({ ...p, descuento_llevar: e.target.checked })} className="size-4 accent-[#006d5a]" />
            El descuento vale también para llevar
          </label>
          <label className="flex min-h-10 items-center gap-2">
            <input type="checkbox" disabled={!editable} checked={p.descuento_efectivo} onChange={(e) => setP({ ...p, descuento_efectivo: e.target.checked })} className="size-4 accent-[#006d5a]" />
            Salón: solo pagando en efectivo
          </label>
          <label className="flex min-h-10 items-center gap-2">
            <input type="checkbox" disabled={!editable} checked={p.descuento_cuarto_efectivo} onChange={(e) => setP({ ...p, descuento_cuarto_efectivo: e.target.checked })} className="size-4 accent-[#006d5a]" />
            Cuartos: solo pagando en efectivo
          </label>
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

const TIPO_EV: Record<string, string> = { curso: 'Curso', cata: 'Cata', evento: 'Evento' }

function Eventos({ eventos, onCambio }: { eventos: EventoStaff[]; onCambio: () => void }) {
  const vacio = { tipo: 'curso', titulo: '', descripcion: '', fecha: '', duracion_min: 90, sucursal: 'santa-fe', cupo: 10, precio_gratis: 0, precio_premium: 0, precio_gold: 0 }
  const [f, setF] = useState(vacio)
  const [abierto, setAbierto] = useState(false)
  const [guardando, setGuardando] = useState(false)

  async function crear() {
    setGuardando(true)
    try {
      const r = await postJson<{ avisados: number }>('/api/egresados/club', { accion: 'evento', ...f, fecha: new Date(f.fecha).toISOString(), avisar: true })
      toast.success('Publicado', { description: `Avisamos a ${r.avisados} celulares.` })
      setF(vacio)
      setAbierto(false)
      onCambio()
    } catch (e) {
      errorToast('No se pudo publicar', e)
    } finally {
      setGuardando(false)
    }
  }

  async function borrar(id: string) {
    if (!window.confirm('¿Borrar este curso o evento y sus inscripciones?')) return
    try {
      await postJson('/api/egresados/club', { accion: 'borrar_evento', id })
      onCambio()
    } catch (e) {
      errorToast('No se pudo borrar', e)
    }
  }

  const n = (k: keyof typeof vacio, etiqueta: string) => (
    <label className="space-y-1 text-[11px] font-semibold text-[#7d6c64]">
      <span>{etiqueta}</span>
      <input inputMode="numeric" value={String(f[k])} onChange={(e) => setF({ ...f, [k]: Number(e.target.value.replace(/\D/g, '')) || 0 })} className={INPUT} />
    </label>
  )

  return (
    <section className="space-y-2 rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-bold text-[#3d2c24]">
          <GraduationCap className="size-4 text-[#006d5a]" aria-hidden /> Escuela de Baristas y eventos
        </h2>
        <button type="button" onClick={() => setAbierto((v) => !v)} aria-expanded={abierto} className="flex h-9 items-center gap-1 rounded-xl px-3 text-xs font-semibold text-[#006d5a] ring-1 ring-[#ebe6df]">
          <CalendarPlus className="size-3.5" aria-hidden /> Nuevo
        </button>
      </div>
      {abierto && (
        <div className="space-y-2 rounded-xl bg-[#faf8f5] p-3">
          <div className="grid grid-cols-[7rem_1fr] gap-2">
            <select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })} aria-label="Tipo" className={INPUT}>
              <option value="curso">Curso</option>
              <option value="cata">Cata</option>
              <option value="evento">Evento</option>
            </select>
            <input value={f.titulo} onChange={(e) => setF({ ...f, titulo: e.target.value })} placeholder="Ej. Latte art desde cero" aria-label="Nombre" className={INPUT} />
          </div>
          <textarea rows={2} value={f.descripcion} onChange={(e) => setF({ ...f, descripcion: e.target.value })} placeholder="Qué se aprende o qué incluye" aria-label="Descripción" className={cn(INPUT, 'h-auto py-2')} />
          <div className="grid grid-cols-2 gap-2">
            <input type="datetime-local" value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} aria-label="Fecha y hora" className={INPUT} />
            <select value={f.sucursal} onChange={(e) => setF({ ...f, sucursal: e.target.value })} aria-label="Sucursal" className={INPUT}>
              <option value="santa-fe">Santa Fe</option>
              <option value="24-de-septiembre">24 de Septiembre</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {n('cupo', 'Cupo')}
            {n('duracion_min', 'Minutos')}
            {n('precio_gratis', 'Precio Gratis $')}
            {n('precio_premium', 'Precio Premium $')}
            {n('precio_gold', 'Precio Gold $')}
          </div>
          <button type="button" disabled={guardando || !f.titulo || !f.fecha} onClick={() => void crear()} className="h-11 w-full rounded-xl bg-[#006d5a] text-sm font-bold text-white disabled:opacity-40">
            {guardando ? 'Publicando…' : 'Publicar y avisar al Club'}
          </button>
          <p className="text-[11px] text-[#7d6c64]">Se cobra en el local. Los inscriptos reciben un recordatorio el día anterior.</p>
        </div>
      )}
      {eventos.length === 0 ? (
        <p className="text-xs text-[#7d6c64]">No hay cursos ni eventos próximos.</p>
      ) : (
        <ul className="divide-y divide-[#f2efeb]">
          {eventos.map((ev) => (
            <li key={ev.id} className="py-2 text-sm">
              <details>
                <summary className="flex cursor-pointer items-center gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-[#3d2c24]">
                      {TIPO_EV[ev.tipo]}: {ev.titulo}
                    </span>
                    <span className="block text-[11px] text-[#7d6c64]">
                      {fmtFechaHora(ev.fecha)} · {ev.inscriptos}/{ev.cupo} anotados · {pesos(ev.precio_gratis)} / {pesos(ev.precio_premium)} / {pesos(ev.precio_gold)}
                    </span>
                  </span>
                </summary>
                <ul className="mt-2 space-y-1 text-xs text-[#3d2c24]">
                  {ev.lista.map((p) => (
                    <li key={p.email}>
                      {p.nombre} · {p.telefono ?? p.email} · {p.precio ? pesos(p.precio) : 'sin cargo'}
                    </li>
                  ))}
                </ul>
                <button type="button" onClick={() => void borrar(ev.id)} className="mt-2 text-xs font-semibold text-[#c2413d] underline">
                  Borrar
                </button>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Bajas({ data, esSocio, onCambio }: { data: PanelClub; esSocio: boolean; onCambio: () => void }) {
  if (!data.bajas.length) return null
  async function marcar(numero: string) {
    try {
      await postJson('/api/egresados/club', { accion: 'reintegrado', numero })
      onCambio()
    } catch (e) {
      errorToast('No se pudo marcar', e)
    }
  }
  return (
    <section className="space-y-2 rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
      <h2 className="flex items-center gap-1.5 text-sm font-bold text-[#3d2c24]">
        <UserMinus className="size-4 text-[#c2413d]" aria-hidden /> Bajas
      </h2>
      <ul className="divide-y divide-[#f2efeb]">
        {data.bajas.map((b) => (
          <li key={b.numero} className="py-2 text-sm">
            <p className="font-semibold text-[#3d2c24]">
              {b.nombre} · <span className="font-mono text-xs">{b.numero}</span>
            </p>
            <p className="text-[11px] text-[#7d6c64]">
              {fmtFecha(b.created_at)} · {b.plan}
              {b.dni ? ` · DNI ${b.dni}` : ''}
              {b.motivo ? ` · “${b.motivo}”` : ''}
            </p>
            {b.usado && <p className="text-[11px] text-[#7d6c64]">Usó en esos días: {b.usado}</p>}
            {b.arrepentimiento && (
              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs font-semibold text-[#c2413d]">
                Arrepentimiento: {b.reintegrado_at ? `reintegrado el ${fmtFecha(b.reintegrado_at)}` : 'hay que devolver el cobro desde Mercado Pago'}
                {!b.reintegrado_at && esSocio && (
                  <button type="button" onClick={() => void marcar(b.numero)} className="rounded-lg px-2 py-1 text-[#006d5a] ring-1 ring-[#ebe6df]">
                    Ya lo devolví
                  </button>
                )}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
