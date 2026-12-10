'use client'

import { useState } from 'react'
import { AlertTriangle, FileSignature } from 'lucide-react'
import { cn } from '@/lib/utils'
import { errorToast, successToast } from '@/lib/toast-helpers'
import type { PanelEgresados } from '@/lib/egresados/tipos'
import { Campo, INPUT, Seccion } from '../../tienda/_components/campos'
import { fmtFechaHora, postJson } from './util'
import { usePregunta } from './Pregunta'

type Central = Extract<PanelEgresados, { modo: 'central' }>

const TITULO_BORRADOR = 'Reglamento de Abanderados de La Vieja Escuela'

const BORRADOR = `BORRADOR PARA REVISAR ANTES DE PUBLICAR

1. Qué es. El programa Abanderados de La Vieja Escuela (en adelante, "LVE") invita a personas que crean contenido a disfrutar de beneficios en los locales de Santa Fe 746 y de 24 de Septiembre y Chacabuco, San Miguel de Tucumán, a cambio de publicar contenido sobre su experiencia.

2. Beneficios. Mientras la libreta esté activa, el Abanderado puede consumir, para sí mismo: (a) un plato a la carta por semana, de lunes a domingo; y (b) el menú del día, de lunes a viernes, una vez por día. LVE podrá enviarle café y productos nuevos para que los pruebe. Los beneficios no son acumulables, no se canjean por dinero y no incluyen bebidas alcohólicas salvo que LVE lo indique.

3. Credencial. El beneficio se usa mostrando el código QR de la libreta digital en laviejaescuelabar.com.ar/libreta. El QR cambia cada 30 segundos y el personal compara la foto con la persona. La libreta es personal e intransferible: no se puede prestar ni usar para otra persona.

4. Acompañantes. Solo se puede ir con un acompañante con autorización previa de LVE ("Permiso del Director") para una fecha determinada. Lo que consuma el acompañante se paga, salvo que el permiso diga otra cosa.

5. Contenido. Por cada plato a la carta o menú del día, el Abanderado se compromete a publicar al menos una historia o publicación en sus redes donde se vea el producto y se mencione a @laviejaescuelatuc, dentro de las 48 horas siguientes, y a cargar el link en su libreta. LVE puede pedir que se corrija o rechazar una publicación que no cumpla.

6. Uso del contenido. El Abanderado autoriza a LVE a compartir, republicar y usar en sus redes y en su web el contenido publicado sobre LVE, mencionando su autoría, sin pago adicional y por el tiempo que dure el programa y 12 meses más.

7. Incumplimiento. Si acumula dos publicaciones vencidas o rechazadas, la libreta se suspende automáticamente. LVE puede suspender o dar de baja la libreta ante un uso indebido, un trato inadecuado al personal o cualquier conducta que afecte la imagen de LVE.

8. Vigencia. La libreta dura hasta la fecha de vencimiento que figura en ella (en principio, un semestre) y puede renovarse por decisión de LVE. El Abanderado puede darse de baja cuando quiera, avisando a LVE. LVE puede modificar o terminar el programa avisando por email; si este reglamento cambia, se pide aceptar la nueva versión para seguir usando la libreta.

9. Datos personales. LVE guarda el nombre, email, teléfono, usuario de Instagram, foto y el historial de consumos para administrar el programa. No los comparte con terceros. El titular puede pedir acceso, corrección o supresión de sus datos escribiendo a LVE (Ley 25.326).

10. Aceptación. La aceptación de este reglamento se hace en forma electrónica desde la libreta, escribiendo nombre y apellido. Se registran la fecha, la hora, la IP, el dispositivo y una huella digital (SHA-256) del texto aceptado, y se envía una copia por email.`

export function Reglamento({ data, esSocio, onCambio }: { data: Central; esSocio: boolean; onCambio: () => void }) {
  const r = data.reglamento
  const [titulo, setTitulo] = useState(r?.titulo ?? TITULO_BORRADOR)
  const [texto, setTexto] = useState(r?.texto ?? BORRADOR)
  const [guardando, setGuardando] = useState(false)
  const { preguntar, ventana } = usePregunta()
  const [config, setConfig] = useState(data.config)
  const cambio = !r || titulo.trim() !== r.titulo || texto.trim() !== r.texto
  const aceptaron = r ? data.lista.filter((e) => e.reglamento_version === r.version).length : 0
  const activos = data.lista.filter((e) => e.estado !== 'baja').length
  const tieneBorrador = texto.includes('BORRADOR')

  async function publicar() {
    const si = await preguntar({
      titulo: `¿Publicar la versión ${r ? r.version + 1 : 1}?`,
      descripcion: r
        ? 'Todos tienen que volver a aceptarla antes de usar la libreta.'
        : 'Desde ahora, quien entre a su libreta la tiene que aceptar y firmar.',
      confirmar: 'Publicar',
      variante: r ? 'aviso' : 'normal',
    })
    if (si === null) return
    setGuardando(true)
    try {
      const x = await postJson<{ version: number }>('/api/egresados', { accion: 'reglamento', titulo, texto })
      successToast(`Versión ${x.version} publicada`)
      onCambio()
    } catch (e) {
      errorToast('No se pudo publicar', e)
    } finally {
      setGuardando(false)
    }
  }

  const [guardandoConfig, setGuardandoConfig] = useState(false)
  async function guardarConfig() {
    if (guardandoConfig) return
    setGuardandoConfig(true)
    try {
      // Un campo vacío no se guarda como 0: vuelve al mínimo permitido
      await postJson('/api/egresados', {
        accion: 'config',
        cupo: Math.max(1, config.cupo || 1),
        horas_contenido: Math.max(1, config.horas_contenido || 1),
        vencidas_para_suspender: Math.max(0, config.vencidas_para_suspender || 0),
      })
      successToast('Ajustes guardados')
      onCambio()
    } catch (e) {
      errorToast('No se pudo guardar', e)
    } finally {
      setGuardandoConfig(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex gap-3 rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
        <FileSignature className="size-6 shrink-0 text-[#006d5a]" aria-hidden />
        <div className="text-xs text-[#7d6c64]">
          {r ? (
            <>
              <p className="text-sm font-bold text-[#3d2c24]">Versión {r.version} vigente</p>
              <p>
                Publicada el {fmtFechaHora(r.created_at)}
                {r.creado_por ? ` por ${r.creado_por}` : ''}. La aceptaron {aceptaron} de {activos}.
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-bold text-[#c2413d]">Todavía no hay reglamento publicado</p>
              <p>Sin reglamento nadie puede activar su libreta. Abajo hay un borrador para revisar.</p>
            </>
          )}
          <p className="mt-1">
            Así funciona el contrato: el abanderado lo lee en su libreta, escribe su nombre y apellido y lo acepta. Se guardan la fecha, la IP,
            el dispositivo y una huella del texto, y le llega una copia por mail.
          </p>
        </div>
      </div>

      <Campo label="Título">{(id) => <input id={id} value={titulo} onChange={(e) => setTitulo(e.target.value)} disabled={!esSocio} className={INPUT} />}</Campo>
      <Campo label="Texto" ayuda="Dejá una línea en blanco entre párrafos.">
        {(id) => (
          <textarea
            id={id}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            disabled={!esSocio}
            rows={18}
            className={cn(INPUT, 'h-auto py-2 font-[inherit] leading-relaxed')}
          />
        )}
      </Campo>
      {tieneBorrador && esSocio && (
        <p className="flex items-center gap-1.5 text-xs font-semibold text-[#8a5410]">
          <AlertTriangle className="size-4" aria-hidden /> Sacá la línea &quot;BORRADOR&quot; cuando esté revisado.
        </p>
      )}
      {esSocio ? (
        <button
          type="button"
          disabled={!cambio || guardando || tieneBorrador}
          onClick={() => void publicar()}
          className="h-12 w-full rounded-xl bg-[#006d5a] text-sm font-bold text-white disabled:opacity-40"
        >
          {guardando ? 'Publicando…' : r ? `Publicar versión ${r.version + 1}` : 'Publicar versión 1'}
        </button>
      ) : (
        <p className="text-xs text-[#7d6c64]">El reglamento lo publica un socio.</p>
      )}

      {esSocio && (
        <Seccion
          titulo="Ajustes del programa"
          resumen={`Cupo ${data.config.cupo} · ${data.config.horas_contenido} h para publicar · suspensión con ${data.config.vencidas_para_suspender}`}
          que="Cuántos abanderados puede haber, cuánto tiempo tienen para subir la publicación y con cuántas vencidas se suspende la libreta (0 = nunca)."
        >
          <div className="grid grid-cols-3 gap-2">
            <Campo label="Cupo">{(id) => <input id={id} type="number" min={1} value={config.cupo} onChange={(e) => setConfig({ ...config, cupo: Number(e.target.value) })} className={INPUT} />}</Campo>
            <Campo label="Horas">{(id) => <input id={id} type="number" min={1} value={config.horas_contenido} onChange={(e) => setConfig({ ...config, horas_contenido: Number(e.target.value) })} className={INPUT} />}</Campo>
            <Campo label="Suspende con">{(id) => <input id={id} type="number" min={0} value={config.vencidas_para_suspender} onChange={(e) => setConfig({ ...config, vencidas_para_suspender: Number(e.target.value) })} className={INPUT} />}</Campo>
          </div>
          <button type="button" onClick={() => void guardarConfig()} disabled={guardandoConfig} aria-busy={guardandoConfig || undefined} className="h-11 w-full rounded-xl bg-[#006d5a] text-sm font-semibold text-white disabled:opacity-60">
            {guardandoConfig ? 'Guardando…' : 'Guardar ajustes'}
          </button>
        </Seccion>
      )}
      {ventana}
    </div>
  )
}
