'use client'

// ---------------------------------------------------------------------------
// /egresados — Egresados LVE (abanderados). El padrón vive en Santa Fe y vale
// en las dos sucursales. En la 24 esta pantalla solo escanea y muestra los
// consumos de la sucursal; el padrón se maneja desde Santa Fe.
// Escanear: socio, encargado, barista y runner. Padrón y contenido: socio y
// encargado. Reglamento y ajustes: socio.
// ---------------------------------------------------------------------------

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import useSWR from 'swr'
import { Award, Crown, ExternalLink, FileSignature, History, Instagram, Lock, Megaphone, ScanLine, Users } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useProfileContext } from '@/lib/hooks/use-profile'
import { isManagerOrAbove } from '@/lib/roles'
import { apiFetcher } from '@/lib/swr/fetchers'
import { LoadingState } from '@/components/ui/LoadingState'
import { EmptyState } from '@/components/ui/EmptyState'
import type { PanelEgresados } from '@/lib/egresados/tipos'
import type { PanelRedes } from '@/lib/egresados/redes-tipos'
import { Escaner } from './_components/Escaner'
import { Padron } from './_components/Padron'
import { Contenido } from './_components/Contenido'
import { Canjes } from './_components/Canjes'
import { Reglamento } from './_components/Reglamento'
import { Club } from './_components/Club'
import { ConexionInstagram } from './_components/Redes'

const ROLES = new Set(['socio', 'encargado', 'barista', 'runner'])

type Tab = 'escanear' | 'padron' | 'contenido' | 'canjes' | 'reglamento' | 'club' | 'instagram'
/** Mostrador: lo de la caja (todo el equipo). Gestión: padrón, contenido, club, reglamento e Instagram. */
type Area = 'mostrador' | 'gestion'
const AREA_DE: Record<Tab, Area> = {
  escanear: 'mostrador',
  canjes: 'mostrador',
  padron: 'gestion',
  contenido: 'gestion',
  club: 'gestion',
  reglamento: 'gestion',
  instagram: 'gestion',
}

export default function EgresadosPage() {
  const { profile, loading } = useProfileContext()
  const puedeVer = ROLES.has(profile?.role ?? '')
  const esManager = isManagerOrAbove(profile?.role)
  const esSocio = profile?.role === 'socio'
  const [tab, setTab] = useState<Tab>('escanear')
  const { data, error, mutate } = useSWR<PanelEgresados>(puedeVer ? '/api/egresados' : null, apiFetcher)
  // Redes y menciones van aparte: si fallan, el resto del panel sigue andando.
  const { data: redes, mutate: mutRedes } = useSWR<PanelRedes>(
    data?.modo === 'central' && esManager ? '/api/egresados/redes' : null,
    apiFetcher,
    { shouldRetryOnError: false },
  )
  const recargar = () => {
    void mutate()
    void mutRedes()
  }

  // Vuelta de la conexión con Instagram (Meta redirige a /egresados?instagram=…)
  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    const ok = p.get('instagram')
    const err = p.get('instagram_error')
    if (!ok && !err) return
    if (ok) toast.success('Instagram de LVE conectado')
    if (err) toast.error(err, { duration: 10000 })
    setTimeout(() => setTab('instagram'), 0)
    window.history.replaceState({}, '', window.location.pathname)
  }, [])

  if (loading) return <LoadingState />
  if (!puedeVer) {
    return <EmptyState icon={Lock} title="Sin acceso" description="Esta sección es para el equipo de caja y los encargados." />
  }

  const central = data?.modo === 'central' ? data : null
  const porRevisar = central?.contenidos.filter((c) => c.estado === 'enviado').length ?? 0
  const conGestion = Boolean(central && esManager)
  const area: Area = conGestion ? AREA_DE[tab] : 'mostrador'
  type ItemTab = { key: Tab; label: string; icon: typeof ScanLine; badge?: number }
  const tabsMostrador: ItemTab[] = [
    { key: 'escanear', label: 'Escanear', icon: ScanLine },
    { key: 'canjes', label: 'Consumos', icon: History },
  ]
  const tabsGestion: ItemTab[] = [
    { key: 'padron', label: 'Padrón', icon: Users },
    { key: 'contenido', label: 'Contenido', icon: Megaphone, badge: porRevisar },
    { key: 'club', label: 'Club', icon: Crown },
    { key: 'reglamento', label: 'Reglamento', icon: FileSignature },
    { key: 'instagram', label: 'Instagram', icon: Instagram },
  ]
  const tabs = area === 'gestion' ? tabsGestion : tabsMostrador

  return (
    <div className="mx-auto max-w-2xl space-y-4 px-4 pb-28 pt-4">
      <header className="flex items-start gap-3">
        <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#005938] text-white">
          <Award className="size-6" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold text-[#3d2c24]">Egresados LVE</h1>
          <p className="text-xs text-[#7d6c64]">
            Abanderados y Club de egresados, con libreta y QR. Valen en Santa Fe y en la 24.
            {data?.modo === 'sucursal' && ' El padrón se maneja desde la Sala de Profes de Santa Fe.'}
          </p>
        </div>
        {data && (
          <a
            href={`${data.sitio}/libreta`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-10 shrink-0 items-center gap-1 rounded-xl px-3 text-xs font-semibold text-[#006d5a] ring-1 ring-[#ebe6df]"
          >
            Libreta <ExternalLink className="size-3.5" aria-hidden />
          </a>
        )}
      </header>

      {conGestion && (
        <div role="tablist" aria-label="Áreas" className="grid grid-cols-2 gap-1 rounded-2xl bg-[#3d2c24]/5 p-1">
          {(
            [
              { key: 'mostrador', label: 'Mostrador', ayuda: 'Escanear y consumos', inicio: 'escanear' },
              { key: 'gestion', label: 'Gestión', ayuda: 'Padrón, contenido y club', inicio: 'padron' },
            ] as const
          ).map((a) => (
            <button
              key={a.key}
              type="button"
              role="tab"
              aria-selected={area === a.key}
              onClick={() => area !== a.key && setTab(a.inicio)}
              className={cn(
                'relative flex min-h-12 flex-col items-center justify-center rounded-xl',
                area === a.key ? 'bg-[#005938] text-white shadow-sm' : 'text-[#3d2c24]',
              )}
            >
              <span className="text-sm font-bold">{a.label}</span>
              <span className={cn('text-[10px]', area === a.key ? 'text-white/80' : 'text-[#7d6c64]')}>{a.ayuda}</span>
              {a.key === 'gestion' && area !== 'gestion' && porRevisar > 0 && (
                <span className="absolute right-2 top-1.5 rounded-full bg-[#c2413d] px-1.5 text-[10px] font-bold text-white">
                  {porRevisar}
                  <span className="sr-only"> contenidos por revisar</span>
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      <nav className={cn('grid gap-1 rounded-2xl bg-[#f2efeb] p-1', tabs.length >= 5 ? 'grid-cols-5' : tabs.length === 4 ? 'grid-cols-4' : 'grid-cols-2')} aria-label="Secciones">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-current={tab === t.key ? 'page' : undefined}
            onClick={() => setTab(t.key)}
            className={cn(
              'relative flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold',
              tab === t.key ? 'bg-white text-[#006d5a] shadow-sm' : 'text-[#7d6c64]',
            )}
          >
            <t.icon className="size-4" aria-hidden />
            {t.label}
            {!!t.badge && (
              <span className="absolute right-1.5 top-1 rounded-full bg-[#c2413d] px-1.5 text-[10px] font-bold text-white">
                {t.badge}
                <span className="sr-only"> por revisar</span>
              </span>
            )}
          </button>
        ))}
      </nav>

      {error && tab !== 'escanear' && <p className="rounded-xl bg-[#fef2f2] px-3 py-2 text-xs text-[#c2413d]">{error.message}</p>}

      {tab === 'escanear' && <Escaner onRegistrado={() => void mutate()} />}
      {tab !== 'escanear' && !data && !error && <LoadingState />}
      {tab === 'padron' && central && <Padron data={central} redes={redes} onCambio={recargar} />}
      {tab === 'contenido' && central && <Contenido data={central} redes={redes} puedeRevisar={esManager} onCambio={recargar} />}
      {tab === 'canjes' && data && <Canjes canjes={data.canjes} puedeAnular={!!central && esManager} onCambio={() => void mutate()} />}
      {tab === 'club' && central && <Club lista={central.lista} esSocio={esSocio} />}
      {tab === 'reglamento' && central && <Reglamento data={central} redes={redes} esSocio={esSocio} onCambio={recargar} />}
      {tab === 'instagram' && central && <ConexionInstagram redes={redes} esSocio={esSocio} onCambio={recargar} />}
    </div>
  )
}
