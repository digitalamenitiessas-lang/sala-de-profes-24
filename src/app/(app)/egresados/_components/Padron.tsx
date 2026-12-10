'use client'

import { useRef, useState } from 'react'
import { ChevronDown, ImagePlus, Mail, Plus, QrCode, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { errorToast, successToast } from '@/lib/toast-helpers'
import { NOMBRE_TIPO, type EgresadoStaff, type PanelEgresados } from '@/lib/egresados/tipos'
import { Campo, INPUT } from '../../tienda/_components/campos'
import { fmtPesos } from '../../tienda/_components/formato'
import { Avatar } from './Avatar'
import { usePregunta } from './Pregunta'
import { RedesDePersona } from './Redes'
import type { PanelRedes } from '@/lib/egresados/redes-tipos'
import { ESTADO_UI, fmtFecha, fmtFechaHora, postJson } from './util'

type Central = Extract<PanelEgresados, { modo: 'central' }>

/** Fecha AAAA-MM-DD en hora argentina (toISOString da UTC: después de las 21 h sería "mañana"). */
function fechaAr(d = new Date()): string {
  return d.toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
}

function enSeisMeses(): string {
  const d = new Date()
  d.setMonth(d.getMonth() + 6)
  return fechaAr(d)
}

export function Padron({ data, redes, onCambio }: { data: Central; redes?: PanelRedes; onCambio: () => void }) {
  const [alta, setAlta] = useState(false)
  const [abierto, setAbierto] = useState<string | null>(null)
  const ocupados = data.lista.filter((e) => e.tipo === 'abanderado' && e.estado !== 'baja').length
  const costoMes = data.lista.reduce((s, e) => s + e.monto_mes, 0)
  const visibles = data.lista.filter((e) => e.estado !== 'baja')
  const deBaja = data.lista.filter((e) => e.estado === 'baja')
  const [busca, setBusca] = useState('')
  const q = busca.trim().toLowerCase().replace(/^@/, '')
  const filtrados = q
    ? visibles.filter((e) => [e.nombre, e.instagram ?? '', e.email].some((v) => v.toLowerCase().replace(/^@/, '').includes(q)))
    : visibles

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">Cupo de abanderados</p>
          <p className="text-xl font-bold text-[#3d2c24]">
            {ocupados} <span className="text-sm font-medium text-[#7d6c64]">de {data.config.cupo}</span>
          </p>
        </div>
        <div className="rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">Costo este mes</p>
          <p className="text-xl font-bold text-[#3d2c24]">{fmtPesos(costoMes)}</p>
          <p className="text-[10px] text-[#7d6c64]">a precio de lista</p>
        </div>
      </div>

      {alta ? (
        <Alta onListo={() => { setAlta(false); onCambio() }} onCancelar={() => setAlta(false)} />
      ) : (
        <button
          type="button"
          onClick={() => setAlta(true)}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#006d5a] text-sm font-bold text-white"
        >
          <Plus className="size-4" aria-hidden /> Sumar abanderado
        </button>
      )}

      {visibles.length === 0 && !alta && (
        <p className="rounded-2xl bg-white p-4 text-center text-sm text-[#7d6c64] ring-1 ring-[#ebe6df]">
          Todavía no hay nadie. Sumá al primero: le llega un mail para activar su libreta.
        </p>
      )}

      {visibles.length > 5 && (
        <input
          type="search"
          value={busca}
          onChange={(ev) => setBusca(ev.target.value)}
          placeholder="Buscar por nombre, Instagram o email"
          aria-label="Buscar abanderado"
          className={INPUT}
        />
      )}

      <ul className="space-y-2">
        {filtrados.map((e) => (
          <li key={e.id}>
            <Fila e={e} data={data} redes={redes} abierto={abierto === e.id} onToggle={() => setAbierto(abierto === e.id ? null : e.id)} onCambio={onCambio} />
          </li>
        ))}
      </ul>

      {deBaja.length > 0 && (
        <details className="rounded-2xl bg-white ring-1 ring-[#ebe6df]">
          <summary className="cursor-pointer px-4 py-3 text-xs font-semibold text-[#7d6c64]">De baja ({deBaja.length})</summary>
          <ul className="space-y-2 px-3 pb-3">
            {deBaja.map((e) => (
              <li key={e.id}>
                <Fila e={e} data={data} redes={redes} abierto={abierto === e.id} onToggle={() => setAbierto(abierto === e.id ? null : e.id)} onCambio={onCambio} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

function Alta({ onListo, onCancelar }: { onListo: () => void; onCancelar: () => void }) {
  const [f, setF] = useState({ nombre: '', email: '', instagram: '', telefono: '', tipo: 'abanderado', vence_el: enSeisMeses(), notas: '' })
  const [guardando, setGuardando] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })

  async function guardar(ev: React.FormEvent) {
    ev.preventDefault()
    setGuardando(true)
    try {
      const r = await postJson<{ invitacion: boolean }>('/api/egresados', { accion: 'alta', ...f })
      if (r.invitacion) successToast(`${f.nombre} quedó en el padrón`, 'Le mandamos el mail para activar su libreta.')
      else toast.warning(`${f.nombre} quedó en el padrón, pero no salió el mail`, { description: 'Reenviá la invitación desde su ficha.' })
      onListo()
    } catch (e) {
      errorToast('No se pudo sumar', e)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <form onSubmit={guardar} className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-[#006d5a]/40">
      <p className="text-sm font-bold text-[#3d2c24]">Sumar al padrón</p>
      <Campo label="Nombre y apellido">{(id) => <input id={id} required value={f.nombre} onChange={set('nombre')} className={INPUT} />}</Campo>
      <Campo label="Email" ayuda="Con este email entra a su libreta. Le llega la invitación ahí.">
        {(id) => <input id={id} type="email" required value={f.email} onChange={set('email')} className={INPUT} />}
      </Campo>
      <div className="grid grid-cols-2 gap-2">
        <Campo label="Instagram">{(id) => <input id={id} value={f.instagram} onChange={set('instagram')} placeholder="@usuario" className={INPUT} />}</Campo>
        <Campo label="Teléfono">{(id) => <input id={id} inputMode="tel" value={f.telefono} onChange={set('telefono')} className={INPUT} />}</Campo>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Campo label="Tipo">
          {(id) => (
            <select id={id} value={f.tipo} onChange={set('tipo')} className={INPUT}>
              <option value="abanderado">Abanderado</option>
              <option value="egresado">Egresado (suscripción)</option>
            </select>
          )}
        </Campo>
        <Campo label="Vence" ayuda="Revisión semestral.">
          {(id) => <input id={id} type="date" value={f.vence_el} onChange={set('vence_el')} className={INPUT} />}
        </Campo>
      </div>
      <Campo label="Notas internas">{(id) => <textarea id={id} rows={2} value={f.notas} onChange={set('notas')} className={cn(INPUT, 'h-auto py-2')} />}</Campo>
      <div className="flex gap-2">
        <button type="button" onClick={onCancelar} className="h-11 flex-1 rounded-xl text-sm font-semibold text-[#7d6c64] ring-1 ring-[#ebe6df]">
          Cancelar
        </button>
        <button type="submit" disabled={guardando} className="h-11 flex-[2] rounded-xl bg-[#006d5a] text-sm font-bold text-white disabled:opacity-50">
          {guardando ? 'Guardando…' : 'Sumar y mandar invitación'}
        </button>
      </div>
    </form>
  )
}

function Fila({
  e, data, redes, abierto, onToggle, onCambio,
}: { e: EgresadoStaff; data: Central; redes?: PanelRedes; abierto: boolean; onToggle: () => void; onCambio: () => void }) {
  const ig = redes?.redes[e.id]?.find((t) => t.red === 'instagram')
  const faltaMes = !!redes?.conexion.conectada && e.tipo === 'abanderado' && e.estado === 'activo' && !redes.publicacion_mes[e.id]?.hecha
  const est = e.tipo === 'egresado' && e.estado === 'invitado' ? { texto: 'Falta activar la libreta', clase: ESTADO_UI.invitado.clase } : ESTADO_UI[e.estado]
  const plan = e.tipo === 'egresado' && e.plan && e.plan !== 'gratis' && (!e.plan_hasta || e.plan_hasta >= fechaAr()) ? e.plan : null
  const vencido = !!e.vence_el && e.vence_el < fechaAr()
  return (
    <div className={cn('rounded-2xl bg-white ring-1', abierto ? 'ring-[#006d5a]/40' : 'ring-[#ebe6df]')}>
      <button type="button" onClick={onToggle} aria-expanded={abierto} className="flex w-full items-center gap-3 p-3 text-left">
        <Avatar nombre={e.nombre} url={e.foto_url} className="size-12 shrink-0 text-sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold text-[#3d2c24]">{e.nombre}</span>
          <span className="block truncate text-[11px] text-[#7d6c64]">
            {NOMBRE_TIPO[e.tipo]}
            {e.instagram ? ` · @${e.instagram}` : ''} · {e.canjes_mes} {e.canjes_mes === 1 ? 'consumo' : 'consumos'} este mes
          </span>
          <span className="mt-1 flex flex-wrap gap-1">
            <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', est.clase)}>{est.texto}</span>
            {vencido && <span className="rounded-full bg-[#fef2f2] px-2 py-0.5 text-[10px] font-semibold text-[#c2413d]">Vencida</span>}
            {plan && (
              <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', plan === 'gold' ? 'bg-[#fff4d6] text-[#8a5410]' : 'bg-[#e8f5f1] text-[#006d5a]')}>
                {plan === 'gold' ? 'Gold' : 'Premium'}
                {e.plan_hasta ? ` hasta ${e.plan_hasta.split('-').reverse().slice(0, 2).join('/')}` : ''}
              </span>
            )}
            {e.origen === 'web' && <span className="rounded-full bg-[#eef4ff] px-2 py-0.5 text-[10px] font-semibold text-[#2f4f8a]">Se sumó por la web</span>}
            {e.contenidos_pendientes > 0 && (
              <span className="rounded-full bg-[#fdf6ec] px-2 py-0.5 text-[10px] font-semibold text-[#8a5410]">
                Debe {e.contenidos_pendientes} {e.contenidos_pendientes === 1 ? 'posteo' : 'posteos'}
              </span>
            )}
            {!e.foto_url && <span className="rounded-full bg-[#f2efeb] px-2 py-0.5 text-[10px] font-semibold text-[#7d6c64]">Sin foto</span>}
            {ig?.seguidores != null && (
              <span className="rounded-full bg-[#0f1115] px-2 py-0.5 text-[10px] font-semibold text-white">
                {new Intl.NumberFormat('es-AR', { notation: 'compact', maximumFractionDigits: 1 }).format(ig.seguidores)} seguidores
              </span>
            )}
            {faltaMes && <span className="rounded-full bg-[#fdf6ec] px-2 py-0.5 text-[10px] font-semibold text-[#8a5410]">Falta la del mes</span>}
          </span>
        </span>
        <ChevronDown className={cn('size-4 shrink-0 text-[#7d6c64] transition-transform', abierto && 'rotate-180')} aria-hidden />
      </button>
      {abierto && <Detalle e={e} data={data} redes={redes} onCambio={onCambio} />}
    </div>
  )
}

function Detalle({ e, data, redes, onCambio }: { e: EgresadoStaff; data: Central; redes?: PanelRedes; onCambio: () => void }) {
  const [f, setF] = useState({
    nombre: e.nombre,
    email: e.email,
    instagram: e.instagram ?? '',
    telefono: e.telefono ?? '',
    vence_el: e.vence_el ?? '',
    notas: e.notas ?? '',
  })
  const [ocupado, setOcupado] = useState<string | null>(null)
  const { preguntar, ventana } = usePregunta()
  const [permiso, setPermiso] = useState({ fecha: fechaAr(), acompanante: '' })
  const archivo = useRef<HTMLInputElement>(null)
  const set = (k: keyof typeof f) => (ev: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: ev.target.value })
  const permisos = data.permisos.filter((p) => p.egresado_id === e.id)

  async function accion(nombre: string, body: Record<string, unknown>, ok: string) {
    setOcupado(nombre)
    try {
      await postJson('/api/egresados', body)
      successToast(ok)
      onCambio()
    } catch (err) {
      errorToast('No se pudo', err)
    } finally {
      setOcupado(null)
    }
  }

  async function subirFoto(file: File) {
    setOcupado('foto')
    try {
      const fd = new FormData()
      fd.append('foto', file)
      const res = await fetch(`/api/egresados/foto?id=${e.id}`, { method: 'POST', body: fd })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? 'Error')
      successToast('Foto actualizada')
      onCambio()
    } catch (err) {
      errorToast('No se pudo subir la foto', err)
    } finally {
      setOcupado(null)
    }
  }

  return (
    <div className="space-y-3 border-t border-[#f5f0ea] px-3 pb-3 pt-3">
      {e.motivo_estado && <p className="rounded-lg bg-[#fef2f2] px-3 py-2 text-xs text-[#c2413d]">{e.motivo_estado}</p>}
      <p className="text-[11px] text-[#7d6c64]">
        Alta: {fmtFecha(e.created_at)} · Reglamento: {e.reglamento_version ? `aceptó la versión ${e.reglamento_version}` : 'no lo aceptó todavía'}
        {data.reglamento && e.reglamento_version && e.reglamento_version < data.reglamento.version ? ' (hay una versión nueva)' : ''}
        {e.ultimo_canje ? ` · Último consumo: ${fmtFechaHora(e.ultimo_canje)}` : ''}
        {e.monto_mes > 0 ? ` · Este mes: ${fmtPesos(e.monto_mes)}` : ''}
      </p>

      <div className="flex items-center gap-3">
        <Avatar nombre={e.nombre} url={e.foto_url} className="size-20 shrink-0 text-xl" />
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => archivo.current?.click()}
            disabled={ocupado === 'foto'}
            className="flex h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-[#3d2c24] ring-1 ring-[#ebe6df]"
          >
            <ImagePlus className="size-4" aria-hidden /> {ocupado === 'foto' ? 'Subiendo…' : e.foto_url ? 'Cambiar foto' : 'Cargar foto'}
          </button>
          <p className="text-[10px] text-[#7d6c64]">La caja la usa para reconocerlo. Que se le vea bien la cara.</p>
        </div>
        <input
          ref={archivo}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(ev) => {
            const file = ev.target.files?.[0]
            if (file) void subirFoto(file)
            ev.target.value = ''
          }}
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Campo label="Nombre">{(id) => <input id={id} value={f.nombre} onChange={set('nombre')} className={INPUT} />}</Campo>
        <Campo label="Email">{(id) => <input id={id} type="email" value={f.email} onChange={set('email')} className={INPUT} />}</Campo>
        <Campo label="Instagram">{(id) => <input id={id} value={f.instagram} onChange={set('instagram')} className={INPUT} />}</Campo>
        <Campo label="Teléfono">{(id) => <input id={id} value={f.telefono} onChange={set('telefono')} className={INPUT} />}</Campo>
        <Campo label="Vence">{(id) => <input id={id} type="date" value={f.vence_el} onChange={set('vence_el')} className={INPUT} />}</Campo>
        <Campo label="Notas">{(id) => <input id={id} value={f.notas} onChange={set('notas')} className={INPUT} />}</Campo>
      </div>
      <button
        type="button"
        disabled={ocupado === 'editar'}
        onClick={() => void accion('editar', { accion: 'editar', id: e.id, ...f }, 'Datos guardados')}
        className="h-11 w-full rounded-xl bg-[#006d5a] text-sm font-semibold text-white disabled:opacity-50"
      >
        Guardar datos
      </button>

      {redes && <RedesDePersona id={e.id} instagram={e.instagram} tarjetas={redes.redes[e.id] ?? []} mes={redes.publicacion_mes[e.id]} onCambio={onCambio} />}

      <div className="rounded-xl bg-[#faf8f5] p-3">
        <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-[#3d2c24]">
          <UserPlus className="size-4" aria-hidden /> Permiso del Director
        </p>
        <p className="mb-2 text-[11px] text-[#7d6c64]">Para venir con un acompañante un día puntual. Se usa una sola vez.</p>
        {permisos.map((p) => (
          <p key={p.id} className="mb-1 flex items-center justify-between gap-2 text-xs text-[#3d2c24]">
            <span>
              {fmtFecha(p.fecha)} · {p.acompanante || 'acompañante'} {p.usado ? '(ya lo usó)' : ''}
            </span>
            {!p.usado && (
              <button type="button" onClick={() => void accion('bp', { accion: 'borrar_permiso', id: p.id }, 'Permiso borrado')} aria-label={`Quitar el permiso del ${fmtFecha(p.fecha)}`} className="min-h-10 px-2 text-xs font-semibold text-[#a12a26]">
                Quitar
              </button>
            )}
          </p>
        ))}
        <div className="grid grid-cols-[9rem_1fr_auto] gap-2">
          <input type="date" aria-label="Fecha" value={permiso.fecha} onChange={(ev) => setPermiso({ ...permiso, fecha: ev.target.value })} className={INPUT} />
          <input aria-label="Acompañante" placeholder="Nombre del acompañante" value={permiso.acompanante} onChange={(ev) => setPermiso({ ...permiso, acompanante: ev.target.value })} className={INPUT} />
          <button
            type="button"
            disabled={ocupado === 'permiso' || e.estado !== 'activo'}
            onClick={() => void accion('permiso', { accion: 'permiso', egresado_id: e.id, ...permiso }, 'Permiso dado')}
            className="h-11 rounded-xl bg-white px-3 text-xs font-semibold text-[#3d2c24] ring-1 ring-[#ebe6df] disabled:opacity-40"
          >
            Autorizar
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {e.estado !== 'baja' && (
          <button
            type="button"
            onClick={() => void accion('reinvitar', { accion: 'reinvitar', id: e.id }, 'Invitación reenviada')}
            className="flex h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-[#3d2c24] ring-1 ring-[#ebe6df]"
          >
            <Mail className="size-4" aria-hidden /> Reenviar invitación
          </button>
        )}
        {e.estado === 'activo' && (
          <button
            type="button"
            onClick={async () => {
              const motivo = await preguntar({
                titulo: `¿Suspender la libreta de ${e.nombre}?`,
                descripcion: 'No va a poder usar los beneficios hasta que la reactives.',
                confirmar: 'Suspender',
                variante: 'aviso',
                campo: { etiqueta: 'Motivo (lo ve en su libreta)', placeholder: 'Ej.: faltan dos publicaciones', minimo: 5 },
              })
              if (motivo !== null) void accion('suspender', { accion: 'estado', id: e.id, estado: 'suspendido', motivo }, 'Libreta suspendida')
            }}
            className="h-10 rounded-xl px-3 text-xs font-semibold text-[#8a5410] ring-1 ring-[#ebe6df]"
          >
            Suspender
          </button>
        )}
        {(e.estado === 'suspendido' || e.estado === 'baja') && (
          <button
            type="button"
            onClick={() => void accion('reactivar', { accion: 'estado', id: e.id, estado: 'activo' }, 'Libreta reactivada')}
            className="h-10 rounded-xl bg-[#e8f5f1] px-3 text-xs font-semibold text-[#006d5a]"
          >
            Reactivar (perdona lo adeudado)
          </button>
        )}
        <button
          type="button"
          onClick={async () => {
            const si = await preguntar({
              titulo: '¿Generar un QR nuevo?',
              descripcion: 'El anterior deja de servir y tiene que volver a entrar a su libreta. Sirve si cree que alguien vio o copió su QR.',
              confirmar: 'Generar QR nuevo',
            })
            if (si !== null) void accion('qr', { accion: 'nuevo_qr', id: e.id }, 'QR nuevo generado')
          }}
          className="flex h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-[#3d2c24] ring-1 ring-[#ebe6df]"
        >
          <QrCode className="size-4" aria-hidden /> QR nuevo
        </button>
        {e.estado !== 'baja' && (
          <button
            type="button"
            onClick={async () => {
              const motivo = await preguntar({
                titulo: `¿Dar de baja a ${e.nombre}?`,
                descripcion: 'Se cierra su sesión, libera un lugar del cupo y queda en el historial. Se puede reactivar después.',
                confirmar: 'Dar de baja',
                variante: 'peligro',
                campo: { etiqueta: 'Motivo de la baja', placeholder: 'Ej.: terminó el semestre', minimo: 5 },
              })
              if (motivo !== null) void accion('baja', { accion: 'estado', id: e.id, estado: 'baja', motivo }, 'Dado de baja')
            }}
            className="h-10 rounded-xl px-3 text-xs font-semibold text-[#c2413d] ring-1 ring-[#ebe6df]"
          >
            Dar de baja
          </button>
        )}
      </div>
      {ventana}
    </div>
  )
}
