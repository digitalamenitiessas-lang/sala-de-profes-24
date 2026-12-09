'use client'

import { useRef, useState } from 'react'
import useSWR from 'swr'
import {
  AlertTriangle, Camera, Check, ChevronDown, Circle, ExternalLink, EyeOff, ImageOff, Link2, Loader2, Minus, Package,
  Plus, Save, Undo2, X,
} from 'lucide-react'
import { apiFetcher } from '@/lib/swr/fetchers'
import { errorToast, successToast } from '@/lib/toast-helpers'
import { cn } from '@/lib/utils'
import type { EstadoWeb, ProductoStaff, PromoStaff, RespuestaConfigStaff } from '@/lib/tienda/tipos'
import { Campo, INPUT, Interruptor } from './campos'
import { fmtPesos, parsePesos } from './formato'

// ---------------------------------------------------------------------------
// Productos de la tienda web (socio y encargado): lista con el estado de cada
// uno en la web y un editor con la vista previa en vivo de la tarjeta tal como
// la ve el cliente. Cada producto se guarda solo (no hace falta tocar Ajustes).
// La foto se sube apenas se elige.
// ---------------------------------------------------------------------------

const CLAVE_CONFIG = '/api/tienda/config'

type Form = {
  nombre: string
  presentacion: string
  descripcion: string
  precio: string
  disponible: boolean
  max: string
  activo: boolean
  /** Id del producto de Fudo vinculado ('' = sin vincular). */
  fudo: string
}

function aForm(p: ProductoStaff): Form {
  return {
    nombre: p.nombre,
    presentacion: p.presentacion ?? '',
    descripcion: p.descripcion ?? '',
    precio: p.precio > 0 ? String(p.precio) : '',
    disponible: p.disponible,
    max: String(p.max_por_pedido),
    activo: p.activo,
    fudo: p.fudo_product_id ?? '',
  }
}

const igual = (a: Form, b: Form) => (Object.keys(a) as (keyof Form)[]).every((k) => a[k] === b[k])

/** Por qué un producto no aparece en la web (null = aparece). Igual que el filtro de la landing. */
function motivoOculto(p: { con_opciones: boolean; activo: boolean; disponible: boolean; precio: number }): string | null {
  if (p.con_opciones) return null
  if (!p.activo) return 'Está oculto'
  if (!(p.precio > 0)) return 'No tiene precio'
  if (!p.disponible) return 'Está sin stock'
  return null
}

/** Promos que la web muestra pegadas al producto (activas, sin código y vigentes). */
function promosVisibles(promos: PromoStaff[] | undefined, productoId: string): PromoStaff[] {
  const ahora = Date.now()
  return (promos ?? []).filter(
    (p) =>
      p.producto_id === productoId &&
      p.activa &&
      !p.codigo &&
      (!p.desde || new Date(p.desde).getTime() <= ahora) &&
      (!p.hasta || new Date(p.hasta).getTime() >= ahora),
  )
}

function etiquetaPromo(p: PromoStaff): string {
  switch (p.tipo) {
    case 'porcentaje':
      return `−${p.valor}%`
    case 'monto':
      return `−${fmtPesos(p.valor)}`
    case 'envio_gratis':
      return 'Envío gratis'
    case 'lleva_paga':
      return `${p.lleva}x${p.paga}`
  }
}

function linkProducto(web: EstadoWeb, slug: string): string {
  const q = new URLSearchParams({ sucursal: web.sucursal, producto: slug })
  return `${web.sitio}/?${q.toString()}#cafe`
}

/** Achica la foto en el teléfono antes de subirla (más rápido y sin pasar los 8 MB). */
async function achicarFoto(archivo: File): Promise<File> {
  try {
    const bmp = await createImageBitmap(archivo)
    const escala = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * escala)
    canvas.height = Math.round(bmp.height * escala)
    canvas.getContext('2d')?.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    bmp.close()
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.86))
    if (!blob) return archivo
    return new File([blob], archivo.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    return archivo
  }
}

/* ------------------------------------------------------------------ */
/* Vista previa: la tarjeta de la landing                              */
/* ------------------------------------------------------------------ */

function VistaWeb({
  form, producto, promos, web,
}: { form: Form; producto: ProductoStaff; promos: PromoStaff[]; web: EstadoWeb }) {
  const precio = parsePesos(form.precio) ?? 0
  const oculto = motivoOculto({ con_opciones: producto.con_opciones, activo: form.activo, disponible: form.disponible, precio })
  const nombre = form.nombre.trim() || 'Nombre del producto'

  return (
    <figure className="overflow-hidden rounded-2xl ring-1 ring-[#ebe6df]">
      {/* Barrita de navegador, para que se entienda que es la web */}
      <div className="flex items-center gap-1.5 bg-[#3d2c24] px-3 py-1.5">
        <span className="flex gap-1" aria-hidden>
          <span className="size-1.5 rounded-full bg-white/40" />
          <span className="size-1.5 rounded-full bg-white/40" />
          <span className="size-1.5 rounded-full bg-white/40" />
        </span>
        <span className="truncate text-[10px] text-white/70">{web.sitio.replace(/^https?:\/\//, '')}</span>
      </div>
      <div className="relative bg-[#f4ede1] p-3">
        {producto.con_opciones ? (
          <div className="rounded-xl border-2 border-[#1e1a15]/30 bg-white/85 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#005938]">Café de la casa</p>
            <p className="mt-1 text-lg font-bold text-[#1e1a15]">
              {nombre}
              {form.presentacion.trim() && <span className="font-semibold text-[#5a5047]"> · {form.presentacion.trim()}</span>}
            </p>
            <p className="mt-1 text-xl font-bold tabular-nums text-[#b23121]">
              {form.disponible && precio > 0 ? fmtPesos(precio) : 'Agotado'}
            </p>
            <p className="mt-2 text-xs text-[#5a5047]">
              El café sale arriba de todo, con la bolsa ilustrada y la elección de molienda. Sin stock, la web lo muestra agotado.
            </p>
          </div>
        ) : (
          <div
            className={cn(
              'mx-auto flex max-w-[300px] flex-col overflow-hidden rounded-xl border-2 border-[#1e1a15]/30 bg-white/85',
              oculto && 'opacity-40 grayscale',
            )}
          >
            {producto.imagen_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={producto.imagen_url} alt="" className="aspect-[4/3] w-full object-cover" />
            ) : (
              <div aria-hidden className="grid aspect-[4/3] w-full place-items-center bg-[#e6dccb]/60">
                <Package className="size-10 text-[#5a5047]" strokeWidth={1.5} />
              </div>
            )}
            <div className="flex flex-col gap-2 p-3">
              <div>
                {promos.map((pr) => (
                  <span key={pr.id} className="mb-1 mr-1 inline-block -rotate-2 rounded bg-[#d6402c] px-1.5 py-0.5 text-xs font-bold text-white">
                    {etiquetaPromo(pr)}
                  </span>
                ))}
                <p className="text-base font-bold leading-tight text-[#1e1a15]">
                  {nombre}
                  {form.presentacion.trim() && <span className="font-semibold text-[#5a5047]"> · {form.presentacion.trim()}</span>}
                </p>
                {form.descripcion.trim() && (
                  <p className="mt-1 whitespace-pre-line text-sm leading-snug text-[#5a5047]">{form.descripcion.trim()}</p>
                )}
                <p className="mt-1 text-lg font-bold tabular-nums text-[#b23121]">{precio > 0 ? fmtPesos(precio) : '$ —'}</p>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#005938]">
                <Link2 className="size-3.5" aria-hidden />
                Compartir
              </span>
              <div className="flex items-center gap-2" aria-hidden>
                <span className="grid size-8 place-items-center rounded-full border-2 border-[#1e1a15] opacity-35">
                  <Minus className="size-4" />
                </span>
                <span className="min-w-6 text-center text-xl font-bold text-[#1e1a15]">0</span>
                <span className="grid size-8 place-items-center rounded-full border-2 border-[#1e1a15]">
                  <Plus className="size-4" />
                </span>
              </div>
            </div>
          </div>
        )}
        {oculto && (
          <p className="absolute inset-x-3 top-1/2 -translate-y-1/2 rounded-xl bg-[#3d2c24] px-3 py-2 text-center text-xs font-semibold text-white shadow-lg">
            <EyeOff className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />
            No aparece en la web: {oculto.toLowerCase()}.
          </p>
        )}
      </div>
      <figcaption className="bg-white px-3 py-1.5 text-[10px] text-[#a39e97]">
        Vista previa: se actualiza mientras escribís. La foto se recorta así (4:3).
      </figcaption>
    </figure>
  )
}

/* ------------------------------------------------------------------ */
/* Lista de controles para que se vea bien                             */
/* ------------------------------------------------------------------ */

function Checklist({ items }: { items: { ok: boolean; texto: string }[] }) {
  const faltan = items.filter((i) => !i.ok).length
  return (
    <div className="rounded-xl bg-[#faf8f5] px-3 py-2">
      <p className="text-[11px] font-semibold text-[#3d2c24]">
        {faltan === 0 ? 'Listo para vender' : `Para que se vea bien te falta${faltan > 1 ? 'n' : ''} ${faltan}`}
      </p>
      <ul className="mt-1 space-y-0.5">
        {items.map((i) => (
          <li key={i.texto} className={cn('flex items-center gap-1.5 text-[11px]', i.ok ? 'text-[#006d5a]' : 'text-[#7d6c64]')}>
            {i.ok ? <Check className="size-3.5 shrink-0" aria-hidden /> : <Circle className="size-3.5 shrink-0" aria-hidden />}
            {i.texto}
          </li>
        ))}
      </ul>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Editor de un producto                                               */
/* ------------------------------------------------------------------ */

function Editor({
  producto, promos, web, onGuardado, onFoto, onCerrar,
}: {
  producto: ProductoStaff
  promos: PromoStaff[]
  web: EstadoWeb
  onGuardado: (d: RespuestaConfigStaff) => void
  onFoto: (url: string | null) => void
  onCerrar: () => void
}) {
  const original = aForm(producto)
  const [formActual, setForm] = useState<Form>(original)
  const form = formActual
  const [guardando, setGuardando] = useState(false)
  const [subiendo, setSubiendo] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputFoto = useRef<HTMLInputElement>(null)
  const cambiado = !igual(form, original)
  const precio = parsePesos(form.precio)
  const set = (c: Partial<Form>) => setForm((f) => ({ ...f, ...c }))

  async function subirFoto(archivo: File) {
    setSubiendo(true)
    try {
      const fd = new FormData()
      fd.append('foto', await achicarFoto(archivo))
      const res = await fetch(`/api/tienda/productos/${producto.id}/foto`, { method: 'POST', body: fd })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? `Error ${res.status}`)
      onFoto(json.imagen_url ?? null)
      successToast('Foto guardada', 'Ya se ve en la web.')
    } catch (err) {
      errorToast('No se pudo subir la foto', err)
    } finally {
      setSubiendo(false)
      if (inputFoto.current) inputFoto.current.value = ''
    }
  }

  async function sacarFoto() {
    setSubiendo(true)
    try {
      const res = await fetch(`/api/tienda/productos/${producto.id}/foto`, { method: 'DELETE' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? `Error ${res.status}`)
      onFoto(null)
    } catch (err) {
      errorToast('No se pudo sacar la foto', err)
    } finally {
      setSubiendo(false)
    }
  }

  async function guardar(extra: Partial<Form> = {}) {
    setError(null)
    const form = { ...formActual, ...extra }
    const precioForm = parsePesos(form.precio)
    if (form.nombre.trim().length < 2) return setError('Poné el nombre del producto.')
    const conFudo = Boolean(form.fudo)
    if (!conFudo && precioForm === null) return setError('Revisá el precio: solo números, por ejemplo 9500.')
    if (!conFudo && form.disponible && !((precioForm ?? 0) > 0)) return setError('Poné el precio antes de marcar que hay stock.')
    setGuardando(true)
    try {
      const res = await fetch(CLAVE_CONFIG, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productos: [
            {
              id: producto.id,
              nombre: form.nombre.trim(),
              // Vinculado a Fudo: el precio lo pone Fudo.
              ...(conFudo ? {} : { precio: precioForm }),
              fudo_product_id: form.fudo || null,
              disponible: form.disponible,
              max_por_pedido: Number(form.max),
              descripcion: form.descripcion.trim() || null,
              presentacion: form.presentacion.trim() || null,
              ...(producto.con_opciones ? {} : { activo: form.activo }),
            },
          ],
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) return setError(json.error ?? 'No se pudo guardar.')
      const nuevos = json as RespuestaConfigStaff
      onGuardado(nuevos)
      const p = nuevos.productos.find((x) => x.id === producto.id)
      const oculto = p ? motivoOculto(p) : null
      successToast('Producto guardado', oculto ? `No aparece en la web: ${oculto.toLowerCase()}.` : 'Ya se ve así en la web.')
    } catch (err) {
      errorToast('No se pudo guardar', err)
    } finally {
      setGuardando(false)
    }
  }

  const checklist = producto.con_opciones
    ? [
        { ok: precio !== null && precio > 0, texto: 'Precio' },
        { ok: form.disponible, texto: 'Hay stock' },
      ]
    : [
        { ok: Boolean(producto.imagen_url), texto: 'Foto (horizontal y con buena luz)' },
        { ok: form.descripcion.trim().length >= 15, texto: 'Descripción: qué trae o cómo es' },
        { ok: precio !== null && precio > 0, texto: 'Precio' },
        { ok: form.disponible && form.activo, texto: 'Prendido: hay stock y se muestra' },
      ]

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void guardar()
      }}
      className="space-y-3 border-t border-[#f5f0ea] px-3 pb-3 pt-3"
    >
      <VistaWeb form={form} producto={producto} promos={promos} web={web} />

      <Checklist items={checklist} />

      {!producto.con_opciones && (
        <div className="flex flex-wrap gap-2">
          <input
            ref={inputFoto}
            type="file"
            accept="image/*"
            className="sr-only"
            aria-label={`Foto de ${producto.nombre}`}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void subirFoto(f)
            }}
          />
          <button
            type="button"
            onClick={() => inputFoto.current?.click()}
            disabled={subiendo}
            className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#f3efe9] px-3 text-xs font-semibold text-[#3d2c24] active:scale-95 disabled:opacity-60"
          >
            {subiendo ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Camera className="size-4" aria-hidden />}
            {producto.imagen_url ? 'Cambiar foto' : 'Sacar o subir foto'}
          </button>
          {producto.imagen_url && (
            <button
              type="button"
              onClick={() => void sacarFoto()}
              disabled={subiendo}
              className="flex h-11 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-[#ea504c] ring-1 ring-[#ea504c]/30 active:scale-95 disabled:opacity-60"
            >
              <X className="size-4" aria-hidden />
              Quitar
            </button>
          )}
        </div>
      )}

      <Campo label="Nombre">
        {(id) => <input id={id} value={form.nombre} onChange={(e) => set({ nombre: e.target.value })} maxLength={80} className={INPUT} />}
      </Campo>
      <div className="grid grid-cols-2 gap-2">
        <Campo label="Presentación" ayuda='Ej.: "250 g", "Para 2".'>
          {(id) => <input id={id} value={form.presentacion} onChange={(e) => set({ presentacion: e.target.value })} maxLength={40} className={INPUT} />}
        </Campo>
        <Campo label="Precio" ayuda={form.fudo ? 'Lo pone Fudo' : precio && precio > 0 ? fmtPesos(precio) : 'Solo números'}>
          {(id) => (
            <input
              id={id}
              inputMode="decimal"
              value={form.precio}
              onChange={(e) => set({ precio: e.target.value })}
              placeholder="9500"
              readOnly={Boolean(form.fudo)}
              className={cn(INPUT, 'tabular-nums', form.fudo && 'bg-[#faf8f5] text-[#7d6c64]')}
            />
          )}
        </Campo>
      </div>
      <VinculoFudo
        fudoId={form.fudo}
        actual={producto.fudo_product_id === form.fudo ? producto.fudo : null}
        onElegir={(p) => set(p ? { fudo: p.id, precio: String(p.precio) } : { fudo: '' })}
      />
      <Campo label="Descripción" ayuda={`${form.descripcion.length}/300 · Sale debajo del nombre.`}>
        {(id) => (
          <textarea
            id={id}
            value={form.descripcion}
            onChange={(e) => set({ descripcion: e.target.value })}
            maxLength={300}
            rows={3}
            placeholder="Medialunas, 2 cafés en grano de 250 g y una taza de la casa."
            className={cn(INPUT, 'h-auto py-2')}
          />
        )}
      </Campo>
      <Campo label="Máximo por pedido" ayuda="Cuántos puede llevar una persona en una compra.">
        {(id) => (
          <input id={id} type="number" inputMode="numeric" min={1} max={20} value={form.max} onChange={(e) => set({ max: e.target.value })} className={INPUT} />
        )}
      </Campo>

      <div className="rounded-xl bg-white">
        <Interruptor
          activo={form.disponible}
          onChange={(v) => set({ disponible: v })}
          label={form.disponible ? 'Hay stock' : 'Sin stock'}
          descripcion={producto.con_opciones ? 'Sin stock, la web lo muestra agotado.' : 'Sin stock, desaparece de la web hasta que lo vuelvas a prender.'}
        />
        {!producto.con_opciones && (
          <Interruptor
            activo={form.activo}
            onChange={(v) => set({ activo: v })}
            label={form.activo ? 'Se muestra en la web' : 'Oculto en la web'}
            descripcion="Ocultalo si ya no lo vendés. Los pedidos viejos lo siguen mostrando."
          />
        )}
      </div>

      <div aria-live="polite">
        {error && (
          <p className="flex items-start gap-1.5 rounded-xl bg-[#fef2f2] px-3 py-2 text-xs font-semibold text-[#ea504c]">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {error}
          </p>
        )}
      </div>

      <div className="sticky bottom-[calc(8.75rem+env(safe-area-inset-bottom))] z-[51] sm:bottom-24 flex gap-2 rounded-2xl bg-white/95 py-1 backdrop-blur">
        {cambiado ? (
          <button
            type="button"
            onClick={() => {
              setForm(original)
              setError(null)
            }}
            disabled={guardando}
            className="flex h-12 items-center justify-center gap-1.5 rounded-xl bg-[#f3efe9] px-4 text-xs font-semibold text-[#7d6c64] active:scale-95"
          >
            <Undo2 className="size-4" aria-hidden />
            Descartar
          </button>
        ) : (
          <button
            type="button"
            onClick={onCerrar}
            className="flex h-12 items-center justify-center rounded-xl bg-[#f3efe9] px-4 text-xs font-semibold text-[#7d6c64] active:scale-95"
          >
            Cerrar
          </button>
        )}
        <button
          type="submit"
          disabled={!cambiado || guardando}
          className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-[#3d2c24] text-sm font-semibold text-white active:scale-[0.98] disabled:opacity-40"
        >
          {guardando ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
          {cambiado ? 'Guardar cambios' : 'Sin cambios'}
        </button>
      </div>

      {!producto.con_opciones && !producto.activo && (
        <button
          type="button"
          onClick={() => void guardar({ activo: true, disponible: true })}
          disabled={guardando}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#006d5a] text-sm font-semibold text-white active:scale-[0.98] disabled:opacity-60"
        >
          <Check className="size-4" aria-hidden />
          {producto.imagen_url ? 'Publicar en la web' : 'Publicar igual, sin foto'}
        </button>
      )}

      {!cambiado && !motivoOculto(producto) && (
        <a
          href={producto.con_opciones ? web.url : linkProducto(web, producto.slug)}
          target="_blank"
          rel="noreferrer"
          className="flex h-11 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold text-[#006d5a] ring-1 ring-[#006d5a]/30 active:scale-95"
        >
          <ExternalLink className="size-4" aria-hidden />
          Verlo en la web
        </a>
      )}
    </form>
  )
}

/* ------------------------------------------------------------------ */
/* Alta                                                                */
/* ------------------------------------------------------------------ */

function NuevoProducto({ onCreado }: { onCreado: (p: ProductoStaff) => void }) {
  const [abierto, setAbierto] = useState(false)
  const [nombre, setNombre] = useState('')
  const [precio, setPrecio] = useState('')
  const [creando, setCreando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function crear() {
    setError(null)
    const p = parsePesos(precio)
    if (nombre.trim().length < 2) return setError('Poné el nombre del producto.')
    if (p === null || p <= 0) return setError('Poné el precio (solo números, por ejemplo 25000).')
    setCreando(true)
    try {
      const res = await fetch('/api/tienda/productos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Se crea como borrador (oculto): aparece en la web cuando lo publican, ya con foto y descripción.
        body: JSON.stringify({ nombre: nombre.trim(), precio: p, borrador: true }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? `Error ${res.status}`)
      onCreado(json.producto as ProductoStaff)
      setNombre('')
      setPrecio('')
      setAbierto(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo agregar.')
    } finally {
      setCreando(false)
    }
  }

  if (!abierto) {
    return (
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="flex h-12 w-full items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-[#006d5a]/40 text-sm font-semibold text-[#006d5a] active:scale-95"
      >
        <Plus className="size-4" aria-hidden />
        Agregar producto
      </button>
    )
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void crear()
      }}
      className="space-y-2 rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]"
    >
      <p className="text-sm font-semibold text-[#3d2c24]">Producto nuevo</p>
      <p className="text-[11px] text-[#7d6c64]">Empezá con el nombre y el precio. Después le sumás foto y descripción y lo ves como queda.</p>
      <Campo label="Nombre">
        {(id) => <input id={id} value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={80} placeholder="Box Desayuno" autoFocus className={INPUT} />}
      </Campo>
      <Campo label="Precio">
        {(id) => <input id={id} value={precio} onChange={(e) => setPrecio(e.target.value)} inputMode="decimal" placeholder="25000" className={INPUT} />}
      </Campo>
      {error && <p className="text-xs font-semibold text-[#ea504c]">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={() => setAbierto(false)} disabled={creando} className="flex h-11 flex-1 items-center justify-center rounded-xl bg-[#f3efe9] text-xs font-semibold text-[#7d6c64]">
          Cancelar
        </button>
        <button type="submit" disabled={creando} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#006d5a] text-xs font-semibold text-white disabled:opacity-60">
          {creando ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
          Crear y seguir
        </button>
      </div>
    </form>
  )
}

/* ------------------------------------------------------------------ */
/* Panel                                                               */
/* ------------------------------------------------------------------ */

function Chip({ p }: { p: ProductoStaff }) {
  const oculto = motivoOculto(p)
  if (p.con_opciones && !p.disponible) return <span className="rounded-full bg-[#fdf6ec] px-2 py-0.5 text-[10px] font-semibold text-[#d4943a]">Agotado en la web</span>
  if (oculto) return <span className="rounded-full bg-[#f3efe9] px-2 py-0.5 text-[10px] font-semibold text-[#7d6c64]">No aparece · {oculto.toLowerCase()}</span>
  return <span className="rounded-full bg-[#e8f5f1] px-2 py-0.5 text-[10px] font-semibold text-[#006d5a]">En la web</span>
}

export function ProductosTienda() {
  const { data, error, isLoading, mutate } = useSWR<RespuestaConfigStaff>(CLAVE_CONFIG, apiFetcher, { revalidateOnFocus: false })
  const { data: promos } = useSWR<{ promos: PromoStaff[] }>('/api/tienda/promos', apiFetcher, { revalidateOnFocus: false })
  const [abierto, setAbierto] = useState<string | null>(null)
  const [version, setVersion] = useState(0)

  if (isLoading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="size-5 animate-spin text-[#006d5a]" aria-label="Cargando productos" />
      </div>
    )
  }
  if (error || !data) {
    return (
      <p className="flex items-start gap-1.5 rounded-xl bg-[#fef2f2] px-3 py-2 text-xs font-semibold text-[#ea504c]">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {error instanceof Error ? error.message : 'No se pudieron cargar los productos.'}
      </p>
    )
  }

  const enLaWeb = data.productos.filter((p) => !motivoOculto(p) && (p.disponible || !p.con_opciones)).length

  function cambiarFoto(id: string, url: string | null) {
    void mutate(
      (d) => (d ? { ...d, productos: d.productos.map((p) => (p.id === id ? { ...p, imagen_url: url } : p)) } : d),
      { revalidate: false },
    )
  }

  return (
    <div className="space-y-3">
      <p className="px-1 text-xs text-[#7d6c64]">
        {enLaWeb} de {data.productos.length} {data.productos.length === 1 ? 'producto aparece' : 'productos aparecen'} en la web. Tocá uno para editarlo y ver cómo queda.
      </p>

      <ul className="space-y-2">
        {data.productos.map((p) => {
          const open = abierto === p.id
          return (
            <li key={p.id} className={cn('overflow-hidden rounded-2xl bg-white ring-1', open ? 'ring-[#006d5a]' : 'ring-[#ebe6df]')}>
              <button
                type="button"
                onClick={() => setAbierto(open ? null : p.id)}
                aria-expanded={open}
                className="flex w-full items-center gap-3 p-2.5 text-left"
              >
                <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#f3efe9]">
                  {p.imagen_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.imagen_url} alt="" className="size-full object-cover" />
                  ) : (
                    <ImageOff className="size-5 text-[#a39e97]" aria-hidden />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-[#3d2c24]">
                    {p.nombre}
                    {p.presentacion && <span className="font-normal text-[#7d6c64]"> · {p.presentacion}</span>}
                  </span>
                  <span className="block text-xs tabular-nums text-[#7d6c64]">
                    {p.precio > 0 ? fmtPesos(p.precio) : 'Sin precio'}
                    {p.fudo && p.fudo.stock !== null && ` · Stock en Fudo: ${p.fudo.stock}`}
                  </span>
                  <span className="mt-1 flex flex-wrap gap-1">
                    <Chip p={p} />
                    {!p.con_opciones && !p.imagen_url && (
                      <span className="rounded-full bg-[#fdf6ec] px-2 py-0.5 text-[10px] font-semibold text-[#d4943a]">Falta foto</span>
                    )}
                  </span>
                </span>
                <ChevronDown className={cn('size-4 shrink-0 text-[#a39e97] transition-transform', open && 'rotate-180')} aria-hidden />
              </button>
              {open && (
                <Editor
                  key={`${p.id}-${version}`}
                  producto={p}
                  promos={promosVisibles(promos?.promos, p.id)}
                  web={data.web}
                  onFoto={(url) => cambiarFoto(p.id, url)}
                  onCerrar={() => setAbierto(null)}
                  onGuardado={(nuevos) => {
                    void mutate(nuevos, { revalidate: false })
                    setVersion((v) => v + 1)
                  }}
                />
              )}
            </li>
          )
        })}
      </ul>

      <NuevoProducto
        onCreado={(nuevo) => {
          void mutate((d) => (d ? { ...d, productos: [...d.productos, nuevo] } : d), { revalidate: false })
          setAbierto(nuevo.id)
          successToast('Producto creado', 'Sumale foto y descripción, y mirá cómo queda.')
        }}
      />
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Vínculo con Fudo: precio y stock salen de Fudo                      */
/* ------------------------------------------------------------------ */

type ProductoFudoUI = { id: string; nombre: string; precio: number; stock: number | null }

function VinculoFudo({
  fudoId,
  actual,
  onElegir,
}: {
  fudoId: string
  actual: { nombre: string; precio: number; stock: number | null } | null
  onElegir: (p: ProductoFudoUI | null) => void
}) {
  const [buscar, setBuscar] = useState('')
  const [resultados, setResultados] = useState<ProductoFudoUI[] | null>(null)
  const [elegido, setElegido] = useState<ProductoFudoUI | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mostrado = fudoId ? (elegido && elegido.id === fudoId ? elegido : actual ? { id: fudoId, ...actual } : null) : null

  async function consultar() {
    setCargando(true)
    setError(null)
    try {
      const res = await fetch(`/api/tienda/productos/fudo?buscar=${encodeURIComponent(buscar.trim())}`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok) return setError(json.error ?? 'No pudimos consultar Fudo.')
      setResultados((json.productos ?? []) as ProductoFudoUI[])
    } catch {
      setError('No pudimos consultar Fudo. Revisá la conexión.')
    } finally {
      setCargando(false)
    }
  }

  return (
    <div className="rounded-xl bg-white p-3 ring-1 ring-[#ebe6df]">
      <p className="text-xs font-semibold text-[#3d2c24]">Stock y precio desde Fudo</p>
      {fudoId ? (
        <div className="mt-2 flex items-start justify-between gap-2">
          <div className="min-w-0 text-xs text-[#3d2c24]">
            <p className="font-semibold">{mostrado?.nombre ?? `Producto de Fudo #${fudoId}`}</p>
            <p className="text-[#7d6c64]">
              {mostrado ? `${fmtPesos(mostrado.precio)} · ${mostrado.stock === null ? 'Fudo no controla su stock' : `Stock: ${mostrado.stock}`}` : 'Se actualiza al guardar.'}
            </p>
            <p className="mt-1 text-[11px] text-[#7d6c64]">
              La web usa este precio y este stock. Cada venta web cobrada se descuenta en Fudo.
            </p>
          </div>
          <button type="button" onClick={() => onElegir(null)} className="h-9 shrink-0 rounded-lg px-2 text-xs font-semibold text-[#b23121]">
            Desvincular
          </button>
        </div>
      ) : (
        <>
          <p className="mt-1 text-[11px] text-[#7d6c64]">
            Vinculalo al producto de Fudo para que el precio y el stock sean los mismos en todos lados.
          </p>
          <div className="mt-2 flex gap-2">
            <input
              value={buscar}
              onChange={(e) => setBuscar(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void consultar()
                }
              }}
              placeholder="Ej.: cuarto de café"
              className={cn(INPUT, 'flex-1')}
            />
            <button
              type="button"
              onClick={() => void consultar()}
              disabled={cargando}
              className="h-11 shrink-0 rounded-xl bg-[#3d2c24] px-3 text-xs font-semibold text-white disabled:opacity-50"
            >
              {cargando ? 'Buscando…' : 'Buscar en Fudo'}
            </button>
          </div>
          {error && <p className="mt-1 text-xs font-semibold text-[#b23121]">{error}</p>}
          {resultados && (
            <ul className="mt-2 max-h-56 divide-y divide-[#ebe6df] overflow-y-auto rounded-lg ring-1 ring-[#ebe6df]">
              {resultados.length === 0 && <li className="p-2 text-xs text-[#7d6c64]">No encontramos productos con ese nombre.</li>}
              {resultados.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setElegido(r)
                      setResultados(null)
                      onElegir(r)
                    }}
                    className="flex w-full items-center justify-between gap-2 p-2 text-left text-xs"
                  >
                    <span className="min-w-0 truncate font-semibold text-[#3d2c24]">{r.nombre}</span>
                    <span className="shrink-0 tabular-nums text-[#7d6c64]">
                      {fmtPesos(r.precio)} · {r.stock === null ? 'sin control de stock' : `stock ${r.stock}`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
