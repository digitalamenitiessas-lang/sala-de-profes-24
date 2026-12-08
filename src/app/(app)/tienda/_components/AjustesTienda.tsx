'use client'

import { useId, useRef, useState, type ReactNode } from 'react'
import useSWR from 'swr'
import { AlertTriangle, Camera, Check, ImageOff, KeyRound, CreditCard, Loader2, Lock, Plus, Save, X } from 'lucide-react'
import { apiFetcher } from '@/lib/swr/fetchers'
import { errorToast, successToast } from '@/lib/toast-helpers'
import { cn } from '@/lib/utils'
import type { ConfigPatchBody, ProductoStaff, RespuestaConfigStaff } from '@/lib/tienda/tipos'
import { fmtPesos } from './formato'

// ---------------------------------------------------------------------------
// Ajustes de la tienda web (solo socio y encargado):
// interruptor de venta, datos de pago, WhatsApp, retiro, reserva, mensaje y,
// por producto, precio / disponible / máximo por pedido.
// Los datos de cobro (alias, CBU, titular, banco, CUIT y WhatsApp) los cambia
// solo un socio: para el encargado van de solo lectura y no se mandan. El
// servidor igual lo controla (403).
// ---------------------------------------------------------------------------

const INPUT =
  'h-11 w-full rounded-xl border border-[#ebe6df] bg-white px-3 text-sm text-[#3d2c24] placeholder:text-[#a39e97] focus:border-[#006d5a] focus:outline-none focus:ring-1 focus:ring-[#006d5a]'

const SOLO_LECTURA = 'bg-[#faf8f5] text-[#7d6c64] focus:border-[#ebe6df] focus:ring-0'

const LEYENDA_SOLO_SOCIO = 'Los datos de cobro los cambia un socio.'

/** "9.500" / "9500" / "9500,50" / "$ 9.500" → 9500 | 9500.5. null si no se entiende. */
function parsePesos(v: string): number | null {
  let t = v.replace(/[$\s]/g, '')
  if (t === '') return 0
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '')
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? n : null
}

function Campo({ label, ayuda, children }: { label: string; ayuda?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">
        {label}
      </label>
      {children(id)}
      {ayuda && <p className="mt-1 text-[11px] text-[#a39e97]">{ayuda}</p>}
    </div>
  )
}

function Interruptor({
  activo, onChange, label, descripcion,
}: { activo: boolean; onChange: (v: boolean) => void; label: string; descripcion?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={activo}
      onClick={() => onChange(!activo)}
      className="flex min-h-11 w-full items-center gap-3 text-left"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-[#3d2c24]">{label}</span>
        {descripcion && <span className="block text-[11px] text-[#a39e97]">{descripcion}</span>}
      </span>
      <span
        aria-hidden
        className={cn(
          'relative h-7 w-12 shrink-0 rounded-full transition-colors',
          activo ? 'bg-[#006d5a]' : 'bg-[#d9d3cb]',
        )}
      >
        <span
          className={cn(
            'absolute top-1 size-5 rounded-full bg-white shadow transition-transform',
            activo ? 'translate-x-6' : 'translate-x-1',
          )}
        />
      </span>
    </button>
  )
}

type ProductoForm = {
  id: string
  nombre: string
  presentacion: string
  descripcion: string
  precio: string
  disponible: boolean
  max: string
  activo: boolean
  imagen_url: string | null
  con_opciones: boolean
}

function aForm(p: ProductoStaff): ProductoForm {
  return {
    id: p.id,
    nombre: p.nombre,
    presentacion: p.presentacion ?? '',
    descripcion: p.descripcion ?? '',
    precio: p.precio > 0 ? String(p.precio) : '',
    disponible: p.disponible,
    max: String(p.max_por_pedido),
    activo: p.activo,
    imagen_url: p.imagen_url,
    con_opciones: p.con_opciones,
  }
}

/** Foto del producto: se sube apenas se elige (no espera a "Guardar ajustes"). */
function FotoProducto({ producto, onCambio }: { producto: ProductoForm; onCambio: (url: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [subiendo, setSubiendo] = useState(false)

  async function subir(archivo: File) {
    setSubiendo(true)
    try {
      const form = new FormData()
      form.append('foto', archivo)
      const res = await fetch(`/api/tienda/productos/${producto.id}/foto`, { method: 'POST', body: form })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? `Error ${res.status}`)
      onCambio(json.imagen_url ?? null)
      successToast('Foto guardada', `Ya se ve en la web: ${producto.nombre}`)
    } catch (err) {
      errorToast('No se pudo subir la foto', err)
    } finally {
      setSubiendo(false)
      if (input.current) input.current.value = ''
    }
  }

  async function sacar() {
    setSubiendo(true)
    try {
      const res = await fetch(`/api/tienda/productos/${producto.id}/foto`, { method: 'DELETE' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? `Error ${res.status}`)
      onCambio(null)
    } catch (err) {
      errorToast('No se pudo sacar la foto', err)
    } finally {
      setSubiendo(false)
    }
  }

  return (
    <div className="flex items-center gap-3">
      <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#f3efe9]">
        {producto.imagen_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={producto.imagen_url} alt="" className="size-full object-cover" />
        ) : (
          <ImageOff className="size-5 text-[#a39e97]" aria-hidden />
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <input
          ref={input}
          type="file"
          accept="image/*"
          className="sr-only"
          aria-label={`Foto de ${producto.nombre}`}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void subir(f)
          }}
        />
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={subiendo}
          className="flex h-9 items-center gap-1.5 rounded-lg bg-[#f3efe9] px-2.5 text-[11px] font-semibold text-[#3d2c24] active:scale-95 disabled:opacity-60"
        >
          {subiendo ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Camera className="size-3.5" aria-hidden />}
          {producto.imagen_url ? 'Cambiar foto' : 'Subir foto'}
        </button>
        {producto.imagen_url && (
          <button
            type="button"
            onClick={() => void sacar()}
            disabled={subiendo}
            className="flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-semibold text-[#ea504c] ring-1 ring-[#ea504c]/30 active:scale-95 disabled:opacity-60"
          >
            <X className="size-3.5" aria-hidden />
            Sacar
          </button>
        )}
      </div>
    </div>
  )
}

/** Alta rápida de un producto (Box, taza…). Se crea al tocar "Agregar". */
function NuevoProducto({ onCreado }: { onCreado: (p: ProductoStaff) => void }) {
  const [abierto, setAbierto] = useState(false)
  const [nombre, setNombre] = useState('')
  const [presentacion, setPresentacion] = useState('')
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
        body: JSON.stringify({ nombre: nombre.trim(), presentacion: presentacion.trim() || null, precio: p }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? `Error ${res.status}`)
      onCreado(json.producto as ProductoStaff)
      successToast('Producto agregado', 'Subile una foto y una descripción, y tocá "Guardar ajustes".')
      setNombre('')
      setPresentacion('')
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
        className="mt-4 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl text-xs font-semibold text-[#006d5a] ring-1 ring-[#006d5a]/30 active:scale-95"
      >
        <Plus className="size-3.5" aria-hidden />
        Agregar producto (Box, taza…)
      </button>
    )
  }
  return (
    <div className="mt-4 space-y-2 rounded-xl bg-[#faf8f5] p-3">
      <p className="text-xs font-semibold text-[#3d2c24]">Producto nuevo</p>
      <Campo label="Nombre">
        {(id) => <input id={id} value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={80} placeholder="Box Desayuno" className={INPUT} />}
      </Campo>
      <div className="grid grid-cols-2 gap-2">
        <Campo label="Presentación">
          {(id) => <input id={id} value={presentacion} onChange={(e) => setPresentacion(e.target.value)} maxLength={40} placeholder="Para 2" className={INPUT} />}
        </Campo>
        <Campo label="Precio">
          {(id) => <input id={id} value={precio} onChange={(e) => setPrecio(e.target.value)} inputMode="decimal" placeholder="25000" className={INPUT} />}
        </Campo>
      </div>
      {error && <p className="text-xs font-semibold text-[#ea504c]">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={() => setAbierto(false)} disabled={creando} className="flex h-11 flex-1 items-center justify-center rounded-xl bg-[#f3efe9] text-xs font-semibold text-[#7d6c64]">
          Cancelar
        </button>
        <button type="button" onClick={() => void crear()} disabled={creando} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#006d5a] text-xs font-semibold text-white disabled:opacity-60">
          {creando ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
          Agregar
        </button>
      </div>
    </div>
  )
}

function Formulario({ datos, onGuardado }: { datos: RespuestaConfigStaff; onGuardado: (d: RespuestaConfigStaff) => void }) {
  const c = datos.config
  const puedeCobro = datos.puede_editar_cobro
  /** Props de los inputs de datos de cobro: de solo lectura si no es socio. */
  const cobro = (placeholder?: string, clase?: string) =>
    puedeCobro
      ? { placeholder, className: cn(INPUT, clase) }
      : { readOnly: true, placeholder: 'Sin cargar', className: cn(INPUT, clase, SOLO_LECTURA) }
  const [ventaHabilitada, setVentaHabilitada] = useState(c.venta_habilitada)
  const [mensaje, setMensaje] = useState(c.mensaje ?? '')
  const [alias, setAlias] = useState(c.pago.alias ?? '')
  const [cbu, setCbu] = useState(c.pago.cbu ?? '')
  const [titular, setTitular] = useState(c.pago.titular ?? '')
  const [banco, setBanco] = useState(c.pago.banco ?? '')
  const [cuit, setCuit] = useState(c.pago.cuit ?? '')
  const [whatsapp, setWhatsapp] = useState(c.whatsapp ?? '')
  const [direccion, setDireccion] = useState(c.retiro.direccion ?? '')
  const [horario, setHorario] = useState(c.retiro.horario ?? '')
  const [indicaciones, setIndicaciones] = useState(c.retiro.indicaciones ?? '')
  const [horas, setHoras] = useState(String(c.vencimiento_horas))
  const [envioActivo, setEnvioActivo] = useState(c.envio.habilitado)
  const [envioCosto, setEnvioCosto] = useState(c.envio.costo > 0 ? String(c.envio.costo) : '')
  const [envioZona, setEnvioZona] = useState(c.envio.zona ?? '')
  const [envioIndicaciones, setEnvioIndicaciones] = useState(c.envio.indicaciones ?? '')
  const [envioModo, setEnvioModo] = useState<'fijo' | 'distancia'>(c.envio.modo)
  const [envioCostoKm, setEnvioCostoKm] = useState(c.envio.costo_km > 0 ? String(c.envio.costo_km) : '')
  const [envioRadio, setEnvioRadio] = useState(c.envio.radio_km > 0 ? String(c.envio.radio_km) : '')
  const [franjas, setFranjas] = useState(c.retiro.franjas.join('\n'))
  const [diasFranja, setDiasFranja] = useState(String(c.retiro.dias_franja))
  const [horarioActivo, setHorarioActivo] = useState(c.horario.activo)
  const [horarioDias, setHorarioDias] = useState<number[]>(c.horario.dias)
  const [horarioDesde, setHorarioDesde] = useState(c.horario.desde)
  const [horarioHasta, setHorarioHasta] = useState(c.horario.hasta)
  const [productos, setProductos] = useState<ProductoForm[]>(() => datos.productos.map(aForm))
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function cambiarProducto(id: string, cambios: Partial<ProductoForm>) {
    setProductos((ps) => ps.map((p) => (p.id === id ? { ...p, ...cambios } : p)))
  }

  async function guardar() {
    setError(null)
    const horasNum = Number(horas)
    const productosBody: NonNullable<ConfigPatchBody['productos']> = []
    for (const p of productos) {
      const precio = parsePesos(p.precio)
      if (precio === null) {
        setError(`Revisá el precio de "${p.nombre}": solo números (por ejemplo 9500).`)
        return
      }
      productosBody.push({
        id: p.id,
        precio,
        disponible: p.disponible,
        max_por_pedido: Number(p.max),
        descripcion: p.descripcion.trim() || null,
        presentacion: p.presentacion.trim() || null,
        activo: p.activo,
      })
    }
    const costoEnvio = envioCosto.trim() === '' ? 0 : parsePesos(envioCosto)
    if (costoEnvio === null) {
      setError('Revisá el costo del envío: solo números (por ejemplo 3500).')
      return
    }
    const costoKm = envioCostoKm.trim() === '' ? 0 : parsePesos(envioCostoKm)
    if (costoKm === null) {
      setError('Revisá el costo por km: solo números (por ejemplo 600).')
      return
    }
    const radio = envioRadio.trim() === '' ? 0 : Number(envioRadio.replace(',', '.'))
    if (!Number.isFinite(radio)) {
      setError('Revisá hasta cuántos km llegan los envíos.')
      return
    }
    const body: ConfigPatchBody = {
      config: {
        venta_habilitada: ventaHabilitada,
        mensaje: mensaje.trim() || null,
        // Los datos de cobro los manda solo un socio: si no, el servidor responde 403.
        ...(puedeCobro
          ? {
              pago: {
                alias: alias.trim() || null,
                cbu: cbu.trim() || null,
                titular: titular.trim() || null,
                banco: banco.trim() || null,
                cuit: cuit.trim() || null,
              },
              whatsapp: whatsapp.trim() || null,
            }
          : {}),
        retiro: {
          direccion: direccion.trim() || null,
          horario: horario.trim() || null,
          indicaciones: indicaciones.trim() || null,
          franjas: franjas.split('\n').map((f) => f.trim()).filter(Boolean),
          dias_franja: Number(diasFranja) || 0,
        },
        horario: { activo: horarioActivo, dias: horarioDias, desde: horarioDesde, hasta: horarioHasta },
        vencimiento_horas: Number.isFinite(horasNum) ? horasNum : 0,
        envio: {
          habilitado: envioActivo,
          costo: costoEnvio,
          zona: envioZona.trim() || null,
          indicaciones: envioIndicaciones.trim() || null,
          modo: envioModo,
          costo_km: costoKm,
          radio_km: radio,
        },
      },
      productos: productosBody,
    }

    setGuardando(true)
    try {
      const res = await fetch('/api/tienda/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const mensajeError: string = json.error ?? 'No se pudieron guardar los ajustes.'
        // Ej.: activar la venta sin alias/CBU o sin WhatsApp. El encargado no los puede cargar.
        const faltaCobro =
          res.status === 400 &&
          typeof json.campo === 'string' &&
          (json.campo.startsWith('config.pago') || json.campo === 'config.whatsapp')
        setError(!puedeCobro && faltaCobro ? `${mensajeError} ${LEYENDA_SOLO_SOCIO}` : mensajeError)
        return
      }
      const nuevos = json as RespuestaConfigStaff
      onGuardado(nuevos)
      successToast(
        'Ajustes guardados',
        nuevos.config.venta_habilitada ? 'La venta web está activa.' : 'La venta web está pausada.',
      )
    } catch (err) {
      errorToast('No se pudieron guardar los ajustes', err)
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
      className="space-y-4"
    >
      {/* Estado de la conexión con la landing */}
      <div className="space-y-1.5 rounded-xl bg-[#faf8f5] px-3 py-2.5 text-[11px] text-[#7d6c64]">
        <p className="flex items-center gap-1.5">
          <KeyRound className="size-3.5 shrink-0" aria-hidden />
          {datos.secreto_configurado ? (
            <span>Conexión con la web configurada (TIENDA_API_SECRET cargado).</span>
          ) : (
            <span className="font-semibold text-[#ea504c]">
              Falta TIENDA_API_SECRET en el app.env de la VPS: la web no puede crear ventas en esta sucursal.
            </span>
          )}
        </p>
        <p className="flex items-center gap-1.5">
          <CreditCard className="size-3.5 shrink-0" aria-hidden />
          {datos.mercadopago?.configurado ? (
            <span>
              Mercado Pago conectado{datos.mercadopago.prueba ? ' en MODO PRUEBA (los pagos no son reales)' : ''}: el ticket ofrece pagar con Mercado Pago y el pago se confirma solo.
              {!datos.mercadopago.firma && ' Falta MP_WEBHOOK_SECRET (recomendado).'}
            </span>
          ) : (
            <span>Mercado Pago sin conectar: el cliente paga solo por transferencia (falta MP_ACCESS_TOKEN en el app.env de la VPS).</span>
          )}
        </p>
        <p>
          Los pedidos salen con el código <span className="font-mono font-semibold text-[#3d2c24]">{datos.prefijo}-0001</span>.
        </p>
      </div>

      <section aria-labelledby="ajustes-venta" className="rounded-2xl bg-white p-4 ring-1 ring-[#ebe6df]">
        <h3 id="ajustes-venta" className="section-label mb-2">Venta web</h3>
        <Interruptor
          activo={ventaHabilitada}
          onChange={setVentaHabilitada}
          label={ventaHabilitada ? 'Venta activa' : 'Venta pausada'}
          descripcion='Pausada, la web muestra el café sin precio y sin dejar comprar, con el aviso "La venta web está pausada en esta sucursal".'
        />
        <div className="mt-3">
          <Campo label="Aviso arriba del formulario" ayuda='Opcional. Ej.: "Esta semana solo en grano".'>
            {(id) => (
              <textarea
                id={id}
                value={mensaje}
                onChange={(e) => setMensaje(e.target.value)}
                maxLength={280}
                rows={2}
                className={cn(INPUT, 'h-auto py-2')}
              />
            )}
          </Campo>
        </div>
      </section>

      <section aria-labelledby="ajustes-productos" className="rounded-2xl bg-white p-4 ring-1 ring-[#ebe6df]">
        <h3 id="ajustes-productos" className="section-label mb-2">Productos</h3>
        {productos.length === 0 && (
          <p className="text-xs text-[#a39e97]">
            No hay productos cargados: con la venta activa, la web muestra &quot;Todavía no estamos vendiendo café en
            esta sucursal&quot;. Revisá que se haya aplicado la migración.
          </p>
        )}
        <div className="space-y-4">
          {productos.map((p) => {
            const precio = parsePesos(p.precio)
            return (
              <div key={p.id} className="space-y-2 border-t border-[#f5f0ea] pt-3 first:border-t-0 first:pt-0">
                <p className="text-sm font-semibold text-[#3d2c24]">
                  {p.nombre}
                  {!p.activo && <span className="font-normal text-[#ea504c]"> · no se muestra en la web</span>}
                </p>
                <FotoProducto producto={p} onCambio={(url) => cambiarProducto(p.id, { imagen_url: url })} />
                <div className="grid grid-cols-2 gap-2">
                  <Campo label="Presentación">
                    {(id) => (
                      <input id={id} value={p.presentacion} onChange={(e) => cambiarProducto(p.id, { presentacion: e.target.value })} maxLength={40} placeholder="250 g" className={INPUT} />
                    )}
                  </Campo>
                  <div />
                </div>
                <Campo label="Descripción" ayuda="Lo que trae o cómo es. Sale en la web debajo del nombre.">
                  {(id) => (
                    <textarea id={id} value={p.descripcion} onChange={(e) => cambiarProducto(p.id, { descripcion: e.target.value })} maxLength={300} rows={2} className={cn(INPUT, 'h-auto py-2')} />
                  )}
                </Campo>
                <div className="grid grid-cols-2 gap-2">
                  <Campo label="Precio" ayuda={precio && precio > 0 ? fmtPesos(precio) : 'Sin precio, en la web sale agotado'}>
                    {(id) => (
                      <input
                        id={id}
                        inputMode="decimal"
                        value={p.precio}
                        onChange={(e) => cambiarProducto(p.id, { precio: e.target.value })}
                        placeholder="9500"
                        className={INPUT}
                      />
                    )}
                  </Campo>
                  <Campo label="Máx. por pedido">
                    {(id) => (
                      <input
                        id={id}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={20}
                        value={p.max}
                        onChange={(e) => cambiarProducto(p.id, { max: e.target.value })}
                        className={INPUT}
                      />
                    )}
                  </Campo>
                </div>
                <Interruptor
                  activo={p.disponible}
                  onChange={(v) => cambiarProducto(p.id, { disponible: v })}
                  label={p.disponible ? 'Hay stock' : 'Sin stock'}
                  descripcion="Apagalo cuando se termine: en la web sale como agotado."
                />
                {!p.con_opciones && (
                  <Interruptor
                    activo={p.activo}
                    onChange={(v) => cambiarProducto(p.id, { activo: v })}
                    label={p.activo ? 'Se muestra en la web' : 'Oculto en la web'}
                    descripcion="Ocultalo si ya no lo vendés (las ventas viejas lo siguen mostrando)."
                  />
                )}
              </div>
            )
          })}
        </div>
        <NuevoProducto onCreado={(nuevo) => setProductos((ps) => [...ps, aForm(nuevo)])} />
      </section>

      <section aria-labelledby="ajustes-pago" className="rounded-2xl bg-white p-4 ring-1 ring-[#ebe6df]">
        <h3 id="ajustes-pago" className="section-label mb-2">Dónde transfieren</h3>
        {!puedeCobro && (
          <p className="mb-3 flex items-center gap-1.5 rounded-xl bg-[#faf8f5] px-3 py-2 text-[11px] font-semibold text-[#7d6c64]">
            <Lock className="size-3.5 shrink-0" aria-hidden />
            {LEYENDA_SOLO_SOCIO}
          </p>
        )}
        <div className="space-y-3">
          <Campo label="Alias" ayuda="Lo que el cliente copia en la app del banco.">
            {(id) => (
              <input id={id} value={alias} onChange={(e) => setAlias(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} {...cobro('la.vieja.escuela')} />
            )}
          </Campo>
          <Campo label="CBU / CVU" ayuda="22 números. Opcional si hay alias.">
            {(id) => (
              <input id={id} value={cbu} onChange={(e) => setCbu(e.target.value)} inputMode="numeric" {...cobro(undefined, 'font-mono')} />
            )}
          </Campo>
          <Campo label="Titular">
            {(id) => <input id={id} value={titular} onChange={(e) => setTitular(e.target.value)} {...cobro()} />}
          </Campo>
          <div className="grid grid-cols-2 gap-2">
            <Campo label="Banco">
              {(id) => <input id={id} value={banco} onChange={(e) => setBanco(e.target.value)} {...cobro()} />}
            </Campo>
            <Campo label="CUIT">
              {(id) => <input id={id} value={cuit} onChange={(e) => setCuit(e.target.value)} inputMode="numeric" {...cobro()} />}
            </Campo>
          </div>
        </div>
      </section>

      <section aria-labelledby="ajustes-whatsapp" className="rounded-2xl bg-white p-4 ring-1 ring-[#ebe6df]">
        <h3 id="ajustes-whatsapp" className="section-label mb-2">Comprobantes y retiro</h3>
        <div className="space-y-3">
          <Campo label="WhatsApp para comprobantes" ayuda={puedeCobro ? 'Con 549 adelante y sin el 15: 5493815551234.' : LEYENDA_SOLO_SOCIO}>
            {(id) => (
              <input id={id} value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} inputMode="numeric" {...cobro('5493815551234', 'font-mono')} />
            )}
          </Campo>
          <Campo label="Dirección de retiro">
            {(id) => <input id={id} value={direccion} onChange={(e) => setDireccion(e.target.value)} className={INPUT} />}
          </Campo>
          <Campo label="Horario de retiro" ayuda='Ej.: "Lunes a sábado de 8 a 20".'>
            {(id) => <input id={id} value={horario} onChange={(e) => setHorario(e.target.value)} className={INPUT} />}
          </Campo>
          <Campo label="Indicaciones" ayuda='Ej.: "Pedilo en la barra con tu código".'>
            {(id) => (
              <textarea id={id} value={indicaciones} onChange={(e) => setIndicaciones(e.target.value)} maxLength={300} rows={2} className={cn(INPUT, 'h-auto py-2')} />
            )}
          </Campo>
          <Campo
            label="Franjas para elegir cuándo retira"
            ayuda='Una por renglón, ej.: "Mañana (9 a 13)". Vacío = no se pregunta. Sale en la etiqueta y en el pedido.'
          >
            {(id) => (
              <textarea id={id} value={franjas} onChange={(e) => setFranjas(e.target.value)} rows={3} placeholder={'Mañana (9 a 13)\nTarde (16 a 20)'} className={cn(INPUT, 'h-auto py-2')} />
            )}
          </Campo>
          {franjas.trim() && (
            <Campo label="Días para elegir" ayuda="0 = solo hoy; 1 = hoy o mañana; hasta 7.">
              {(id) => (
                <input id={id} type="number" inputMode="numeric" min={0} max={7} value={diasFranja} onChange={(e) => setDiasFranja(e.target.value)} className={INPUT} />
              )}
            </Campo>
          )}
          <Campo label="Horas de reserva sin pagar" ayuda="Pasado ese tiempo el pedido se cancela solo.">
            {(id) => (
              <input id={id} type="number" inputMode="numeric" min={1} max={720} value={horas} onChange={(e) => setHoras(e.target.value)} className={INPUT} />
            )}
          </Campo>
        </div>
      </section>

      <section aria-labelledby="ajustes-envio" className="rounded-2xl bg-white p-4 ring-1 ring-[#ebe6df]">
        <h3 id="ajustes-envio" className="section-label mb-2">Envíos a domicilio</h3>
        <Interruptor
          activo={envioActivo}
          onChange={setEnvioActivo}
          label={envioActivo ? 'Hacemos envíos' : 'Solo retiro en el local'}
          descripcion="Activado, en la web el cliente elige retirar o que se lo manden, y deja su dirección. El envío lo piden ustedes por Uber Envíos."
        />
        <div className="mt-3 space-y-3">
          <div role="radiogroup" aria-label="Cómo se cobra el envío" className="grid grid-cols-2 gap-2">
            {(
              [
                ['fijo', 'Costo fijo', 'Lo mismo a cualquier dirección'],
                ['distancia', 'Por distancia', 'Base + $ por km desde el local'],
              ] as const
            ).map(([valor, titulo, desc]) => (
              <button
                key={valor}
                type="button"
                role="radio"
                aria-checked={envioModo === valor}
                onClick={() => setEnvioModo(valor)}
                className={cn(
                  'rounded-xl px-3 py-2 text-left ring-1 active:scale-95',
                  envioModo === valor ? 'bg-[#e8f5f1] ring-[#006d5a]' : 'bg-white ring-[#ebe6df]',
                )}
              >
                <span className="block text-xs font-semibold text-[#3d2c24]">{titulo}</span>
                <span className="block text-[11px] text-[#7d6c64]">{desc}</span>
              </button>
            ))}
          </div>
          <Campo
            label={envioModo === 'distancia' ? 'Costo base' : 'Costo del envío'}
            ayuda={
              envioModo === 'distancia'
                ? 'Lo que se cobra siempre, más el costo por km.'
                : 'Se suma al total del pedido. Poné lo que suele costar un Uber Envíos a la zona (0 = sin cargo).'
            }
          >
            {(id) => (
              <input id={id} value={envioCosto} onChange={(e) => setEnvioCosto(e.target.value)} inputMode="numeric" placeholder="3500" className={cn(INPUT, 'tabular-nums')} />
            )}
          </Campo>
          {envioModo === 'distancia' && (
            <div className="grid grid-cols-2 gap-2">
              <Campo label="$ por km" ayuda="Se redondea a $ 100.">
                {(id) => (
                  <input id={id} value={envioCostoKm} onChange={(e) => setEnvioCostoKm(e.target.value)} inputMode="numeric" placeholder="600" className={cn(INPUT, 'tabular-nums')} />
                )}
              </Campo>
              <Campo label="Hasta (km)" ayuda="Más lejos, no se acepta.">
                {(id) => (
                  <input id={id} value={envioRadio} onChange={(e) => setEnvioRadio(e.target.value)} inputMode="decimal" placeholder="8" className={cn(INPUT, 'tabular-nums')} />
                )}
              </Campo>
              <p className="col-span-2 text-[11px] text-[#7d6c64]">
                Se mide desde la dirección de retiro, con la dirección que escribe el cliente (km aproximados por calle). Si no se encuentra la dirección, la web le pide que la corrija.
              </p>
            </div>
          )}
          <Campo label="Hasta dónde llegan" ayuda='Ej.: "San Miguel de Tucumán y Yerba Buena". Obligatorio para activar los envíos.'>
            {(id) => <input id={id} value={envioZona} onChange={(e) => setEnvioZona(e.target.value)} maxLength={200} className={INPUT} />}
          </Campo>
          <Campo label="Indicaciones del envío" ayuda='Ej.: "Sale el mismo día si pagás antes de las 17".'>
            {(id) => (
              <textarea id={id} value={envioIndicaciones} onChange={(e) => setEnvioIndicaciones(e.target.value)} maxLength={300} rows={2} className={cn(INPUT, 'h-auto py-2')} />
            )}
          </Campo>
        </div>
      </section>

      <section aria-labelledby="ajustes-horario" className="rounded-2xl bg-white p-4 ring-1 ring-[#ebe6df]">
        <h3 id="ajustes-horario" className="section-label mb-2">Horario de la web</h3>
        <Interruptor
          activo={horarioActivo}
          onChange={setHorarioActivo}
          label={horarioActivo ? 'La web toma pedidos solo en este horario' : 'La web toma pedidos a toda hora'}
          descripcion="Fuera de horario la venta se pausa sola y la web dice cuándo vuelve. No hace falta apagarla a mano."
        />
        {horarioActivo && (
          <div className="mt-3 space-y-3">
            <div role="group" aria-label="Días" className="flex flex-wrap gap-1.5">
              {['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'].map((d, i) => {
                const on = horarioDias.includes(i)
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setHorarioDias((v) => (on ? v.filter((x) => x !== i) : [...v, i].sort()))}
                    className={cn(
                      'h-10 min-w-11 rounded-xl px-2 text-xs font-semibold active:scale-95',
                      on ? 'bg-[#006d5a] text-white' : 'bg-[#f3efe9] text-[#7d6c64]',
                    )}
                  >
                    {d}
                  </button>
                )
              })}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Campo label="Desde">
                {(id) => <input id={id} type="time" value={horarioDesde} onChange={(e) => setHorarioDesde(e.target.value)} className={INPUT} />}
              </Campo>
              <Campo label="Hasta">
                {(id) => <input id={id} type="time" value={horarioHasta} onChange={(e) => setHorarioHasta(e.target.value)} className={INPUT} />}
              </Campo>
            </div>
          </div>
        )}
      </section>

      <div aria-live="polite">
        {error && (
          <p className="flex items-start gap-1.5 rounded-xl bg-[#fef2f2] px-3 py-2 text-xs font-semibold text-[#ea504c]">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {error}
          </p>
        )}
      </div>

      <button
        type="submit"
        disabled={guardando}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#3d2c24] text-sm font-semibold text-white active:scale-[0.98] disabled:opacity-60"
      >
        {guardando ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
        Guardar ajustes
      </button>
    </form>
  )
}

export function AjustesTienda() {
  const { data, error, isLoading, mutate } = useSWR<RespuestaConfigStaff>('/api/tienda/config', apiFetcher, {
    revalidateOnFocus: false,
  })
  const [version, setVersion] = useState(0)

  if (isLoading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="size-5 animate-spin text-[#006d5a]" aria-label="Cargando ajustes" />
      </div>
    )
  }
  if (error || !data) {
    return (
      <p className="flex items-start gap-1.5 rounded-xl bg-[#fef2f2] px-3 py-2 text-xs font-semibold text-[#ea504c]">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {error instanceof Error ? error.message : 'No se pudieron cargar los ajustes.'}
      </p>
    )
  }

  return (
    <div>
      {data.config.venta_habilitada && (
        <p className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-[#006d5a]">
          <Check className="size-3.5" aria-hidden />
          La venta web está activa.
        </p>
      )}
      <Formulario
        key={version}
        datos={data}
        onGuardado={(nuevos) => {
          void mutate(nuevos, { revalidate: false })
          setVersion((v) => v + 1)
        }}
      />
    </div>
  )
}
