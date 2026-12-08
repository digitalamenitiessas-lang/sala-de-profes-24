'use client'

// ---------------------------------------------------------------------------
// /tienda — Ventas de la tienda web (café, Box y lo que se cargue, desde la landing)
// ---------------------------------------------------------------------------
// El cliente compra en la web → la venta llega acá "Por cobrar" → cuando llega
// el comprobante por WhatsApp un encargado/socio la marca pagada → cuando el
// cliente la retira, cualquiera del equipo (barista incluido) la marca
// entregada. El ticket del cliente en la web se actualiza solo.
// Socio, encargado y barista. Ajustes: solo socio y encargado; los datos de
// cobro (alias, CBU, titular, banco, CUIT y WhatsApp), solo socio.
// ---------------------------------------------------------------------------

import { useEffect, useRef, useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { Lock, Settings2, ShoppingBag, Tag, X, AlertTriangle, RefreshCw, Search, BarChart3 } from 'lucide-react'
import { playSchoolBell } from '@/lib/sounds'
import { useProfileContext } from '@/lib/hooks/use-profile'
import { isManagerOrAbove } from '@/lib/roles'
import { apiFetcher } from '@/lib/swr/fetchers'
import { errorToast, successToast } from '@/lib/toast-helpers'
import { FadeIn, StaggerList, StaggerItem } from '@/components/ui/motion'
import { LoadingState } from '@/components/ui/LoadingState'
import { EmptyState } from '@/components/ui/EmptyState'
import type { EstadoVenta, RespuestaVentasStaff, VentaStaff } from '@/lib/tienda/tipos'
import { VentaCard, type AccionVenta } from './_components/VentaCard'
import { AjustesTienda } from './_components/AjustesTienda'
import { PromosTienda } from './_components/PromosTienda'
import { AgotadosTienda } from './_components/AgotadosTienda'
import { NumerosTienda } from './_components/NumerosTienda'
import { fmtPesos } from './_components/formato'
import { useAhora } from './_components/use-ahora'

const ROLES_TIENDA = new Set(['socio', 'encargado', 'barista'])

const TABS: { key: EstadoVenta; label: string; ayuda: string; vacio: string }[] = [
  {
    key: 'pendiente_pago',
    label: 'Por cobrar',
    ayuda: 'Esperando la transferencia. Marcala pagada solo cuando llegue el comprobante por el monto exacto.',
    vacio: 'No hay ventas esperando pago.',
  },
  {
    key: 'pagado',
    label: 'Para preparar',
    ayuda: 'Ya pagadas. Retiro: armalo y tocá "Está listo" (le avisamos al cliente). Envío: copiá los datos, pedí el Uber Envíos y tocá "Salió el envío".',
    vacio: 'No hay pedidos para preparar.',
  },
  {
    key: 'listo',
    label: 'Listos',
    ayuda: 'Armados, esperando que el cliente pase. Pedile el código y marcalo entregado.',
    vacio: 'No hay pedidos esperando que los retiren.',
  },
  {
    key: 'en_camino',
    label: 'En camino',
    ayuda: 'Envíos que ya salieron. Cuando le llegue al cliente, marcalo "Llegó".',
    vacio: 'No hay envíos en camino.',
  },
  {
    key: 'retirado',
    label: 'Entregados',
    ayuda: 'Ventas cerradas: pagadas y entregadas (en el local o por envío).',
    vacio: 'Todavía no se entregó ninguna venta web.',
  },
  {
    key: 'cancelado',
    label: 'Cancelados',
    ayuda: 'Canceladas por el equipo o vencidas sin pago.',
    vacio: 'No hay ventas canceladas.',
  },
]

const MENSAJE_OK: Record<AccionVenta, string> = {
  pagado: 'Venta cobrada: pasa a "Para preparar"',
  listo: 'Listo: le avisamos al cliente que pase a retirar',
  en_camino: 'Envío en camino: el cliente lo ve en su ticket',
  retirado: 'Venta entregada',
  cancelado: 'Venta cancelada',
}

export default function TiendaPage() {
  const { profile, loading: cargandoPerfil } = useProfileContext()
  const [tab, setTab] = useState<EstadoVenta>('pendiente_pago')
  const [panel, setPanel] = useState<'ajustes' | 'promos' | 'numeros' | null>(null)
  const [busqueda, setBusqueda] = useState('')
  const ahora = useAhora()

  const puedeVer = ROLES_TIENDA.has(profile?.role ?? '')
  const esManager = isManagerOrAbove(profile?.role)

  const { data, error, isLoading, isValidating, mutate } = useSWR<RespuestaVentasStaff>(
    puedeVer ? `/api/tienda/ventas?estado=${tab}` : null,
    apiFetcher,
    { refreshInterval: 30_000 },
  )

  async function accion(
    venta: VentaStaff,
    a: AccionVenta,
    motivo: string | null,
    seguimientoUrl?: string | null,
  ): Promise<boolean> {
    try {
      const res = await fetch(`/api/tienda/ventas/${venta.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ estado: a, motivo, ...(a === 'en_camino' ? { seguimiento_url: seguimientoUrl ?? null } : {}) }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        errorToast(`No se pudo actualizar ${venta.codigo}`, json.error ?? `Error ${res.status}`)
        if (res.status === 409) void mutate()
        return false
      }
      successToast(MENSAJE_OK[a], `${venta.codigo} · ${fmtPesos(venta.total)}`)
      void mutate()
      return true
    } catch (err) {
      errorToast(`No se pudo actualizar ${venta.codigo}`, err)
      return false
    }
  }

  // Pedido nuevo con la pantalla abierta: campana y aviso (la lista se refresca cada 30 s).
  const pendientesAntes = useRef<number | null>(null)
  const pendientes = data?.conteos?.pendiente_pago
  useEffect(() => {
    if (pendientes === undefined) return
    const antes = pendientesAntes.current
    pendientesAntes.current = pendientes
    if (antes !== null && pendientes > antes) {
      playSchoolBell()
      toast.success(pendientes - antes === 1 ? 'Entró un pedido nuevo de la web' : `Entraron ${pendientes - antes} pedidos nuevos de la web`, {
        description: 'Está en "Por cobrar".',
      })
    }
  }, [pendientes])

  if (cargandoPerfil) return <LoadingState />

  if (!puedeVer) {
    return (
      <div className="pb-28">
        <EmptyState
          icon={Lock}
          title="Acceso restringido"
          description="Las ventas de la tienda web las ven socios, encargados y baristas."
        />
      </div>
    )
  }

  const tabActual = TABS.find((t) => t.key === tab) ?? TABS[0]
  const filtro = busqueda.trim().toLowerCase()
  const soloDigitos = filtro.replace(/\D/g, '')
  const ventas = (data?.ventas ?? []).filter(
    (v) =>
      !filtro ||
      v.codigo.toLowerCase().includes(filtro) ||
      v.cliente_nombre.toLowerCase().includes(filtro) ||
      (soloDigitos.length >= 3 && v.cliente_telefono.replace(/\D/g, '').includes(soloDigitos)),
  )
  const conteos = data?.conteos
  const hoy = data?.hoy

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-28">
      <FadeIn>
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#3d2c24]">Tienda web</h1>
            <p className="section-label mt-0.5">Pedidos de la web: café, Box y más</p>
          </div>
          {esManager && (
            <>
              <button
                type="button"
                onClick={() => setPanel((v) => (v === 'numeros' ? null : 'numeros'))}
                aria-expanded={panel === 'numeros'}
                aria-controls="tienda-panel"
                aria-label={panel === 'numeros' ? 'Cerrar los números' : 'Números de la semana'}
                className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-white text-[#3d2c24] ring-1 ring-[#ebe6df] active:scale-95"
              >
                {panel === 'numeros' ? <X className="size-4" aria-hidden /> : <BarChart3 className="size-4" aria-hidden />}
              </button>
              <button
                type="button"
                onClick={() => setPanel((v) => (v === 'promos' ? null : 'promos'))}
                aria-expanded={panel === 'promos'}
                aria-controls="tienda-panel"
                className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-semibold text-[#3d2c24] ring-1 ring-[#ebe6df] active:scale-95"
              >
                {panel === 'promos' ? <X className="size-4" aria-hidden /> : <Tag className="size-4" aria-hidden />}
                {panel === 'promos' ? 'Cerrar' : 'Promos'}
              </button>
              <button
                type="button"
                onClick={() => setPanel((v) => (v === 'ajustes' ? null : 'ajustes'))}
                aria-expanded={panel === 'ajustes'}
                aria-controls="tienda-panel"
                className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-semibold text-[#3d2c24] ring-1 ring-[#ebe6df] active:scale-95"
              >
                {panel === 'ajustes' ? <X className="size-4" aria-hidden /> : <Settings2 className="size-4" aria-hidden />}
                {panel === 'ajustes' ? 'Cerrar' : 'Ajustes'}
              </button>
            </>
          )}
        </div>
      </FadeIn>

      {esManager && panel && (
        <FadeIn>
          <section id="tienda-panel" aria-labelledby="tienda-panel-titulo" className="rounded-2xl bg-[#f3efe9] p-3">
            <h2 id="tienda-panel-titulo" className="mb-3 px-1 text-sm font-bold text-[#3d2c24]">
              {panel === 'ajustes' ? 'Ajustes de la tienda' : panel === 'promos' ? 'Promos de la tienda web' : 'Últimos 7 días'}
            </h2>
            {panel === 'ajustes' ? <AjustesTienda /> : panel === 'promos' ? <PromosTienda /> : <NumerosTienda />}
          </section>
        </FadeIn>
      )}

      {/* Resumen del día */}
      {hoy && conteos && (
        <div className="grid grid-cols-3 gap-2">
          {[
            { label: 'Pedidos hoy', valor: String(hoy.pedidos) },
            { label: 'Cobrado hoy', valor: fmtPesos(hoy.cobrado), extra: hoy.cobrado_mp > 0 ? `${fmtPesos(hoy.cobrado_mp)} por MP` : null },
            { label: 'Por preparar', valor: String(conteos.pagado ?? 0), extra: (conteos.listo ?? 0) > 0 ? `${conteos.listo} esperando retiro` : null },
          ].map((c) => (
            <div key={c.label} className="rounded-2xl bg-white px-3 py-2.5 ring-1 ring-[#ebe6df]">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#a39e97]">{c.label}</p>
              <p className="mt-0.5 font-display text-lg font-bold tabular-nums text-[#3d2c24]">{c.valor}</p>
              {c.extra && <p className="text-[10px] text-[#7d6c64]">{c.extra}</p>}
            </div>
          ))}
        </div>
      )}

      <AgotadosTienda />

      {/* Pestañas */}
      <div role="tablist" aria-label="Estado de las ventas" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {TABS.map((t) => {
          const n = conteos?.[t.key]
          const activa = t.key === tab
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={activa}
              aria-controls="tienda-lista"
              onClick={() => setTab(t.key)}
              className={`min-h-11 shrink-0 ${activa ? 'pill pill-active' : 'pill pill-inactive'}`}
            >
              {t.label}
              {n !== undefined && n > 0 && (
                <span
                  className={`rounded-full px-1.5 text-[10px] font-bold tabular-nums ${
                    activa ? 'bg-white/25 text-white' : t.key === 'pendiente_pago' ? 'bg-[#fdf6ec] text-[#d4943a]' : 'bg-white text-[#7d6c64]'
                  }`}
                >
                  {n}
                </span>
              )}
            </button>
          )
        })}
      </div>

      <div className="flex items-start justify-between gap-3">
        <p className="text-xs text-[#7d6c64]">{tabActual.ayuda}</p>
        <button
          type="button"
          onClick={() => void mutate()}
          aria-label="Actualizar la lista"
          className="flex size-11 shrink-0 items-center justify-center rounded-xl text-[#a39e97] active:scale-95"
        >
          <RefreshCw className={`size-4 ${isValidating ? 'animate-spin' : ''}`} aria-hidden />
        </button>
      </div>

      <label className="flex h-11 items-center gap-2 rounded-xl bg-white px-3 ring-1 ring-[#ebe6df] focus-within:ring-[#006d5a]">
        <Search className="size-4 shrink-0 text-[#a39e97]" aria-hidden />
        <span className="sr-only">Buscar en esta pestaña</span>
        <input
          type="search"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar por código, nombre o teléfono"
          className="min-w-0 flex-1 bg-transparent text-sm text-[#3d2c24] outline-none placeholder:text-[#a39e97]"
        />
      </label>

      <div id="tienda-lista" role="tabpanel" aria-live="polite" aria-busy={isLoading}>
        {isLoading && !data ? (
          <LoadingState message="Cargando ventas..." />
        ) : error && !data ? (
          <div className="rounded-2xl bg-[#fdf6ec] px-4 py-3 ring-1 ring-[#d4943a]/30">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-[#d4943a]">
              <AlertTriangle className="size-4" aria-hidden />
              No se pudieron cargar las ventas web
            </p>
            <p className="mt-0.5 text-xs text-[#7d6c64]">{error instanceof Error ? error.message : 'Probá de nuevo en un rato.'}</p>
          </div>
        ) : ventas.length === 0 ? (
          <EmptyState
            icon={ShoppingBag}
            title="Nada por acá"
            description={filtro ? `Ninguna venta de "${tabActual.label}" coincide con "${busqueda.trim()}".` : tabActual.vacio}
          />
        ) : (
          <StaggerList className="space-y-3">
            {ventas.map((v) => (
              <StaggerItem key={v.id}>
                <VentaCard venta={v} esManager={esManager} ahora={ahora} onAccion={accion} />
              </StaggerItem>
            ))}
          </StaggerList>
        )}
      </div>
    </div>
  )
}
