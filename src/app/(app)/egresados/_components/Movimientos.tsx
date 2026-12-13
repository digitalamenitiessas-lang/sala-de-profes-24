'use client'

// Club LVE — movimientos: cada canje con quién, a qué hora, en qué sucursal,
// con qué plan y quién lo registró. Se actualiza solo cada 30 segundos y se
// puede bajar a una planilla para cruzarlo con otros datos.

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { Download, RefreshCw } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Conteo, MovimientoClub, MovimientosClub } from '@/lib/egresados/club'
import { NOMBRE_CANJE, NOMBRE_SUCURSAL, type PlanClub, type SucursalEgresados, type TipoCanje } from '@/lib/egresados/tipos'
import { postJson } from './util'

const TZ = 'America/Argentina/Buenos_Aires'
const SELECT = 'h-10 min-w-0 rounded-xl bg-white px-2 text-xs font-semibold text-[#3d2c24] ring-1 ring-[#ebe6df] focus:outline-none focus:ring-2 focus:ring-[#006d5a]'
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']

const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-AR')}`
const diaAr = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: TZ })
const restar = (dia: string, n: number) => new Date(new Date(`${dia}T12:00:00Z`).getTime() - n * 86400_000).toISOString().slice(0, 10)
const horaDe = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })
const diaCorto = (dia: string) => `${DIAS[new Date(`${dia}T12:00:00Z`).getUTCDay()]} ${dia.slice(8, 10)}/${dia.slice(5, 7)}`

type Periodo = 'hoy' | 'ayer' | 'semana' | 'mes' | 'rango'
type Filtros = { desde: string; hasta: string; sucursal: string; tipo: string; persona: string }

function rango(p: Periodo, hoy: string): { desde: string; hasta: string } {
  if (p === 'ayer') return { desde: restar(hoy, 1), hasta: restar(hoy, 1) }
  if (p === 'semana') return { desde: restar(hoy, 6), hasta: hoy }
  if (p === 'mes') return { desde: `${hoy.slice(0, 8)}01`, hasta: hoy }
  return { desde: hoy, hasta: hoy }
}

function bajarPlanilla(filas: MovimientoClub[], planes: PlanClub[], nombre: string) {
  const plan = (m: MovimientoClub) => (m.persona === 'abanderado' ? 'Abanderado' : (planes.find((p) => p.id === m.plan)?.nombre ?? ''))
  const celda = (v: string | number | null) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const cab = ['Día', 'Hora', 'Sucursal', 'Persona', 'DNI', 'Tipo de socio', 'Plan', 'Qué canjeó', 'Detalle', 'Valor de lista', 'Registró', 'Anulado', 'Id de la persona', 'Id del canje']
  const lineas = filas.map((m) =>
    [m.dia, horaDe(m.fecha), NOMBRE_SUCURSAL[m.sucursal], m.nombre, m.dni, m.persona, plan(m), NOMBRE_CANJE[m.tipo], m.detalle, m.monto, m.registrado_por, m.anulado ? 'sí' : 'no', m.egresado_id, m.id]
      .map(celda)
      .join(';'),
  )
  // BOM para que Excel abra bien los acentos.
  const blob = new Blob(['﻿' + [cab.map(celda).join(';'), ...lineas].join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = nombre
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

export function Movimientos({ planes }: { planes: PlanClub[] }) {
  const hoy = diaAr()
  const [periodo, setPeriodo] = useState<Periodo>('hoy')
  const [propio, setPropio] = useState({ desde: hoy, hasta: hoy })
  const [sucursal, setSucursal] = useState('')
  const [tipo, setTipo] = useState('')
  const [persona, setPersona] = useState('')
  const [ver, setVer] = useState(40)

  const filtros: Filtros = useMemo(() => {
    const r = periodo === 'rango' ? propio : rango(periodo, hoy)
    return { ...r, sucursal, tipo, persona }
  }, [periodo, propio, hoy, sucursal, tipo, persona])

  const { data, error, isValidating, mutate } = useSWR<MovimientosClub>(
    ['club-movimientos', filtros],
    ([, f]: [string, Filtros]) => postJson<MovimientosClub>('/api/egresados/club', { accion: 'movimientos', ...f }),
    { refreshInterval: 30_000, keepPreviousData: true, shouldRetryOnError: false },
  )

  const nombrePlan = (clave: string) => (clave === 'abanderado' ? 'Abanderados' : clave === 'sin dato' ? 'Sin dato' : (planes.find((p) => p.id === clave)?.nombre ?? clave))
  const r = data?.resumen
  const variosDias = !!data && data.desde !== data.hasta
  const horas = useMemo(() => {
    if (!r?.por_hora.length) return []
    const m = new Map(r.por_hora.map((h) => [Number(h.clave), h.cantidad]))
    const min = Math.min(7, ...m.keys())
    const max = Math.max(21, ...m.keys())
    return Array.from({ length: max - min + 1 }, (_, i) => ({ clave: `${min + i}`, cantidad: m.get(min + i) ?? 0 }))
  }, [r])

  return (
    <section className="space-y-3 rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-[#3d2c24]">Movimientos</h2>
          <p className="text-[11px] text-[#7d6c64]">Quién canjeó qué, a qué hora y en qué sucursal. Se actualiza solo.</p>
        </div>
        <div className="flex shrink-0 gap-1">
          <button type="button" onClick={() => void mutate()} aria-label="Actualizar" className="flex size-10 items-center justify-center rounded-xl text-[#006d5a] ring-1 ring-[#ebe6df]">
            <RefreshCw className={cn('size-4', isValidating && 'animate-spin')} aria-hidden />
          </button>
          <button
            type="button"
            disabled={!data?.filas.length}
            onClick={() => data && bajarPlanilla(data.filas, planes, `club-canjes-${data.desde}-a-${data.hasta}.csv`)}
            className="flex h-10 items-center gap-1 rounded-xl px-3 text-xs font-semibold text-[#006d5a] ring-1 ring-[#ebe6df] disabled:opacity-40"
          >
            <Download className="size-4" aria-hidden /> Planilla
          </button>
        </div>
      </div>

      <div className="grid grid-cols-5 gap-1 rounded-xl bg-[#f2efeb] p-1" role="group" aria-label="Período">
        {([['hoy', 'Hoy'], ['ayer', 'Ayer'], ['semana', '7 días'], ['mes', 'Mes'], ['rango', 'Fechas']] as [Periodo, string][]).map(([k, t]) => (
          <button key={k} type="button" aria-pressed={periodo === k} onClick={() => { setPeriodo(k); setVer(40) }} className={cn('min-h-10 rounded-lg text-xs font-semibold', periodo === k ? 'bg-white text-[#006d5a] shadow-sm' : 'text-[#7d6c64]')}>
            {t}
          </button>
        ))}
      </div>
      {periodo === 'rango' && (
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1 text-[11px] font-semibold text-[#7d6c64]">
            <span>Desde</span>
            <input type="date" max={propio.hasta} value={propio.desde} onChange={(e) => e.target.value && setPropio({ ...propio, desde: e.target.value })} className={cn(SELECT, 'w-full')} />
          </label>
          <label className="space-y-1 text-[11px] font-semibold text-[#7d6c64]">
            <span>Hasta</span>
            <input type="date" min={propio.desde} max={hoy} value={propio.hasta} onChange={(e) => e.target.value && setPropio({ ...propio, hasta: e.target.value })} className={cn(SELECT, 'w-full')} />
          </label>
        </div>
      )}
      <div className="grid grid-cols-3 gap-2">
        <select aria-label="Sucursal" value={sucursal} onChange={(e) => setSucursal(e.target.value)} className={SELECT}>
          <option value="">Las dos sucursales</option>
          {(Object.keys(NOMBRE_SUCURSAL) as SucursalEgresados[]).map((s) => <option key={s} value={s}>{NOMBRE_SUCURSAL[s]}</option>)}
        </select>
        <select aria-label="Qué canjeó" value={tipo} onChange={(e) => setTipo(e.target.value)} className={SELECT}>
          <option value="">Todo</option>
          {(Object.keys(NOMBRE_CANJE) as TipoCanje[]).map((t) => <option key={t} value={t}>{NOMBRE_CANJE[t]}</option>)}
        </select>
        <select aria-label="Quiénes" value={persona} onChange={(e) => setPersona(e.target.value)} className={SELECT}>
          <option value="">Todos</option>
          <option value="egresado">Club</option>
          <option value="abanderado">Abanderados</option>
        </select>
      </div>

      {error && <p className="rounded-xl bg-[#fef2f2] px-3 py-2 text-xs text-[#c2413d]">{error.message}</p>}
      {!data && !error && <p className="py-6 text-center text-xs text-[#7d6c64]">Cargando movimientos…</p>}

      {data && r && (
        <>
          <div className="grid grid-cols-4 gap-2">
            <Dato titulo="Canjes" valor={String(r.canjes)} />
            <Dato titulo="Cafés" valor={String(r.cafes)} />
            <Dato titulo="Personas" valor={String(r.personas)} />
            <Dato titulo="A precio de lista" valor={pesos(r.valor)} />
          </div>

          {r.canjes === 0 ? (
            <p className="rounded-xl bg-[#f9f7f4] px-3 py-4 text-center text-xs text-[#7d6c64]">No hubo canjes en este período con estos filtros.</p>
          ) : (
            <>
              <Columnas titulo="Por hora" datos={horas} etiqueta={(c) => `${c} h`} />
              {variosDias && <Columnas titulo="Por día" datos={r.por_dia} etiqueta={(c) => diaCorto(c)} cadaTanto />}
              <div className="grid gap-3 sm:grid-cols-2">
                <Barras titulo="Por sucursal" datos={r.por_sucursal} nombre={(c) => NOMBRE_SUCURSAL[c as SucursalEgresados] ?? c} total={r.canjes} />
                <Barras titulo="Por plan" datos={r.por_plan} nombre={nombrePlan} total={r.canjes} />
                <Barras titulo="Qué canjearon" datos={r.por_tipo} nombre={(c) => NOMBRE_CANJE[c as TipoCanje] ?? c} total={r.canjes} />
                <Barras titulo="Quién registró" datos={r.por_caja} nombre={(c) => c} total={r.canjes} />
              </div>
              <Barras titulo="Los que más vinieron" datos={r.por_persona.map((p) => ({ clave: p.nombre, cantidad: p.cantidad }))} nombre={(c) => c} total={r.por_persona[0]?.cantidad ?? 1} />
            </>
          )}

          {data.filas.length > 0 && (
            <div className="space-y-1">
              <h3 className="text-xs font-bold text-[#3d2c24]">Detalle ({data.filas.length}{data.recortado ? '+' : ''})</h3>
              <ul className="divide-y divide-[#f5f0ea] rounded-xl ring-1 ring-[#ebe6df]">
                {data.filas.slice(0, ver).map((m) => (
                  <li key={m.id} className={cn('flex items-start gap-3 px-3 py-2', m.anulado && 'opacity-50')}>
                    <div className="w-12 shrink-0 text-center">
                      <p className="text-sm font-bold tabular-nums text-[#3d2c24]">{horaDe(m.fecha)}</p>
                      {variosDias && <p className="text-[10px] text-[#7d6c64]">{m.dia.slice(8, 10)}/{m.dia.slice(5, 7)}</p>}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-[#3d2c24]">
                        {m.nombre} · {NOMBRE_CANJE[m.tipo]}{m.anulado ? ' (anulado)' : ''}
                      </p>
                      <p className="truncate text-[11px] text-[#7d6c64]">
                        {NOMBRE_SUCURSAL[m.sucursal]} · {m.persona === 'abanderado' ? 'Abanderado' : nombrePlan(m.plan ?? 'sin dato')}
                        {m.dni ? ` · DNI ${m.dni}` : ''}
                        {m.detalle ? ` · ${m.detalle}` : ''} · registró {m.registrado_por}
                      </p>
                    </div>
                    {m.monto > 0 && <p className="shrink-0 text-xs font-semibold tabular-nums text-[#3d2c24]">{pesos(m.monto)}</p>}
                  </li>
                ))}
              </ul>
              {data.filas.length > ver && (
                <button type="button" onClick={() => setVer(ver + 100)} className="min-h-10 w-full rounded-xl text-xs font-semibold text-[#006d5a] ring-1 ring-[#ebe6df]">
                  Ver más ({data.filas.length - ver} restantes)
                </button>
              )}
              {data.recortado && <p className="text-[11px] text-[#8a5410]">Hay más de {data.filas.length} canjes: achicá las fechas para verlos todos.</p>}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function Dato({ titulo, valor }: { titulo: string; valor: string }) {
  return (
    <div className="rounded-xl bg-[#f9f7f4] px-2 py-2 text-center">
      <p className="truncate text-lg font-black tabular-nums text-[#3d2c24]">{valor}</p>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-[#7d6c64]">{titulo}</p>
    </div>
  )
}

/** Columnas verticales (por hora o por día). */
function Columnas({ titulo, datos, etiqueta, cadaTanto }: { titulo: string; datos: Conteo[]; etiqueta: (clave: string) => string; cadaTanto?: boolean }) {
  const max = Math.max(1, ...datos.map((d) => d.cantidad))
  const paso = cadaTanto ? Math.ceil(datos.length / 7) : 2
  return (
    <div className="space-y-1">
      <h3 className="text-xs font-bold text-[#3d2c24]">{titulo}</h3>
      <div className="flex h-24 items-end gap-0.5" role="img" aria-label={`${titulo}: ${datos.filter((d) => d.cantidad).map((d) => `${etiqueta(d.clave)} ${d.cantidad}`).join(', ')}`}>
        {datos.map((d) => (
          <div key={d.clave} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-0.5" title={`${etiqueta(d.clave)}: ${d.cantidad}`}>
            {d.cantidad > 0 && <span className="text-[9px] font-semibold tabular-nums text-[#3d2c24]">{d.cantidad}</span>}
            <div className={cn('w-full rounded-t', d.cantidad ? 'bg-[#006d5a]' : 'bg-[#ebe6df]')} style={{ height: d.cantidad ? `${Math.max(6, (d.cantidad / max) * 72)}px` : '2px' }} />
          </div>
        ))}
      </div>
      <div className="flex gap-0.5" aria-hidden>
        {datos.map((d, i) => (
          <span key={d.clave} className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center text-[9px] text-[#7d6c64]">
            {i % paso === 0 ? (cadaTanto ? etiqueta(d.clave).slice(4) : d.clave) : ''}
          </span>
        ))}
      </div>
    </div>
  )
}

/** Barras horizontales con nombre, cantidad y porcentaje. */
function Barras({ titulo, datos, nombre, total }: { titulo: string; datos: Conteo[]; nombre: (clave: string) => string; total: number }) {
  if (datos.length === 0) return null
  return (
    <div className="space-y-1">
      <h3 className="text-xs font-bold text-[#3d2c24]">{titulo}</h3>
      <ul className="space-y-1">
        {datos.slice(0, 8).map((d) => (
          <li key={d.clave} className="text-[11px] text-[#3d2c24]">
            <div className="flex justify-between gap-2">
              <span className="truncate">{nombre(d.clave)}</span>
              <span className="shrink-0 font-semibold tabular-nums">{d.cantidad}</span>
            </div>
            <div className="h-1.5 rounded-full bg-[#f2efeb]">
              <div className="h-1.5 rounded-full bg-[#006d5a]" style={{ width: `${Math.max(3, Math.round((d.cantidad / Math.max(1, total)) * 100))}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
