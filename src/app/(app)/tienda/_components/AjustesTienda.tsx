'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { AlertTriangle, Check, KeyRound, CreditCard, Loader2, Lock, Save } from 'lucide-react'
import { apiFetcher } from '@/lib/swr/fetchers'
import { errorToast, successToast } from '@/lib/toast-helpers'
import { cn } from '@/lib/utils'
import type { ConfigPatchBody, RespuestaConfigStaff } from '@/lib/tienda/tipos'
import { Campo, INPUT, Interruptor, Seccion } from './campos'
import { fmtPesos, parsePesos } from './formato'

// ---------------------------------------------------------------------------
// Ajustes de la tienda web (solo socio y encargado):
// interruptor de venta, datos de pago, WhatsApp, retiro, reserva, mensaje,
// envíos y horario. Los productos van en su propio panel (ProductosTienda).
// Los datos de cobro (alias, CBU, titular, banco, CUIT y WhatsApp) los cambia
// solo un socio: para el encargado van de solo lectura y no se mandan. El
// servidor igual lo controla (403).
// ---------------------------------------------------------------------------

const SOLO_LECTURA = 'bg-[#faf8f5] text-[#7d6c64] focus:border-[#ebe6df] focus:ring-0'

const LEYENDA_SOLO_SOCIO = 'Los datos de cobro los cambia un socio.'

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
  const [descTransf, setDescTransf] = useState(String(c.descuento_transferencia))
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
  const [guardando, setGuardando] = useState(false)
  const [inicial] = useState(() => JSON.stringify([c.venta_habilitada, c.mensaje ?? '', c.pago.alias ?? '', c.pago.cbu ?? '', c.pago.titular ?? '',
    c.pago.banco ?? '', c.pago.cuit ?? '', c.whatsapp ?? '', c.retiro.direccion ?? '', c.retiro.horario ?? '', c.retiro.indicaciones ?? '',
    String(c.vencimiento_horas), c.envio.habilitado, c.envio.costo > 0 ? String(c.envio.costo) : '', c.envio.zona ?? '',
    c.envio.indicaciones ?? '', c.envio.modo, c.envio.costo_km > 0 ? String(c.envio.costo_km) : '', c.envio.radio_km > 0 ? String(c.envio.radio_km) : '',
    c.retiro.franjas.join('\n'), String(c.retiro.dias_franja), c.horario.activo, c.horario.dias, c.horario.desde, c.horario.hasta, String(c.descuento_transferencia)]))
  const [error, setError] = useState<string | null>(null)

  async function guardar() {
    setError(null)
    const horasNum = Number(horas)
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
    const descTransfNum = descTransf.trim() === '' ? 0 : Number(descTransf)
    if (!Number.isInteger(descTransfNum) || descTransfNum < 0 || descTransfNum > 50) {
      setError('El descuento por transferencia va de 0 a 50 % (número entero).')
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
              descuento_transferencia: descTransfNum,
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

  // ---- Lo que ve el cliente (se arma con lo que está escrito, aunque no esté guardado) ----
  const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
  const listaFranjas = franjas.split('\n').map((f) => f.trim()).filter(Boolean)
  const base = parsePesos(envioCosto) ?? 0
  const porKm = parsePesos(envioCostoKm) ?? 0
  const radioNum = Number(envioRadio.replace(',', '.')) || 0
  const costoA = (km: number) => Math.ceil((base + porKm * km) / 100) * 100
  const diasTexto = horarioDias.length === 7 ? 'todos los días' : horarioDias.map((d) => DIAS[d]).join(', ') || 'ningún día'
  const cambios = JSON.stringify([ventaHabilitada, mensaje, alias, cbu, titular, banco, cuit, whatsapp, direccion, horario, indicaciones, horas,
    envioActivo, envioCosto, envioZona, envioIndicaciones, envioModo, envioCostoKm, envioRadio, franjas, diasFranja,
    horarioActivo, horarioDias, horarioDesde, horarioHasta, descTransf]) !== inicial

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void guardar()
      }}
      className="space-y-3"
    >
      <p className="px-1 text-[11px] text-[#7d6c64]">Tocá cada parte para ver qué hace, cambiarla y ver cómo lo ve el cliente. Se guarda todo junto con el botón de abajo.</p>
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

      <Seccion
        titulo="Venta web"
        resumen={ventaHabilitada ? (mensaje.trim() ? `Activa · con aviso: "${mensaje.trim()}"` : 'Activa') : 'Pausada: nadie puede comprar'}
        alerta={!ventaHabilitada}
        que="El interruptor general: abre o pausa la compra en la web. El aviso sale arriba del formulario de compra."
        vista={
          !ventaHabilitada ? (
            <p className="rounded-lg border-2 border-[#1e1a15]/30 bg-white/80 px-3 py-2 font-semibold">La venta web está pausada en esta sucursal</p>
          ) : mensaje.trim() ? (
            <p className="rounded-lg border-2 border-dashed border-[#005938]/50 bg-white/80 px-3 py-2 text-base italic">{mensaje.trim()}</p>
          ) : (
            <p className="text-[#5a5047]">Sin aviso: el formulario de compra arranca directo con los productos.</p>
          )
        }
      >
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
      </Seccion>

      <Seccion
        titulo="Dónde transfieren"
        resumen={`${alias.trim() ? `Alias ${alias.trim()}${titular.trim() ? ` · ${titular.trim()}` : ''}` : cbu.trim() ? `CBU ${cbu.trim()}` : 'Sin cargar: no se puede activar la venta'}${Number(descTransf) > 0 ? ` · ${Number(descTransf)} % off por transferencia` : ''}`}
        alerta={!alias.trim() && !cbu.trim()}
        que="La cuenta a la que el cliente transfiere. Aparece en su ticket después de hacer el pedido, para copiarla con un toque."
        vista={
          <div className="rounded-lg border-2 border-[#1e1a15]/20 bg-white/80 p-3">
            <p className="text-xs font-bold uppercase tracking-wide text-[#b23121]">Paso 1 · {alias.trim() ? 'Copiá el alias' : 'Copiá el CBU'}</p>
            <p className="mt-1 font-mono text-base font-bold">{alias.trim() || cbu.trim() || '— sin cargar —'}</p>
            {(titular.trim() || banco.trim()) && (
              <p className="text-xs text-[#5a5047]">{[titular.trim(), banco.trim()].filter(Boolean).join(' · ')}</p>
            )}
            <p className="mt-2 text-xs font-bold uppercase tracking-wide text-[#b23121]">Paso 2 · Transferí exactamente el total</p>
            {Number(descTransf) > 0 && (
              <p className="mt-1 text-xs font-semibold text-[#006d5a]">Pagando por transferencia: {Number(descTransf)} % menos en los productos.</p>
            )}
          </div>
        }
      >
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
          <Campo
            label="Descuento por transferencia (%)"
            ayuda="Se descuenta de los productos (no del envío). Con Mercado Pago se cobra el precio sin descuento. 0 = sin descuento."
          >
            {(id) => (
              <input id={id} type="number" inputMode="numeric" min={0} max={50} step={1} value={descTransf} onChange={(e) => setDescTransf(e.target.value)} {...cobro('10')} />
            )}
          </Campo>
        </div>
      </Seccion>

      <Seccion
        titulo="Comprobantes y reserva"
        resumen={`${whatsapp.trim() ? `WhatsApp ${whatsapp.trim()}` : 'Sin WhatsApp'} · se cancela sola a las ${horas || '?'} h sin pago`}
        alerta={!whatsapp.trim()}
        que="Adónde manda el cliente el comprobante de la transferencia, y cuánto tiempo se guarda el pedido sin pagar antes de cancelarse solo."
        vista={
          <div className="rounded-lg border-2 border-[#1e1a15]/20 bg-white/80 p-3">
            <p className="text-xs font-bold uppercase tracking-wide text-[#b23121]">Paso 3 · Mandanos el comprobante</p>
            {whatsapp.trim() ? (
              <p className="mt-1 inline-block rounded-full bg-[#005938] px-3 py-1 text-xs font-semibold text-white">Enviar por WhatsApp</p>
            ) : (
              <p className="mt-1 text-xs">Sin WhatsApp cargado, le pedimos que lo mande por Instagram.</p>
            )}
            <p className="mt-2 text-xs font-bold uppercase tracking-wide text-[#b23121]">Paso 4 · Esperá el sello de PAGADO</p>
            <p className="text-xs text-[#5a5047]">&quot;Te guardamos el pedido hasta el …&quot; (la hora del pedido + {horas || '?'} h).</p>
          </div>
        }
      >
          <Campo label="WhatsApp para comprobantes" ayuda={puedeCobro ? 'Con 549 adelante y sin el 15: 5493815551234.' : LEYENDA_SOLO_SOCIO}>
            {(id) => (
              <input id={id} value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} inputMode="numeric" {...cobro('5493815551234', 'font-mono')} />
            )}
          </Campo>
          <Campo label="Horas de reserva sin pagar" ayuda="Pasado ese tiempo el pedido se cancela solo.">
            {(id) => (
              <input id={id} type="number" inputMode="numeric" min={1} max={720} value={horas} onChange={(e) => setHoras(e.target.value)} className={INPUT} />
            )}
          </Campo>
      </Seccion>

      <Seccion
        titulo="Retiro en el local"
        resumen={direccion.trim() ? `${direccion.trim()}${listaFranjas.length ? ` · ${listaFranjas.length} franjas para elegir` : ''}` : 'Sin dirección cargada'}
        alerta={!direccion.trim()}
        que="Dónde y cuándo retira el cliente. Si cargás franjas, al comprar elige el día y la franja en que pasa (sale en la etiqueta y en el pedido)."
        vista={
          <>
            <div className="rounded-lg border-2 border-[#1e1a15]/20 bg-white/80 p-3">
              <p className="text-xs font-bold uppercase tracking-wide text-[#005938]">Retirás en</p>
              <p className="font-bold">{direccion.trim() || '— sin dirección —'}</p>
              {horario.trim() && <p className="text-[#5a5047]">{horario.trim()}</p>}
              {indicaciones.trim() && <p className="mt-1 text-xs text-[#5a5047]">{indicaciones.trim()}</p>}
            </div>
            {listaFranjas.length > 0 && (
              <div>
                <p className="text-xs font-bold">¿Cuándo pasás?</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {Array.from({ length: Math.min(Number(diasFranja) || 0, 7) + 1 }, (_, i) => (
                    <span key={i} className={cn('rounded-full border-2 px-2 py-0.5 text-xs font-semibold', i === 0 ? 'border-[#005938] bg-[#005938] text-white' : 'border-[#1e1a15]/30 bg-white')}>
                      {i === 0 ? 'Hoy' : i === 1 ? 'Mañana' : `En ${i} días`}
                    </span>
                  ))}
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {listaFranjas.map((f) => (
                    <span key={f} className="rounded-full border-2 border-[#1e1a15]/30 bg-white px-2 py-0.5 text-xs font-semibold">{f}</span>
                  ))}
                </div>
              </div>
            )}
          </>
        }
      >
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
      </Seccion>

      <Seccion
        titulo="Envíos a domicilio"
        resumen={
          !envioActivo
            ? 'Apagado: solo retiro en el local'
            : envioModo === 'fijo'
              ? `Costo fijo ${base > 0 ? fmtPesos(base) : 'sin cargo'}`
              : `${fmtPesos(base)} + ${fmtPesos(porKm)} por km${radioNum > 0 ? ` · hasta ${radioNum} km` : ''}`
        }
        que="Si están prendidos, el cliente elige entre retirar o que se lo manden, y paga el envío junto con el pedido. El Uber Envíos lo piden ustedes cuando está pago."
        vista={
          <>
            <div className="flex flex-wrap gap-1.5">
              <span className="rounded-full border-2 border-[#005938] bg-[#005938] px-3 py-1 text-xs font-semibold text-white">Retiro en el local</span>
              {envioActivo && (
                <span className="rounded-full border-2 border-[#1e1a15]/30 bg-white px-3 py-1 text-xs font-semibold">
                  Envío a domicilio{envioModo === 'fijo' ? ` · ${base > 0 ? fmtPesos(base) : 'gratis'}` : ''}
                </span>
              )}
            </div>
            {!envioActivo ? (
              <p className="text-[#5a5047]">Con los envíos apagados, solo aparece la opción de retirar.</p>
            ) : envioModo === 'distancia' ? (
              <p className="text-[#5a5047]">
                Al escribir la dirección le calculamos el envío. Ejemplos: a 2 km <b>{fmtPesos(costoA(2))}</b>, a 5 km <b>{fmtPesos(costoA(5))}</b>
                {radioNum > 0 ? `; más de ${radioNum} km no se acepta` : ''}.
              </p>
            ) : null}
            {envioActivo && envioZona.trim() && <p className="text-xs text-[#5a5047]">Llegamos a: {envioZona.trim()}</p>}
          </>
        }
      >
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
      </Seccion>

      <Seccion
        titulo="Horario de la web"
        resumen={horarioActivo ? `${diasTexto} de ${horarioDesde} a ${horarioHasta}` : 'Toma pedidos a toda hora'}
        que="Si lo prendés, fuera de este horario la web deja de tomar pedidos sola y avisa cuándo vuelve. No hace falta pausarla a mano."
        vista={
          horarioActivo ? (
            <p className="rounded-lg border-2 border-[#1e1a15]/30 bg-white/80 px-3 py-2">
              Fuera de horario: <span className="font-semibold">Tomamos pedidos {horarioDias.length === 7 ? 'todos los días' : horarioDias.map((d) => ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][d]).join(', ')} de {horarioDesde} a {horarioHasta}.</span>
            </p>
          ) : (
            <p className="text-[#5a5047]">Sin horario: se puede comprar a cualquier hora (el pedido lo preparan cuando abren).</p>
          )
        }
      >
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
      </Seccion>

      <div aria-live="polite">
        {error && (
          <p className="flex items-start gap-1.5 rounded-xl bg-[#fef2f2] px-3 py-2 text-xs font-semibold text-[#ea504c]">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {error}
          </p>
        )}
      </div>

      <div className="sticky bottom-[calc(8.75rem+env(safe-area-inset-bottom))] z-[51] sm:bottom-24 space-y-1 rounded-2xl bg-[#f3efe9]/95 py-1 backdrop-blur">
        {cambios && <p className="text-center text-[11px] font-semibold text-[#d4943a]">Tenés cambios sin guardar</p>}
        <button
          type="submit"
          disabled={guardando || !cambios}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#3d2c24] text-sm font-semibold text-white active:scale-[0.98] disabled:opacity-40"
        >
          {guardando ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
          {cambios ? 'Guardar ajustes' : 'Todo guardado'}
        </button>
      </div>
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
