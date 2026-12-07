'use client'

import { useId, useState, type ReactNode } from 'react'
import useSWR from 'swr'
import { AlertTriangle, Loader2, Pause, Pencil, Play, Plus, Tag, Trash2 } from 'lucide-react'
import { apiFetcher } from '@/lib/swr/fetchers'
import { errorToast, successToast } from '@/lib/toast-helpers'
import { cn } from '@/lib/utils'
import type { PromoBody, PromoStaff, TipoPromo } from '@/lib/tienda/tipos'
import { fmtFechaHora, fmtPesos } from './formato'

// ---------------------------------------------------------------------------
// Promos de la tienda web (socio y encargado)
// ---------------------------------------------------------------------------
// Sin código: se aplica sola en la web. Con código: solo si el cliente lo
// escribe (sirve para influencers, egresados o una campaña). Por pedido se
// aplica una sola: la que más descuenta. El descuento lo calcula la base.
// ---------------------------------------------------------------------------

type Respuesta = { promos: PromoStaff[]; productos: Array<{ id: string; nombre: string }> }

const INPUT =
  'h-11 w-full rounded-xl border border-[#ebe6df] bg-white px-3 text-sm text-[#3d2c24] placeholder:text-[#a39e97] focus:border-[#006d5a] focus:outline-none focus:ring-1 focus:ring-[#006d5a]'

const TIPOS: Array<{ id: TipoPromo; label: string; ayuda: string }> = [
  { id: 'porcentaje', label: '% de descuento', ayuda: 'Ej.: 15% en el café.' },
  { id: 'monto', label: '$ de descuento', ayuda: 'Ej.: $ 3.000 menos en el Box.' },
  { id: 'lleva_paga', label: 'Llevá y pagá', ayuda: 'Ej.: 2x1 o 3x2 (paga las más baratas).' },
  { id: 'envio_gratis', label: 'Envío gratis', ayuda: 'Descuenta el costo del envío.' },
]

function Campo({ label, ayuda, children }: { label: string; ayuda?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[11px] font-semibold text-[#7d6c64]">{label}</label>
      {children(id)}
      {ayuda && <p className="mt-0.5 text-[10px] text-[#a39e97]">{ayuda}</p>}
    </div>
  )
}

/** "15% en Café · desde 2 unidades" */
export function resumenPromo(p: Pick<PromoStaff, 'tipo' | 'valor' | 'lleva' | 'paga' | 'producto_nombre' | 'min_unidades'>): string {
  const que = p.producto_nombre ?? 'todo el pedido'
  const base =
    p.tipo === 'porcentaje'
      ? `${p.valor}% en ${que}`
      : p.tipo === 'monto'
        ? `${fmtPesos(p.valor)} menos en ${que}`
        : p.tipo === 'lleva_paga'
          ? `${p.lleva}x${p.paga} en ${que}`
          : `Envío gratis${p.producto_nombre ? ` comprando ${p.producto_nombre}` : ''}`
  return p.min_unidades > 1 ? `${base} · desde ${p.min_unidades} unidades` : base
}

function estadoPromo(p: PromoStaff, ahora: number): { label: string; color: string } {
  if (!p.activa) return { label: 'Pausada', color: '#a39e97' }
  if (p.hasta && new Date(p.hasta).getTime() <= ahora) return { label: 'Vencida', color: '#ea504c' }
  if (p.desde && new Date(p.desde).getTime() > ahora) return { label: 'Programada', color: '#2f6fb0' }
  if (p.usos_max !== null && p.usos >= p.usos_max) return { label: 'Agotada', color: '#ea504c' }
  return { label: 'Vigente', color: '#006d5a' }
}

/** ISO → valor de <input type="datetime-local"> en hora local */
function aLocal(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function FormPromo({
  inicial,
  productos,
  onListo,
  onCancelar,
}: {
  inicial: PromoStaff | null
  productos: Respuesta['productos']
  onListo: () => void
  onCancelar: () => void
}) {
  const [nombre, setNombre] = useState(inicial?.nombre ?? '')
  const [descripcion, setDescripcion] = useState(inicial?.descripcion ?? '')
  const [tipo, setTipo] = useState<TipoPromo>(inicial?.tipo ?? 'porcentaje')
  const [valor, setValor] = useState(inicial && inicial.valor > 0 ? String(inicial.valor) : '')
  const [lleva, setLleva] = useState(String(inicial?.lleva ?? 2))
  const [paga, setPaga] = useState(String(inicial?.paga ?? 1))
  const [productoId, setProductoId] = useState(inicial?.producto_id ?? '')
  const [codigo, setCodigo] = useState(inicial?.codigo ?? '')
  const [minimo, setMinimo] = useState(String(inicial?.min_unidades ?? 1))
  const [desde, setDesde] = useState(aLocal(inicial?.desde ?? null))
  const [hasta, setHasta] = useState(aLocal(inicial?.hasta ?? null))
  const [usosMax, setUsosMax] = useState(inicial?.usos_max ? String(inicial.usos_max) : '')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function guardar() {
    setError(null)
    const body: PromoBody = {
      nombre: nombre.trim(),
      descripcion: descripcion.trim() || null,
      tipo,
      valor: tipo === 'porcentaje' || tipo === 'monto' ? Number(valor.replace(/[$.\s]/g, '').replace(',', '.')) : 0,
      lleva: tipo === 'lleva_paga' ? Number(lleva) : null,
      paga: tipo === 'lleva_paga' ? Number(paga) : null,
      producto_id: productoId || null,
      codigo: codigo.trim() || null,
      min_unidades: Number(minimo) || 1,
      desde: desde ? new Date(desde).toISOString() : null,
      hasta: hasta ? new Date(hasta).toISOString() : null,
      usos_max: usosMax.trim() ? Number(usosMax) : null,
    }
    setGuardando(true)
    try {
      const res = await fetch(inicial ? `/api/tienda/promos/${inicial.id}` : '/api/tienda/promos', {
        method: inicial ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error ?? `Error ${res.status}`)
        return
      }
      successToast(inicial ? 'Promo guardada' : 'Promo creada', body.codigo ? `Código ${body.codigo.toUpperCase()}` : 'Se aplica sola en la web')
      onListo()
    } catch (err) {
      errorToast('No se pudo guardar la promo', err)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void guardar()
      }}
      className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-[#ebe6df]"
    >
      <p className="text-sm font-bold text-[#3d2c24]">{inicial ? 'Editar promo' : 'Promo nueva'}</p>
      <Campo label="Nombre" ayuda="Se ve en la web y en el ticket. Ej.: Semana del café.">
        {(id) => <input id={id} value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={80} className={INPUT} />}
      </Campo>
      <Campo label="Tipo">
        {(id) => (
          <select id={id} value={tipo} onChange={(e) => setTipo(e.target.value as TipoPromo)} className={INPUT}>
            {TIPOS.map((t) => (
              <option key={t.id} value={t.id}>{t.label}</option>
            ))}
          </select>
        )}
      </Campo>
      <p className="-mt-2 text-[10px] text-[#a39e97]">{TIPOS.find((t) => t.id === tipo)?.ayuda}</p>
      {(tipo === 'porcentaje' || tipo === 'monto') && (
        <Campo label={tipo === 'porcentaje' ? 'Porcentaje' : 'Pesos de descuento'}>
          {(id) => (
            <input id={id} value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal" placeholder={tipo === 'porcentaje' ? '15' : '3000'} className={INPUT} />
          )}
        </Campo>
      )}
      {tipo === 'lleva_paga' && (
        <div className="grid grid-cols-2 gap-2">
          <Campo label="Llevá">
            {(id) => <input id={id} type="number" min={2} max={20} value={lleva} onChange={(e) => setLleva(e.target.value)} className={INPUT} />}
          </Campo>
          <Campo label="Pagá">
            {(id) => <input id={id} type="number" min={1} max={19} value={paga} onChange={(e) => setPaga(e.target.value)} className={INPUT} />}
          </Campo>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Campo label="Producto">
          {(id) => (
            <select id={id} value={productoId} onChange={(e) => setProductoId(e.target.value)} className={INPUT}>
              <option value="">Todo el pedido</option>
              {productos.map((p) => (
                <option key={p.id} value={p.id}>{p.nombre}</option>
              ))}
            </select>
          )}
        </Campo>
        <Campo label="Mínimo de unidades">
          {(id) => <input id={id} type="number" min={1} max={50} value={minimo} onChange={(e) => setMinimo(e.target.value)} className={INPUT} />}
        </Campo>
      </div>
      <Campo label="Código (opcional)" ayuda="Vacío: se aplica sola. Con código (ej. EGRESADOS10): solo si el cliente lo escribe.">
        {(id) => (
          <input id={id} value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase().replace(/\s/g, ''))} maxLength={30} autoCapitalize="characters" className={cn(INPUT, 'font-mono')} />
        )}
      </Campo>
      <div className="grid grid-cols-2 gap-2">
        <Campo label="Desde (opcional)">
          {(id) => <input id={id} type="datetime-local" value={desde} onChange={(e) => setDesde(e.target.value)} className={INPUT} />}
        </Campo>
        <Campo label="Hasta (opcional)">
          {(id) => <input id={id} type="datetime-local" value={hasta} onChange={(e) => setHasta(e.target.value)} className={INPUT} />}
        </Campo>
      </div>
      <Campo label="Tope de usos (opcional)" ayuda="Ej.: 50 pedidos. Vacío: sin tope.">
        {(id) => <input id={id} type="number" min={1} value={usosMax} onChange={(e) => setUsosMax(e.target.value)} className={INPUT} />}
      </Campo>
      <Campo label="Descripción (opcional)" ayuda="Se ve en la web debajo del nombre.">
        {(id) => (
          <textarea id={id} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} maxLength={300} rows={2} className={cn(INPUT, 'h-auto py-2')} />
        )}
      </Campo>
      {error && (
        <p className="flex items-start gap-1.5 rounded-xl bg-[#fef2f2] px-3 py-2 text-xs font-semibold text-[#ea504c]">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={onCancelar} disabled={guardando} className="flex h-11 flex-1 items-center justify-center rounded-xl bg-[#f3efe9] text-xs font-semibold text-[#7d6c64]">
          Cancelar
        </button>
        <button type="submit" disabled={guardando} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#3d2c24] text-xs font-semibold text-white disabled:opacity-60">
          {guardando && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
          Guardar promo
        </button>
      </div>
    </form>
  )
}

export function PromosTienda() {
  const { data, error, isLoading, mutate } = useSWR<Respuesta>('/api/tienda/promos', apiFetcher)
  const [editando, setEditando] = useState<PromoStaff | 'nueva' | null>(null)
  const [ocupada, setOcupada] = useState<string | null>(null)
  const ahora = Date.now()

  async function cambiar(p: PromoStaff, metodo: 'PATCH' | 'DELETE') {
    if (metodo === 'DELETE' && !window.confirm(`¿Borrar la promo "${p.nombre}"? Las ventas que la usaron la siguen mostrando.`)) return
    setOcupada(p.id)
    try {
      const res = await fetch(`/api/tienda/promos/${p.id}`, {
        method: metodo,
        headers: { 'Content-Type': 'application/json' },
        body: metodo === 'PATCH' ? JSON.stringify({ activa: !p.activa }) : undefined,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? `Error ${res.status}`)
      void mutate()
    } catch (err) {
      errorToast('No se pudo cambiar la promo', err)
    } finally {
      setOcupada(null)
    }
  }

  if (isLoading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="size-5 animate-spin text-[#006d5a]" aria-label="Cargando promos" />
      </div>
    )
  }
  if (error || !data) {
    return (
      <p className="flex items-start gap-1.5 rounded-xl bg-[#fef2f2] px-3 py-2 text-xs font-semibold text-[#ea504c]">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {error instanceof Error ? error.message : 'No se pudieron cargar las promos.'}
      </p>
    )
  }

  if (editando) {
    return (
      <FormPromo
        inicial={editando === 'nueva' ? null : editando}
        productos={data.productos}
        onCancelar={() => setEditando(null)}
        onListo={() => {
          setEditando(null)
          void mutate()
        }}
      />
    )
  }

  return (
    <div className="space-y-3">
      <p className="px-1 text-[11px] text-[#7d6c64]">
        Sin código se aplican solas en la web. Con código, solo si el cliente lo escribe. Por pedido se aplica una: la que más descuenta.
      </p>
      <button
        type="button"
        onClick={() => setEditando('nueva')}
        className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-[#006d5a] text-xs font-semibold text-white active:scale-95"
      >
        <Plus className="size-3.5" aria-hidden />
        Promo nueva
      </button>
      {data.promos.length === 0 && <p className="px-1 text-xs text-[#a39e97]">Todavía no hay promos.</p>}
      {data.promos.map((p) => {
        const est = estadoPromo(p, ahora)
        return (
          <article key={p.id} className="rounded-2xl bg-white p-3.5 ring-1 ring-[#ebe6df]">
            <div className="flex items-start gap-2">
              <Tag className="mt-0.5 size-4 shrink-0 text-[#d4943a]" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#3d2c24]">
                  {p.nombre}
                  <span className="ml-2 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase" style={{ color: est.color, backgroundColor: `${est.color}1a` }}>
                    {est.label}
                  </span>
                </p>
                <p className="text-xs text-[#7d6c64]">{resumenPromo(p)}</p>
                <p className="mt-0.5 text-[11px] text-[#a39e97]">
                  {p.codigo ? <>Código <span className="font-mono font-semibold text-[#3d2c24]">{p.codigo}</span></> : 'Automática'}
                  {' · '}usada {p.usos}{p.usos_max ? ` de ${p.usos_max}` : ''} {p.usos === 1 ? 'vez' : 'veces'}
                  {p.hasta ? ` · hasta ${fmtFechaHora(p.hasta)}` : ''}
                </p>
              </div>
            </div>
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={() => setEditando(p)} className="flex h-9 flex-1 items-center justify-center gap-1 rounded-lg bg-[#f3efe9] text-[11px] font-semibold text-[#3d2c24]">
                <Pencil className="size-3.5" aria-hidden /> Editar
              </button>
              <button type="button" disabled={ocupada === p.id} onClick={() => void cambiar(p, 'PATCH')} className="flex h-9 flex-1 items-center justify-center gap-1 rounded-lg bg-[#f3efe9] text-[11px] font-semibold text-[#3d2c24] disabled:opacity-60">
                {p.activa ? <Pause className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
                {p.activa ? 'Pausar' : 'Reactivar'}
              </button>
              <button type="button" disabled={ocupada === p.id} onClick={() => void cambiar(p, 'DELETE')} aria-label={`Borrar ${p.nombre}`} className="flex h-9 w-10 items-center justify-center rounded-lg text-[#ea504c] ring-1 ring-[#ea504c]/30 disabled:opacity-60">
                <Trash2 className="size-3.5" aria-hidden />
              </button>
            </div>
          </article>
        )
      })}
    </div>
  )
}
