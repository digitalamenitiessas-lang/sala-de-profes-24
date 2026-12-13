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
import useSWR, { mutate as mutateSWR } from 'swr'
import { toast } from 'sonner'
import { Lock, Settings2, ShoppingBag, Tag, AlertTriangle, RefreshCw, Search, BarChart3, Package, ExternalLink, ClipboardList } from 'lucide-react'
import { playSchoolBell } from '@/lib/sounds'
import { useProfileContext } from '@/lib/hooks/use-profile'
import { isManagerOrAbove } from '@/lib/roles'
import { apiFetcher } from '@/lib/swr/fetchers'
import { errorToast, successToast } from '@/lib/toast-helpers'
import { FadeIn, StaggerList, StaggerItem } from '@/components/ui/motion'
import { LoadingState } from '@/components/ui/LoadingState'
import { EmptyState } from '@/components/ui/EmptyState'
import type { EstadoVenta, RespuestaConfigStaff, RespuestaVentasStaff, VentaStaff } from '@/lib/tienda/tipos'
import { VentaCard, type AccionVenta } from './_components/VentaCard'
import { AjustesTienda } from './_components/AjustesTienda'
import { PromosTienda } from './_components/PromosTienda'
import { ProductosTienda } from './_components/ProductosTienda'
import { AgotadosTienda } from './_components/AgotadosTienda'
import { NumerosTienda } from './_components/NumerosTienda'
import { ListaParaVender } from './_components/ListaParaVender'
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

type Panel = 'productos' | 'promos' | 'numeros' | 'ajustes'
/** Pedidos: lo del día a día. Configuración: productos, promos, números y ajustes. */
type Vista = 'pedidos' | 'configuracion'

const PANELES: { key: Panel; label: string; titulo: string; icono: typeof Package }[] = [
  { key: 'productos', label: 'Productos', titulo: 'Productos: así se ven en la web', icono: Package },
  { key: 'promos', label: 'Promos', titulo: 'Promos de la tienda web', icono: Tag },
  { key: 'numeros', label: 'Números', titulo: 'Últimos 7 días', icono: BarChart3 },
  { key: 'ajustes', label: 'Ajustes', titulo: 'Ajustes de la tienda', icono: Settings2 },
]

/** Qué ve hoy el cliente en la web: vendiendo, pausada o fuera de horario. */
function EstadoTiendaWeb({ onAjustes }: { onAjustes: () => void }) {
  const { data } = useSWR<RespuestaConfigStaff>('/api/tienda/config', apiFetcher, { revalidateOnFocus: false })
  const [activando, setActivando] = useState(false)

  // Activa la venta de una. Si falta algo (alias, WhatsApp…), avisa qué y abre Ajustes.
  async function activar() {
    if (activando) return
    setActivando(true)
    try {
      const res = await fetch('/api/tienda/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: { venta_habilitada: true } }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error('No se pudo activar la venta web', {
          description: json.error ?? 'Revisá los Ajustes de la tienda.',
        })
        onAjustes()
        return
      }
      await mutateSWR('/api/tienda/config', json as RespuestaConfigStaff, { revalidate: false })
      successToast('Venta web activada', 'Los clientes ya pueden comprar.')
    } catch (err) {
      errorToast('No se pudo activar la venta web', err)
    } finally {
      setActivando(false)
    }
  }

  if (!data?.web) return null
  const { estado, url, horario } = data.web
  const ui =
    estado === 'abierta'
      ? { punto: 'bg-[#006d5a]', texto: 'La web está vendiendo', sub: horario, bg: 'bg-[#e8f5f1]' }
      : estado === 'fuera_de_horario'
        ? { punto: 'bg-[#d4943a]', texto: 'Fuera de horario: la web no toma pedidos ahora', sub: horario, bg: 'bg-[#fdf6ec]' }
        : { punto: 'bg-[#ea504c]', texto: 'La venta web está pausada', sub: 'Los clientes ven los productos pero no pueden comprar.', bg: 'bg-[#fef2f2]' }
  return (
    <div className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 ${ui.bg}`}>
      <span className={`size-2.5 shrink-0 rounded-full ${ui.punto}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-[#3d2c24]">{ui.texto}</p>
        {ui.sub && <p className="text-[11px] text-[#7d6c64]">{ui.sub}</p>}
      </div>
      {estado === 'pausada' ? (
        <button
          type="button"
          onClick={() => void activar()}
          aria-busy={activando || undefined}
          className="flex h-10 shrink-0 items-center rounded-xl bg-white px-3 text-xs font-semibold text-[#3d2c24] ring-1 ring-[#ebe6df] active:scale-95"
        >
          {activando ? 'Activando…' : 'Activar'}
        </button>
      ) : (
        <a href={url} target="_blank" rel="noreferrer" className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-semibold text-[#006d5a] ring-1 ring-[#ebe6df] active:scale-95">
          <ExternalLink className="size-3.5" aria-hidden />
          Ver la web
        </a>
      )}
    </div>
  )
}

const MENSAJE_OK: Record<AccionVenta, string> = {
  pagado: 'Venta cobrada: pasa a "Para preparar"',
  listo: 'Listo: le avisamos al cliente que pase a retirar',
  en_camino: 'Envío en camino: el cliente lo ve en su ticket',
  retirado: 'Venta entregada',
  cancelado: 'Venta cancelada',
}

export default function TiendaPage() {
  const { profile, loading: cargandoPerfil } = useProfileContext()
  const [tabElegida, setTab] = useState<EstadoVenta | null>(null)
  const [vista, setVista] = useState<Vista>('pedidos')
  const [panel, setPanel] = useState<Panel>('productos')
  const irA = (p: Panel) => {
    setVista('configuracion')
    setPanel(p)
  }
  const [busqueda, setBusqueda] = useState('')
  const ahora = useAhora()

  const puedeVer = ROLES_TIENDA.has(profile?.role ?? '')
  const esManager = isManagerOrAbove(profile?.role)
  // Quien cobra arranca en "Por cobrar"; el resto del equipo, en lo que tiene que preparar.
  const tab: EstadoVenta = tabElegida ?? (esManager ? 'pendiente_pago' : 'pagado')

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
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#3d2c24]">Tienda web</h1>
          <p className="section-label mt-0.5">Pedidos de la web: café, Box y más</p>
        </div>
      </FadeIn>

      {esManager && (
        <>
          <EstadoTiendaWeb onAjustes={() => irA('ajustes')} />
          <div role="tablist" aria-label="Secciones de la tienda" className="grid grid-cols-2 gap-1 rounded-2xl bg-[#f2efeb] p-1">
            {(
              [
                { key: 'pedidos', label: 'Pedidos', Icono: ClipboardList, n: conteos ? (conteos.pendiente_pago ?? 0) + (conteos.pagado ?? 0) : 0 },
                { key: 'configuracion', label: 'Configuración', Icono: Settings2, n: 0 },
              ] as const
            ).map((v) => (
              <button
                key={v.key}
                type="button"
                role="tab"
                aria-selected={vista === v.key}
                onClick={() => setVista(v.key)}
                className={`flex min-h-12 items-center justify-center gap-1.5 rounded-xl text-sm font-semibold ${
                  vista === v.key ? 'bg-white text-[#3d2c24] shadow-sm' : 'text-[#7d6c64]'
                }`}
              >
                <v.Icono className="size-4" aria-hidden />
                {v.label}
                {v.n > 0 && <span className="rounded-full bg-[#fdf6ec] px-1.5 text-[10px] font-bold tabular-nums text-[#d4943a]">{v.n}</span>}
              </button>
            ))}
          </div>
        </>
      )}

      {esManager && vista === 'configuracion' ? (
        <FadeIn>
          <div className="space-y-3">
            <ListaParaVender onIr={(d) => setPanel(d)} />
            <div role="tablist" aria-label="Configuración de la tienda" className="grid grid-cols-4 gap-2">
              {PANELES.map((p) => {
                const activo = panel === p.key
                const Icono = p.icono
                return (
                  <button
                    key={p.key}
                    type="button"
                    role="tab"
                    aria-selected={activo}
                    aria-controls="tienda-panel"
                    onClick={() => setPanel(p.key)}
                    className={`flex h-16 flex-col items-center justify-center gap-1 rounded-2xl text-[11px] font-semibold ring-1 active:scale-95 ${
                      activo ? 'bg-[#3d2c24] text-white ring-[#3d2c24]' : 'bg-white text-[#3d2c24] ring-[#ebe6df]'
                    }`}
                  >
                    <Icono className="size-5" aria-hidden />
                    {p.label}
                  </button>
                )
              })}
            </div>
            <section id="tienda-panel" role="tabpanel" aria-labelledby="tienda-panel-titulo" className="rounded-2xl bg-[#f3efe9] p-3">
              <h2 id="tienda-panel-titulo" className="mb-3 px-1 text-sm font-bold text-[#3d2c24]">
                {PANELES.find((p) => p.key === panel)?.titulo}
              </h2>
              {panel === 'productos' ? (
                <ProductosTienda />
              ) : panel === 'ajustes' ? (
                <AjustesTienda />
              ) : panel === 'promos' ? (
                <PromosTienda />
              ) : (
                <NumerosTienda />
              )}
            </section>
          </div>
        </FadeIn>
      ) : (
      <>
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
      <div role="tablist" aria-label="Estado de las ventas" className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1">
        {TABS.map((t, i) => {
          const n = conteos?.[t.key]
          const activa = t.key === tab
          return (
            <span key={t.key} role="presentation" className="flex shrink-0 items-center gap-1">
            {i > 0 && i < 5 && <span aria-hidden className="text-xs text-[#c9c2b8]">{i === 3 ? 'o' : '›'}</span>}
            {i === 5 && <span aria-hidden className="mx-1 h-6 w-px bg-[#ebe6df]" />}
            <button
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
            </span>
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
      </>
      )}
    </div>
  )
}
