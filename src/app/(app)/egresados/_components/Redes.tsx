'use client'

import { useState } from 'react'
import { AlertTriangle, BadgeCheck, CheckCircle2, ExternalLink, Instagram, Link2, Link2Off, Play, RefreshCw, XCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { errorToast, successToast } from '@/lib/toast-helpers'
import type { Mencion, PanelRedes, PublicacionMes, TarjetaRed, Verificacion } from '@/lib/egresados/redes-tipos'
import { fmtFechaHora, postJson, relativo } from './util'
import { usePregunta } from './Pregunta'

const compacto = new Intl.NumberFormat('es-AR', { notation: 'compact', maximumFractionDigits: 1 })
const entero = new Intl.NumberFormat('es-AR')

function cifra(n: number | null): string {
  if (n === null) return '—'
  return n >= 10_000 ? compacto.format(n) : entero.format(n)
}

function LogoTikTok({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="currentColor">
      <path d="M16.6 5.8A4.3 4.3 0 0 1 15.5 3h-3.1v12.4a2.6 2.6 0 1 1-2.6-2.6c.3 0 .5 0 .8.1V9.7a5.8 5.8 0 1 0 4.9 5.7V9.1a7.4 7.4 0 0 0 4.3 1.4V7.4a4.3 4.3 0 0 1-3.2-1.6Z" />
    </svg>
  )
}

/** Tarjeta de perfil como la de Instagram: foto con aro, publicaciones, seguidores y seguidos. */
export function TarjetaPerfil({ t }: { t: TarjetaRed }) {
  const esIg = t.red === 'instagram'
  return (
    <div className="rounded-2xl bg-[#0f1115] p-3 text-white">
      <div className="flex items-center gap-3">
        <a href={t.url} target="_blank" rel="noopener noreferrer" className="shrink-0" aria-label={`Abrir el perfil de @${t.usuario}`}>
          <span className={cn('block rounded-full p-[2.5px]', esIg ? 'bg-[conic-gradient(from_200deg,#f9ce34,#ee2a7b,#6228d7,#f9ce34)]' : 'bg-[conic-gradient(#25f4ee,#fe2c55,#25f4ee)]')}>
            <span className="block rounded-full bg-[#0f1115] p-[2px]">
              {t.foto_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={t.foto_url} alt="" className="size-16 rounded-full object-cover" referrerPolicy="no-referrer" />
              ) : (
                <span className="flex size-16 items-center justify-center rounded-full bg-white/10">
                  {esIg ? <Instagram className="size-7" aria-hidden /> : <LogoTikTok className="size-7" />}
                </span>
              )}
            </span>
          </span>
        </a>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate text-sm font-semibold">
            {esIg ? <Instagram className="size-3.5 shrink-0 opacity-70" aria-hidden /> : <LogoTikTok className="size-3.5 shrink-0 opacity-70" />}
            <span className="truncate">{t.nombre || `@${t.usuario}`}</span>
          </p>
          {t.nombre && <p className="truncate text-[11px] text-white/60">@{t.usuario}</p>}
          {esIg && t.profesional ? (
            <dl className="mt-1.5 grid grid-cols-3 gap-1 text-center">
              {(
                [
                  ['publicaciones', t.publicaciones],
                  ['seguidores', t.seguidores],
                  ['seguidos', t.seguidos],
                ] as const
              ).map(([k, v]) => (
                <div key={k}>
                  <dd className="text-base font-bold leading-tight">{cifra(v)}</dd>
                  <dt className="text-[10px] text-white/70">{k}</dt>
                </div>
              ))}
            </dl>
          ) : (
            <p className="mt-1 text-[11px] text-white/70">
              {esIg ? t.error || 'Todavía no se leyó el perfil.' : 'TikTok no muestra los números de otras cuentas. El link de cada video sí se revisa solo.'}
            </p>
          )}
        </div>
        <a href={t.url} target="_blank" rel="noopener noreferrer" aria-label={`Ver @${t.usuario} en ${esIg ? 'Instagram' : 'TikTok'}`} className="flex size-10 shrink-0 items-center justify-center rounded-xl text-white/70 hover:bg-white/10">
          <ExternalLink className="size-4" aria-hidden />
        </a>
      </div>
      {esIg && t.actualizado_at && <p className="mt-2 text-right text-[10px] text-white/50">Actualizado {relativo(t.actualizado_at)}</p>}
    </div>
  )
}

/** Redes de una persona en el padrón: tarjetas, publicación del mes y su TikTok. */
export function RedesDePersona({
  id, instagram, tarjetas, mes, onCambio,
}: { id: string; instagram: string | null; tarjetas: TarjetaRed[]; mes: PublicacionMes | undefined; onCambio: () => void }) {
  const tiktokActual = tarjetas.find((t) => t.red === 'tiktok')?.usuario ?? ''
  const [tiktok, setTiktok] = useState(tiktokActual)
  const [ocupado, setOcupado] = useState<string | null>(null)

  async function hacer(nombre: string, body: Record<string, unknown>, ok: string) {
    setOcupado(nombre)
    try {
      await postJson('/api/egresados/redes', body)
      successToast(ok)
      onCambio()
    } catch (err) {
      errorToast('No se pudo', err)
    } finally {
      setOcupado(null)
    }
  }

  const ordenadas = [...tarjetas].sort((a, b) => (a.red === 'instagram' ? 0 : 1) - (b.red === 'instagram' ? 0 : 1))
  return (
    <div className="space-y-2 rounded-xl bg-[#faf8f5] p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-bold text-[#3d2c24]">Redes</p>
        {instagram && (
          <button
            type="button"
            disabled={ocupado === 'act'}
            onClick={() => void hacer('act', { accion: 'actualizar', id }, 'Perfil actualizado')}
            className="flex min-h-9 items-center gap-1 text-[11px] font-semibold text-[#006d5a] disabled:opacity-50"
          >
            <RefreshCw className={cn('size-3.5', ocupado === 'act' && 'animate-spin')} aria-hidden /> Actualizar
          </button>
        )}
      </div>
      {ordenadas.length === 0 && <p className="text-[11px] text-[#7d6c64]">Cargá su Instagram arriba y su TikTok acá. También los puede cargar desde su libreta.</p>}
      {ordenadas.map((t) => (
        <TarjetaPerfil key={t.red} t={t} />
      ))}
      <p className={cn('flex items-center gap-1.5 text-xs font-semibold', mes?.hecha ? 'text-[#006d5a]' : 'text-[#8a5410]')}>
        {mes?.hecha ? <CheckCircle2 className="size-4" aria-hidden /> : <AlertTriangle className="size-4" aria-hidden />}
        {mes?.hecha ? (
          <>
            Publicación del mes: subida {mes.fecha ? fmtFechaHora(mes.fecha) : ''}
            {mes.permalink && (
              <a href={mes.permalink} target="_blank" rel="noopener noreferrer" className="underline">
                ver
              </a>
            )}
          </>
        ) : (
          'Publicación del mes: todavía no la vimos en su Instagram.'
        )}
      </p>
      <div className="flex gap-2">
        <input
          aria-label="Usuario de TikTok"
          value={tiktok}
          onChange={(ev) => setTiktok(ev.target.value)}
          placeholder="TikTok: @usuario"
          className="h-10 min-w-0 flex-1 rounded-xl border border-[#ebe6df] bg-white px-3 text-sm"
        />
        <button
          type="button"
          disabled={ocupado === 'tt' || tiktok.trim().replace(/^@/, '') === tiktokActual}
          onClick={() => void hacer('tt', { accion: 'redes', id, tiktok }, 'TikTok guardado')}
          className="h-10 rounded-xl px-3 text-xs font-semibold text-[#3d2c24] ring-1 ring-[#ebe6df] disabled:opacity-40"
        >
          Guardar
        </button>
      </div>
    </div>
  )
}

const UI_VERIF: Record<Verificacion['estado'], { clase: string; icono: typeof CheckCircle2; titulo: string }> = {
  ok: { clase: 'bg-[#e8f5f1] text-[#005a4a]', icono: BadgeCheck, titulo: 'Verificada' },
  revisar: { clase: 'bg-[#fdf3e3] text-[#7a4a0e]', icono: AlertTriangle, titulo: 'Revisar' },
  sin_verificar: { clase: 'bg-[#f2efeb] text-[#5c4d45]', icono: XCircle, titulo: 'Sin verificar' },
}

/** Resultado de la revisión automática del link (o de la mención recibida). */
export function InsigniaVerificacion({ v, contenidoId, onCambio }: { v: (Verificacion & { media_url?: string | null }) | undefined; contenidoId: string; onCambio: () => void }) {
  const [ocupado, setOcupado] = useState(false)
  async function reverificar() {
    setOcupado(true)
    try {
      await postJson('/api/egresados/redes', { accion: 'verificar', id: contenidoId })
      onCambio()
    } catch (err) {
      errorToast('No se pudo revisar', err)
    } finally {
      setOcupado(false)
    }
  }
  if (!v) {
    return (
      <button type="button" onClick={() => void reverificar()} disabled={ocupado} className="mt-1 flex min-h-9 items-center gap-1 text-[11px] font-semibold text-[#006d5a] disabled:opacity-50">
        <RefreshCw className={cn('size-3.5', ocupado && 'animate-spin')} aria-hidden /> Revisar el link automáticamente
      </button>
    )
  }
  const ui = UI_VERIF[v.estado]
  return (
    <div className={cn('mt-1.5 rounded-xl px-2.5 py-2 text-[11px]', ui.clase)}>
      <p className="flex items-start gap-1.5 font-semibold">
        <ui.icono className="mt-px size-3.5 shrink-0" aria-hidden />
        <span>
          {ui.titulo}: <span className="font-normal">{v.motivo}</span>
        </span>
      </p>
      {(v.me_gusta != null || v.comentarios != null || v.publicado_at) && (
        <p className="mt-0.5 pl-5">
          {v.me_gusta != null && `${entero.format(v.me_gusta)} me gusta`}
          {v.comentarios != null && ` · ${entero.format(v.comentarios)} comentarios`}
          {v.publicado_at && ` · ${fmtFechaHora(v.publicado_at)}`}
        </p>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-3 pl-5">
        {v.media_url && (
          <a href={v.media_url} target="_blank" rel="noopener noreferrer" className="flex min-h-8 items-center gap-1 font-semibold underline">
            <Play className="size-3.5" aria-hidden /> Ver la historia guardada
          </a>
        )}
        <button type="button" onClick={() => void reverificar()} disabled={ocupado} className="flex min-h-8 items-center gap-1 font-semibold underline disabled:opacity-50">
          <RefreshCw className={cn('size-3', ocupado && 'animate-spin')} aria-hidden /> Volver a revisar
        </button>
      </div>
    </div>
  )
}

/** Menciones a LVE de los últimos 30 días (historias guardadas y publicaciones). */
export function Menciones({ menciones, nombres }: { menciones: Mencion[]; nombres: Map<string, string> }) {
  if (menciones.length === 0) {
    return <p className="text-xs text-[#7d6c64]">Todavía no llegaron menciones. Aparecen solas cuando alguien nombra a LVE en una historia o publicación.</p>
  }
  return (
    <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
      {menciones.map((m) => {
        const quien = m.egresado_id ? nombres.get(m.egresado_id) : null
        const href = m.media_url ?? m.permalink ?? (m.usuario ? `https://www.instagram.com/${m.usuario}/` : undefined)
        return (
          <li key={m.id}>
            <a href={href} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-xl bg-white ring-1 ring-[#ebe6df]">
              <div className="relative flex aspect-[9/14] items-center justify-center bg-[#0f1115] text-white">
                {m.media_url && m.media_tipo === 'imagen' ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={m.media_url} alt="" className="absolute inset-0 size-full object-cover" />
                ) : m.media_url ? (
                  <video src={m.media_url} muted playsInline preload="metadata" className="absolute inset-0 size-full object-cover" />
                ) : (
                  <Instagram className="size-6 opacity-60" aria-hidden />
                )}
                <span className="absolute left-1 top-1 rounded-full bg-black/60 px-1.5 py-0.5 text-[9px] font-semibold">
                  {m.tipo === 'historia' ? 'Historia' : m.media_tipo === 'reel' ? 'Reel' : 'Posteo'}
                </span>
              </div>
              <div className="px-1.5 py-1">
                <p className="truncate text-[11px] font-semibold text-[#3d2c24]">{quien ?? (m.usuario ? `@${m.usuario}` : 'Alguien')}</p>
                <p className="truncate text-[10px] text-[#7d6c64]">
                  {relativo(m.fecha)}
                  {m.me_gusta != null ? ` · ${cifra(m.me_gusta)} ♥` : ''}
                </p>
              </div>
            </a>
          </li>
        )
      })}
    </ul>
  )
}

/** Conexión con el Instagram de LVE (pestaña Reglamento). */
export function ConexionInstagram({ redes, esSocio, onCambio }: { redes: PanelRedes | undefined; esSocio: boolean; onCambio: () => void }) {
  const [ocupado, setOcupado] = useState(false)
  const { preguntar, ventana } = usePregunta()
  const c = redes?.conexion

  async function conectar() {
    setOcupado(true)
    try {
      const r = await postJson<{ url: string }>('/api/instagram/conectar', {})
      window.location.href = r.url
    } catch (err) {
      errorToast('No se pudo conectar', err)
      setOcupado(false)
    }
  }

  async function desconectar() {
    const si = await preguntar({
      titulo: '¿Desconectar el Instagram de LVE?',
      descripcion: 'Dejan de llegar las menciones y los perfiles no se actualizan hasta que lo vuelvas a conectar.',
      confirmar: 'Desconectar',
      variante: 'peligro',
    })
    if (si === null) return
    setOcupado(true)
    try {
      await postJson('/api/egresados/redes', { accion: 'desconectar' })
      successToast('Instagram desconectado')
      onCambio()
    } catch (err) {
      errorToast('No se pudo', err)
    } finally {
      setOcupado(false)
    }
  }

  const conectada = !!c?.conectada && c.estado === 'vigente'
  return (
    <section className="space-y-2 rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
      <h2 className="flex items-center gap-2 text-sm font-bold text-[#3d2c24]">
        <Instagram className="size-4" aria-hidden /> Instagram de LVE
      </h2>
      {!redes ? (
        <p className="text-xs text-[#7d6c64]">Cargando…</p>
      ) : conectada ? (
        <p className="flex items-center gap-1.5 text-xs font-semibold text-[#006d5a]">
          <CheckCircle2 className="size-4" aria-hidden /> Conectado como @{c?.cuenta}
          {c?.revisado_at && <span className="font-normal text-[#7d6c64]"> · revisado {relativo(c.revisado_at)}</span>}
        </p>
      ) : c?.conectada ? (
        <p role="alert" className="rounded-lg bg-[#fef2f2] px-3 py-2 text-xs text-[#a12a26]">
          La conexión dejó de andar{c?.error ? `: ${c.error}` : '.'} Volvé a conectarla.
        </p>
      ) : (
        <p className="text-xs text-[#6f625b]">
          Sin conectar. Al conectarlo, la app lee los perfiles de los abanderados, revisa sus links y recibe las menciones a @laviejaescuelatuc.
          {!c?.configurado && ' Antes hay que terminar de configurar la app de Meta.'}
        </p>
      )}
      {esSocio && redes && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={ocupado || !c?.configurado}
            onClick={() => void conectar()}
            className="flex h-11 items-center gap-1.5 rounded-xl bg-[#006d5a] px-4 text-sm font-semibold text-white disabled:opacity-40"
          >
            <Link2 className="size-4" aria-hidden /> {c?.conectada ? 'Volver a conectar' : 'Conectar Instagram'}
          </button>
          {c?.conectada && (
            <button type="button" disabled={ocupado} onClick={() => void desconectar()} className="flex h-11 items-center gap-1.5 rounded-xl px-4 text-sm font-semibold text-[#c2413d] ring-1 ring-[#ebe6df]">
              <Link2Off className="size-4" aria-hidden /> Desconectar
            </button>
          )}
        </div>
      )}
      {ventana}
    </section>
  )
}
