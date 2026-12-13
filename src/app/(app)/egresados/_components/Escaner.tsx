'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
import { Camera, CameraOff, CheckCircle2, Clock, Keyboard, RotateCcw, ShieldAlert, UserPlus, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { playSchoolBell } from '@/lib/sounds'
import { cn } from '@/lib/utils'
import { errorToast } from '@/lib/toast-helpers'
import { CAFES_CLUB, CAFES_CON_LECHE, LECHES_CLUB, NOMBRE_CANJE, NOMBRE_SUCURSAL, NOMBRE_TIPO, type CafeClub, type Ficha, type LecheClub, type TipoCanje } from '@/lib/egresados/tipos'
import { INPUT } from '../../tienda/_components/campos'
import { Avatar } from './Avatar'
import { fmtFechaHora, postJson } from './util'

// ---------------------------------------------------------------------------
// Escanear la libreta: cámara (jsQR) o los 6 números que se ven bajo el QR.
// Muestra foto y nombre para comparar con quien está enfrente, qué le
// corresponde hoy, y registra el canje.
// ---------------------------------------------------------------------------

const TIPOS: TipoCanje[] = ['carta', 'menu', 'cafe', 'producto', 'otro']

/** Qué se le puede registrar a esta persona (abanderado: platos; egresado: lo de su plan). */
function tiposDe(f: Ficha): TipoCanje[] {
  if (f.tipo !== 'egresado' || !f.club) return TIPOS
  const c = f.club
  const t: TipoCanje[] = []
  if (c.cumple.disponible) t.push('cumple')
  if (c.regalo?.disponible) t.push('regalo')
  if (c.bienvenida) t.push('bienvenida')
  if (c.cafes.incluidos) t.push('cafe')
  if (c.cuarto.incluidos) t.push('cuarto')
  if (c.box.incluidos) t.push('box')
  t.push('otro')
  return t
}

/** Si el beneficio del Club se puede usar ahora; null si no aplica. */
function motivoClub(f: Ficha, t: TipoCanje): string | null {
  const c = f.club
  if (f.tipo !== 'egresado' || !c) return null
  if (t === 'bienvenida' && !c.bienvenida) return 'Ya usó su café de bienvenida.'
  if (t === 'cumple' && !c.cumple.disponible) return 'El regalo de cumpleaños no está disponible hoy.'
  if (t === 'regalo' && !c.regalo?.disponible) return 'El regalo del plan todavía no está disponible.'
  if (t === 'cafe' && c.cafes.quedan <= 0) return c.cafes_por === 'dia' ? 'Ya tomó su café de hoy. Mañana tiene otro.' : `${c.cafes.incluidos === 1 ? 'Ya usó su café del mes' : `Ya usó los ${c.cafes.incluidos} cafés del mes`}. Se renueva el ${c.ciclo.renueva_texto}.`
  if (t === 'cuarto' && c.cuarto.quedan <= 0) return `Ya retiró su 1/4 de café del mes. Se renueva el ${c.ciclo.renueva_texto}.`
  if (t === 'box' && c.box.quedan <= 0) return `Ya retiró su box dulce del mes. Se renueva el ${c.ciclo.renueva_texto}.`
  return null
}

function resumenClub(f: Ficha): string {
  const c = f.club
  if (!c) return 'Egresado del Club'
  const le: string[] = []
  if (c.cumple.disponible) le.push(`¡CUMPLE! ${c.cumple.regalo.toLowerCase()}`)
  if (c.regalo?.disponible) le.push(c.regalo.texto)
  if (c.bienvenida) le.push('café de bienvenida')
  if (c.cafes.quedan) le.push(c.cafes_por === 'dia' ? 'el café de hoy' : `${c.cafes.quedan} ${c.cafes.quedan === 1 ? 'café' : 'cafés'}`)
  if (c.cuarto.quedan) le.push('1/4 de café')
  if (c.box.quedan) le.push('box dulce')
  return `Plan ${c.plan.nombre}${le.length ? ` · le queda: ${le.join(', ')}` : ''}${c.descuentos.length ? ` · ${c.descuentos.join(' y ')}` : ''}`
}

function ClubResumen({ f }: { f: Ficha }) {
  const c = f.club
  if (!c) return null
  const Linea = ({ titulo, quedan, total }: { titulo: string; quedan: number; total: number }) => (
    <Beneficio titulo={titulo} d={quedan > 0 ? { disponible: true, motivo: null } : { disponible: false, motivo: total ? 'Ya lo usó este mes' : 'No incluido' }} extra={total ? `${quedan} de ${total}` : undefined} />
  )
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        {c.cumple.disponible && <Beneficio titulo={`Cumpleaños: ${c.cumple.regalo}`} d={{ disponible: true, motivo: null }} />}
        {c.regalo?.disponible && <Beneficio titulo={`Regalo: ${c.regalo.texto}`} d={{ disponible: true, motivo: null }} />}
        {c.bienvenida && <Beneficio titulo="Café de bienvenida" d={{ disponible: true, motivo: null }} />}
        {c.cafes.incluidos > 0 &&
          (c.cafes_por === 'dia' ? (
            <Beneficio titulo="Café de hoy" d={c.cafes.quedan > 0 ? { disponible: true, motivo: null } : { disponible: false, motivo: `Ya lo tomó hoy · lleva ${c.cafes_del_mes ?? 0} en su mes de socio` }} />
          ) : (
            <Linea titulo={c.cafes.incluidos === 1 ? 'Café del mes' : 'Cafés del mes'} quedan={c.cafes.quedan} total={c.cafes.incluidos} />
          ))}
        {c.cuarto.incluidos > 0 && <Linea titulo="1/4 de café" quedan={c.cuarto.quedan} total={c.cuarto.incluidos} />}
        {c.box.incluidos > 0 && <Linea titulo="Box dulce" quedan={c.box.quedan} total={c.box.incluidos} />}
      </div>
      {c.cafes.incluidos > 0 && c.plan.cafe_detalle && (
        <p className="rounded-xl bg-[#e8f5f1] px-3 py-2 text-xs font-semibold text-[#005938]">
          Café gratis: solo {c.plan.cafe_detalle}, para tomar en el salón. Otro café lo paga con su descuento.
        </p>
      )}
      {c.descuentos.length > 0 && (
        <p className="rounded-xl bg-[#fff7e6] px-3 py-2 text-xs font-semibold text-[#8a5410]">Descuento: {c.descuentos.join(' · ')}</p>
      )}
    </div>
  )
}

export function Escaner({ onRegistrado }: { onRegistrado?: () => void }) {
  const [ficha, setFicha] = useState<Ficha | null>(null)
  const [codigo, setCodigo] = useState('')
  const [buscando, setBuscando] = useState(false)
  const [camara, setCamara] = useState(false)
  const [errorCamara, setErrorCamara] = useState<string | null>(null)
  // Aviso que queda a la vista (en la caja, con ruido, un toast se pierde)
  const [aviso, setAviso] = useState<string | null>(null)
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const leyendo = useRef(false)

  const apagar = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
    setCamara(false)
  }, [])

  useEffect(() => apagar, [apagar])

  const verificar = useCallback(
    async (texto: string) => {
      if (leyendo.current) return
      leyendo.current = true
      setBuscando(true)
      try {
        const r = await postJson<{ ficha: Ficha }>('/api/egresados/escanear', { accion: 'verificar', codigo: texto })
        setAviso(null)
        setFicha(r.ficha)
        try {
          navigator.vibrate?.(r.ficha.puede_consumir ? 60 : [120, 60, 120])
        } catch {
          /* sin vibración */
        }
        apagar()
      } catch (e) {
        setAviso(e instanceof Error && e.message ? e.message : 'No se pudo leer la libreta. Pedile que la abra de nuevo.')
        try {
          navigator.vibrate?.([120, 60, 120])
        } catch {
          /* sin vibración */
        }
      } finally {
        setBuscando(false)
        // Un respiro para no reintentar el mismo QR inválido en cada cuadro.
        setTimeout(() => (leyendo.current = false), 1500)
      }
    },
    [apagar],
  )

  async function prender() {
    setErrorCamara(null)
    setAviso(null)
    setFicha(null)
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      stream.current = s
      setCamara(true)
      requestAnimationFrame(() => {
        if (video.current) {
          video.current.srcObject = s
          void video.current.play()
        }
      })
    } catch {
      setErrorCamara('No se pudo abrir la cámara. Dale permiso en el navegador o escribí los 6 números.')
    }
  }

  // Lee un cuadro cada 250 ms mientras la cámara está prendida.
  useEffect(() => {
    if (!camara) return
    const id = setInterval(() => {
      const v = video.current
      const c = canvas.current
      if (!v || !c || v.readyState < 2 || leyendo.current) return
      const w = v.videoWidth
      const h = v.videoHeight
      if (!w || !h) return
      c.width = w
      c.height = h
      const ctx = c.getContext('2d', { willReadFrequently: true })
      if (!ctx) return
      ctx.drawImage(v, 0, 0, w, h)
      const img = ctx.getImageData(0, 0, w, h)
      const qr = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' })
      if (qr?.data?.startsWith('LVE1.')) void verificar(qr.data)
    }, 250)
    return () => clearInterval(id)
  }, [camara, verificar])

  if (ficha) {
    return (
      <FichaCanje
        ficha={ficha}
        onActualizar={setFicha}
        onOtro={() => {
          setFicha(null)
          setCodigo('')
          void prender()
        }}
        onRegistrado={onRegistrado}
      />
    )
  }

  return (
    <div className="space-y-3">
      <p className="rounded-xl bg-[#faf8f5] px-3 py-2 text-xs text-[#7d6c64]">
        Pedile que abra su libreta en <strong>laviejaescuelabar.com.ar/libreta</strong> y escaneá el QR. Cambia cada 30 segundos:
        una captura de pantalla no sirve. Compará la foto con la persona antes de registrar.
      </p>

      <div className="overflow-hidden rounded-2xl bg-[#1e1a15]">
        {camara ? (
          <div className="relative">
            <video ref={video} playsInline muted className="aspect-square w-full object-cover" />
            <div className="pointer-events-none absolute inset-10 rounded-3xl border-4 border-white/70" aria-hidden />
            <button
              type="button"
              onClick={apagar}
              className="absolute right-3 top-3 flex h-10 items-center gap-1.5 rounded-xl bg-black/60 px-3 text-xs font-semibold text-white"
            >
              <CameraOff className="size-4" aria-hidden /> Apagar
            </button>
            <p role="status" className="absolute inset-x-0 bottom-3 text-center text-sm font-semibold text-white">{buscando ? 'Leyendo…' : ''}</p>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void prender()}
            className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 text-white"
          >
            <Camera className="size-10" aria-hidden />
            <span className="text-base font-semibold">Escanear libreta</span>
            <span className="text-xs text-white/60">Abre la cámara de atrás</span>
          </button>
        )}
        <canvas ref={canvas} className="hidden" />
      </div>
      {errorCamara && (
        <p role="alert" className="rounded-xl bg-[#fdecea] px-3 py-2 text-sm font-semibold text-[#a12a26]">
          {errorCamara}
        </p>
      )}
      {aviso && (
        <div role="alert" className="flex items-start gap-2 rounded-xl bg-[#fdecea] px-3 py-3 text-sm font-semibold text-[#a12a26]">
          <XCircle className="mt-0.5 size-5 shrink-0" aria-hidden />
          <span className="flex-1">{aviso}</span>
          <button type="button" onClick={() => setAviso(null)} className="-my-1 h-9 shrink-0 rounded-lg px-2 text-xs underline">
            Cerrar
          </button>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (/^\d{6}$/.test(codigo)) void verificar(codigo)
        }}
        className="flex items-end gap-2"
      >
        <label className="min-w-0 flex-1">
          <span className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">
            <Keyboard className="size-3.5" aria-hidden /> O escribí los 6 números de abajo del QR
          </span>
          <input
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            value={codigo}
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))}
            placeholder="000000"
            className={cn(INPUT, 'text-center text-lg tracking-[0.4em]')}
          />
        </label>
        <button
          type="submit"
          disabled={codigo.length !== 6 || buscando}
          className="h-11 rounded-xl bg-[#006d5a] px-4 text-sm font-semibold text-white disabled:opacity-40"
        >
          Buscar
        </button>
      </form>
    </div>
  )
}

function Beneficio({ titulo, d, extra }: { titulo: string; d: { disponible: boolean; motivo: string | null }; extra?: string }) {
  return (
    <div className={cn('rounded-xl px-3 py-2', d.disponible ? 'bg-[#e8f5f1]' : 'bg-[#f2efeb]')}>
      <p className="flex items-center gap-1.5 text-sm font-semibold text-[#3d2c24]">
        {d.disponible ? <CheckCircle2 className="size-4 text-[#006d5a]" aria-hidden /> : <XCircle className="size-4 text-[#7d6c64]" aria-hidden />}
        {titulo}
      </p>
      <p className="text-[11px] text-[#7d6c64]">{d.disponible ? (extra ? `Le quedan ${extra}` : 'Le corresponde') : d.motivo}</p>
    </div>
  )
}

function FichaCanje({
  ficha, onActualizar, onOtro, onRegistrado,
}: { ficha: Ficha; onActualizar: (f: Ficha) => void; onOtro: () => void; onRegistrado?: () => void }) {
  const tipos = tiposDe(ficha)
  const esClub = ficha.tipo === 'egresado'
  const primero: TipoCanje = esClub
    ? (tipos.find((t) => t !== 'otro' && !motivoClub(ficha, t)) ?? 'otro')
    : ficha.hoy.carta.disponible ? 'carta' : ficha.hoy.menu.disponible ? 'menu' : 'cafe'
  const [tipo, setTipo] = useState<TipoCanje>(primero)
  const [detalle, setDetalle] = useState('')
  const [cafe, setCafe] = useState<CafeClub | null>(null)
  const [leche, setLeche] = useState<LecheClub>('Entera')
  const [stockAviso, setStockAviso] = useState<{ ok: boolean; mensaje: string } | null>(null)
  const [monto, setMonto] = useState('')
  const [acompanante, setAcompanante] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [hecho, setHecho] = useState(false)
  const veredicto = useRef<HTMLDivElement>(null)
  const otro = useRef<HTMLButtonElement>(null)
  // El foco va al veredicto al leer, y a "Escanear otra" al registrar (el botón anterior desaparece).
  useEffect(() => veredicto.current?.focus(), [])
  useEffect(() => {
    if (hecho) otro.current?.focus()
  }, [hecho])

  const noPuede =
    !ficha.puede_consumir ||
    (!esClub && tipo === 'carta' && !ficha.hoy.carta.disponible) ||
    (!esClub && tipo === 'menu' && !ficha.hoy.menu.disponible) ||
    !!motivoClub(ficha, tipo) ||
    (tipo === 'cafe' && !cafe)
  const conLeche = !!cafe && CAFES_CON_LECHE.includes(cafe)
  const medioFudo = esClub ? 'Club LVE' : 'Abanderados'

  async function registrar() {
    setGuardando(true)
    try {
      const r = await postJson<{ ficha: Ficha; stock?: { ok: boolean; mensaje: string } | null }>('/api/egresados/escanear', {
        accion: 'canje',
        pase: ficha.pase,
        tipo,
        detalle,
        ...(tipo === 'cafe' ? { cafe, leche: conLeche ? leche : null } : {}),
        monto: Number(monto.replace(/\./g, '').replace(',', '.')) || 0,
        acompanante,
      })
      onActualizar(r.ficha)
      setStockAviso(r.stock ?? null)
      setHecho(true)
      playSchoolBell()
      if (tipo === 'cafe') {
        toast.success(`${cafe} registrado`, { description: 'No lo cargues en Fudo: el café ya se descontó del stock.' })
        if (r.stock && !r.stock.ok) toast.warning('Stock sin descontar', { description: r.stock.mensaje })
      } else {
        toast.success(`${NOMBRE_CANJE[tipo]} registrado`, { description: `En Fudo cargalo con el medio de pago "${medioFudo}".` })
      }
      onRegistrado?.()
    } catch (e) {
      errorToast('No se pudo registrar', e)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className="space-y-3">
      <div
        ref={veredicto}
        tabIndex={-1}
        role="status"
        className={cn(
          'flex items-center gap-3 rounded-2xl px-4 py-4 text-white outline-none',
          ficha.puede_consumir ? 'bg-[#006d5a]' : 'bg-[#c2413d]',
        )}
      >
        {ficha.puede_consumir ? <CheckCircle2 className="size-9 shrink-0" aria-hidden /> : <XCircle className="size-9 shrink-0" aria-hidden />}
        <div>
          <p className="text-lg font-black uppercase leading-tight tracking-wide">
            {ficha.puede_consumir ? 'Libreta válida' : 'No puede consumir'}
          </p>
          <p className="text-xs text-white/85">
            {ficha.puede_consumir && esClub
              ? resumenClub(ficha)
              : ficha.puede_consumir
              ? ficha.hoy.carta.disponible || ficha.hoy.menu.disponible
                ? `Le corresponde: ${[ficha.hoy.carta.disponible && 'plato a la carta', ficha.hoy.menu.disponible && 'menú del día'].filter(Boolean).join(' y ')}`
                : 'Hoy no le queda plato ni menú (puede registrar café o producto)'
              : ficha.bloqueo}
          </p>
        </div>
      </div>
      <p className="flex items-start gap-1.5 rounded-xl bg-[#faf8f5] px-3 py-2 text-[11px] text-[#7d6c64]">
        <Clock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        En su pantalla tienen que verse la hora corriendo segundo a segundo y el punto rojo &quot;En vivo&quot;. Si está quieta, es una captura.
      </p>
      <div className="flex gap-3 rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
        <Avatar nombre={ficha.nombre} url={ficha.foto_url} className="size-28 shrink-0 text-3xl" />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold leading-tight text-[#3d2c24]">{ficha.nombre}</p>
          <p className="text-xs text-[#7d6c64]">
            {NOMBRE_TIPO[ficha.tipo]}
            {ficha.instagram ? ` · @${ficha.instagram}` : ''}
          </p>
          {ficha.contenidos_pendientes > 0 && (
            <p className="mt-1 text-[11px] font-semibold text-[#8a5410]">
              Debe {ficha.contenidos_pendientes} {ficha.contenidos_pendientes === 1 ? 'publicación' : 'publicaciones'}
            </p>
          )}
          <p className="mt-1 text-[11px] text-[#7d6c64]">Compará la foto con la persona.</p>
        </div>
      </div>

      {ficha.bloqueo ? (
        <p className="flex gap-2 rounded-2xl bg-[#fef2f2] p-3 text-xs text-[#7d6c64]">
          <ShieldAlert className="size-4 shrink-0 text-[#c2413d]" aria-hidden />
          Si hay un error, un encargado lo revisa en Padrón.
        </p>
      ) : esClub ? (
        <ClubResumen f={ficha} />
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Beneficio titulo="Plato a la carta" d={ficha.hoy.carta} />
          <Beneficio titulo="Menú del día" d={ficha.hoy.menu} />
        </div>
      )}

      {ficha.permiso && (
        <p className="flex items-center gap-2 rounded-xl bg-[#eef4ff] px-3 py-2 text-xs text-[#2f4f8a]">
          <UserPlus className="size-4" aria-hidden />
          Permiso del Director para hoy: puede venir con {ficha.permiso.acompanante || 'un acompañante'}.
        </p>
      )}

      {hecho ? (
        <div className="space-y-2 rounded-2xl bg-[#e8f5f1] p-4 text-center">
          <CheckCircle2 className="mx-auto size-8 text-[#006d5a]" aria-hidden />
          <p className="text-sm font-bold text-[#3d2c24]">Listo, quedó registrado</p>
          {tipo === 'cafe' ? (
            <>
              <p className="text-xs font-semibold text-[#3d2c24]">No lo cargues en Fudo: el café ya se descontó del stock.</p>
              {stockAviso && !stockAviso.ok && <p className="text-xs font-semibold text-[#c2413d]">{stockAviso.mensaje}</p>}
            </>
          ) : (
            <p className="text-xs text-[#7d6c64]">Cargalo en Fudo con el medio de pago &quot;{medioFudo}&quot; al precio de lista.</p>
          )}
          <button ref={otro} type="button" onClick={onOtro} className="mx-auto flex h-11 items-center gap-1.5 rounded-xl bg-white px-4 text-sm font-semibold text-[#3d2c24] ring-1 ring-[#ebe6df]">
            <RotateCcw className="size-4" aria-hidden /> Escanear otra libreta
          </button>
        </div>
      ) : (
        ficha.puede_consumir && (
          <div className="space-y-3 rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">¿Qué consume?</p>
            <div className="flex flex-wrap gap-2">
              {tipos.map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={tipo === t}
                  onClick={() => setTipo(t)}
                  className={cn(
                    'h-10 rounded-xl px-3 text-xs font-semibold ring-1',
                    tipo === t ? 'bg-[#006d5a] text-white ring-[#006d5a]' : 'bg-white text-[#3d2c24] ring-[#ebe6df]',
                  )}
                >
                  {NOMBRE_CANJE[t]}
                </button>
              ))}
            </div>
            {tipo === 'cafe' && (
              <div className="space-y-2 rounded-xl bg-[#faf8f5] p-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">¿Qué café toma?</p>
                <div className="flex flex-wrap gap-2">
                  {CAFES_CLUB.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={cafe === c}
                      onClick={() => setCafe(c)}
                      className={cn('h-10 rounded-xl px-3 text-xs font-semibold ring-1', cafe === c ? 'bg-[#3d2c24] text-white ring-[#3d2c24]' : 'bg-white text-[#3d2c24] ring-[#ebe6df]')}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                {conLeche && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-[#7d6c64]">Leche:</span>
                    {LECHES_CLUB.map((l) => (
                      <button
                        key={l}
                        type="button"
                        aria-pressed={leche === l}
                        onClick={() => setLeche(l)}
                        className={cn('h-9 rounded-lg px-2.5 text-[11px] font-semibold ring-1', leche === l ? 'bg-[#006d5a] text-white ring-[#006d5a]' : 'bg-white text-[#3d2c24] ring-[#ebe6df]')}
                      >
                        {l}
                      </button>
                    ))}
                  </div>
                )}
                <p className="text-[11px] text-[#7d6c64]">El sistema descuenta este café del stock. No se carga en Fudo.</p>
              </div>
            )}
            <div className={cn('grid gap-2', tipo === 'cafe' ? 'grid-cols-[8rem]' : 'grid-cols-[1fr_8rem]')}>
              {tipo !== 'cafe' && <input value={detalle} onChange={(e) => setDetalle(e.target.value)} placeholder="Qué plato o producto" aria-label="Qué plato o producto" className={INPUT} />}
              <input
                inputMode="decimal"
                value={monto}
                onChange={(e) => setMonto(e.target.value.replace(/[^\d.,]/g, ''))}
                placeholder="Precio $"
                aria-label="Precio de lista, para saber cuánto cuesta el programa"
                className={INPUT}
              />
            </div>
            {ficha.permiso && (
              <label className="flex min-h-11 items-center gap-2 text-sm text-[#3d2c24]">
                <input type="checkbox" checked={acompanante} onChange={(e) => setAcompanante(e.target.checked)} className="size-5 accent-[#006d5a]" />
                Viene con su acompañante autorizado
              </label>
            )}
            {noPuede && !esClub && (tipo === 'carta' || tipo === 'menu') && (
              <p className="text-xs font-semibold text-[#c2413d]">{tipo === 'carta' ? ficha.hoy.carta.motivo : ficha.hoy.menu.motivo}</p>
            )}
            {motivoClub(ficha, tipo) && <p className="text-xs font-semibold text-[#c2413d]">{motivoClub(ficha, tipo)}</p>}
            <button
              type="button"
              disabled={noPuede || guardando}
              onClick={() => void registrar()}
              className="h-12 w-full rounded-xl bg-[#006d5a] text-sm font-bold text-white disabled:opacity-40"
            >
              {guardando ? 'Registrando…' : tipo === 'cafe' && !cafe ? 'Elegí qué café toma' : `Registrar ${tipo === 'cafe' && cafe ? cafe.toLowerCase() : NOMBRE_CANJE[tipo].toLowerCase()}`}
            </button>
            <p className="text-[11px] text-[#7d6c64]">
              {esClub
                ? 'El precio es el de lista: sirve para saber cuánto cuesta el Club. Los descuentos del plan se aplican en Fudo sobre el resto de la cuenta.'
                : 'El precio es el de lista: sirve para saber cuánto cuesta el programa. Con el plato o el menú se le pide que suba su publicación; lo ve en su libreta.'}
            </p>
          </div>
        )
      )}

      {ficha.ultimos.length > 0 && (
        <div className="rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">Últimos consumos</p>
          <ul className="divide-y divide-[#f5f0ea] text-xs">
            {ficha.ultimos.map((c) => (
              <li key={c.id} className="flex justify-between gap-2 py-1.5">
                <span className="text-[#3d2c24]">
                  {NOMBRE_CANJE[c.tipo]}
                  {c.detalle ? ` · ${c.detalle}` : ''}
                </span>
                <span className="shrink-0 text-[#7d6c64]">
                  {NOMBRE_SUCURSAL[c.sucursal]} · {fmtFechaHora(c.created_at)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!hecho && (
        <button type="button" onClick={onOtro} className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl text-sm font-semibold text-[#7d6c64]">
          <RotateCcw className="size-4" aria-hidden /> Escanear otra libreta
        </button>
      )}
    </div>
  )
}
