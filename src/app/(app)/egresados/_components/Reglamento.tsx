'use client'

import { useState } from 'react'
import { AlertTriangle, FileSignature } from 'lucide-react'
import { cn } from '@/lib/utils'
import { errorToast, successToast } from '@/lib/toast-helpers'
import type { PanelEgresados } from '@/lib/egresados/tipos'
import { Campo, INPUT, Seccion } from '../../tienda/_components/campos'
import { fmtFechaHora, postJson } from './util'
import { usePregunta } from './Pregunta'
import { ConexionInstagram } from './Redes'
import type { PanelRedes } from '@/lib/egresados/redes-tipos'

type Central = Extract<PanelEgresados, { modo: 'central' }>

const TITULO_BORRADOR = 'Reglamento de Abanderados de La Vieja Escuela'

const BORRADOR = `BORRADOR PARA REVISAR ANTES DE PUBLICAR

1. Organizador y objeto. El programa "Abanderados de La Vieja Escuela" (el "Programa") lo organiza [COMPLETAR: razón social y CUIT], titular de La Vieja Escuela ("LVE"), con locales en Santa Fe 746 y en 24 de Septiembre y Chacabuco, San Miguel de Tucumán. El Programa invita a personas que crean contenido en redes sociales (cada una, un "Abanderado") a recibir beneficios en los locales a cambio de publicar contenido sobre LVE. La participación es por invitación de LVE, que elige libremente a quién invita, y es voluntaria.

2. Requisitos. Para participar hay que ser mayor de 18 años, tener una cuenta de Instagram pública y profesional (Creador de contenido o Empresa), mantenerla así mientras dure el Programa, cargar sus usuarios de Instagram y, si tiene, de TikTok en la libreta y aceptar este reglamento desde la libreta digital. Los lugares son limitados según el cupo que fije LVE.

3. Naturaleza de la relación. El Programa es un acuerdo de colaboración por canje. No crea relación laboral, de dependencia, sociedad, mandato ni representación entre LVE y el Abanderado. El Abanderado no recibe sueldo ni pago en dinero, no tiene horarios y actúa por su cuenta. No puede presentarse como empleado ni como representante de LVE, ni comprometerla frente a terceros.

4. Beneficios. Mientras la libreta esté activa, el Abanderado puede consumir, solo para sí:
a) un plato a la carta por semana (la semana va de lunes a domingo y el beneficio se renueva cada lunes); y
b) el menú del día, de lunes a viernes, una vez por día.
LVE define qué platos y productos incluye cada beneficio, y puede cambiarlos. Los beneficios valen en el horario de atención y según disponibilidad; no incluyen bebidas alcohólicas salvo que LVE lo indique; no son acumulables (lo que no se usa en la semana o en el día se pierde), no se canjean por dinero ni por otros productos y no se pueden ceder. LVE puede excluir fechas especiales y cambiar o reducir los beneficios avisando por la libreta o por email. Los beneficios son una cortesía ligada al cumplimiento de este reglamento y no generan ningún derecho adquirido.

5. Libreta digital. El beneficio se usa solo mostrando el código QR de la libreta en laviejaescuelabar.com.ar/libreta. El código cambia cada 30 segundos, por lo que no sirven capturas de pantalla. El personal compara la foto de la libreta con la persona y puede pedir un documento; si no se acredita la identidad, no se entrega el beneficio. La libreta es personal e intransferible: no se presta ni se usa para otra persona. El código de ingreso que llega por email no se comparte con nadie. Si el Abanderado cree que alguien vio o usó su libreta, tiene que avisar enseguida a LVE.

6. Acompañantes. Para ir con un acompañante hace falta una autorización previa de LVE para una fecha determinada (el "Permiso del Director"), que LVE da o niega a su criterio y que aparece en la libreta. Lo que consuma el acompañante se paga, salvo que el permiso diga otra cosa.

7. Contenido obligatorio. El Abanderado se compromete a publicar en Instagram:
a) Historias: por cada beneficio usado (plato a la carta o menú del día), al menos una historia dentro de las 48 horas, donde se vea el producto o el local, con mención a @laviejaescuelatuc y la ubicación del local.
b) Publicación del mes: una publicación en el feed o un reel por mes calendario mientras la libreta esté activa, a más tardar el último día del mes, sobre su experiencia en LVE, con mención a @laviejaescuelatuc y, cuando LVE lo pida, como colaboración con la cuenta de LVE. La publicación del mes no se borra ni se archiva mientras dure el Programa y durante los 6 meses siguientes.
c) Todo el contenido se identifica como colaboración (con la herramienta de colaboración pagada de Instagram o con "#canje").
d) Las menciones en historias se registran automáticamente cuando Instagram avisa a LVE; si no se registran, el Abanderado carga el link en su libreta. También carga el link de cada publicación y, cuando LVE lo pida, manda capturas de las estadísticas (alcance, reproducciones e interacciones) dentro de los 7 días.
LVE revisa las publicaciones en forma automática y manual, puede guardar una copia de las historias que la mencionan y leer los datos públicos de los perfiles (seguidores, seguidos, publicaciones, me gusta y comentarios). LVE puede dar indicaciones sobre el producto a mostrar, las fechas, las menciones y el uso de la marca, y revisa cada publicación: la aprueba o la rechaza a su criterio, indicando qué corregir. El contenido tiene que ser verdadero, respetar a las personas y no mostrar a otros clientes ni al personal sin su permiso. No se puede incluir en el mismo contenido a otros bares, cafeterías o restaurantes, ni usar música, imágenes o marcas de terceros sin derecho a hacerlo.

8. Uso del contenido. El Abanderado conserva la autoría de su contenido y autoriza a LVE, en forma gratuita y no exclusiva, para todo el mundo, a reproducir, compartir, republicar, recortar, subtitular y adaptar (sin cambiar su sentido) el contenido que publique sobre LVE, incluidas su imagen, su voz, su nombre y su usuario, en las redes sociales, la web, los locales, el material impreso y la publicidad de LVE, incluida la publicidad paga en redes. La autorización dura mientras participe del Programa y 24 meses más; lo publicado por LVE en ese plazo puede quedar en sus redes como archivo. El Abanderado declara que el contenido es propio y se hace responsable frente a LVE por cualquier reclamo de terceros que surja de lo que publique.

9. Conducta y confidencialidad. El Abanderado se compromete a tratar con respeto al personal y a los clientes, a respetar las normas de los locales y a no difundir información interna de LVE a la que acceda por el Programa (por ejemplo, productos que todavía no se lanzaron), salvo que LVE lo autorice.

10. Control, suspensión y baja.
a) Si el Abanderado acumula 2 historias vencidas o rechazadas, la libreta se suspende automáticamente.
b) Si no sube la publicación del mes, LVE puede suspender la libreta.
c) LVE puede suspender o dar de baja la libreta en cualquier momento, con efecto inmediato, si el Abanderado incumple este reglamento; presta, falsifica o usa la libreta de forma indebida; trata mal al personal o a otros clientes; publica contenido falso u ofensivo o que afecte la imagen de LVE; o deja de cumplir los requisitos del punto 2.
d) LVE también puede dar de baja la libreta sin expresar causa, avisando por email con 7 días de anticipación.
e) Mientras la libreta esté suspendida no se pueden usar los beneficios. La reactivación queda a criterio de LVE; si reactiva la libreta, se dejan sin efecto las publicaciones adeudadas.
f) La suspensión, la baja o la terminación del Programa no generan derecho a indemnización ni compensación alguna para el Abanderado. Los beneficios ya usados no generan deuda en dinero.

11. Vigencia. La libreta vence en la fecha que figura en ella (en principio, seis meses) y LVE puede renovarla o no a su criterio. El Abanderado puede dejar el Programa cuando quiera, avisando a LVE; las obligaciones del punto 7.b sobre no borrar la publicación del mes y la autorización del punto 8 siguen vigentes por los plazos indicados. LVE puede modificar o terminar el Programa avisando por email con 7 días de anticipación.

12. Cambios al reglamento. Si este reglamento cambia, la libreta pide leer y aceptar la nueva versión antes de seguir usándola. Si el Abanderado no la acepta, no puede seguir usando los beneficios y puede dejar el Programa sin otra consecuencia.

13. Datos personales. LVE guarda el nombre, email, teléfono, usuario de Instagram, foto, el historial de consumos y de publicaciones, las estadísticas enviadas y el registro de aceptación de este reglamento, para administrar el Programa, medir sus resultados y cumplir sus obligaciones. No los vende ni los cede a terceros, salvo a los proveedores que alojan los sistemas, con las mismas reservas. LVE también guarda los datos públicos de sus perfiles en redes y copias de las historias en que menciona a LVE. El titular puede pedir acceso, corrección o supresión de sus datos escribiendo a [COMPLETAR: email de contacto] (Ley 25.326). La Agencia de Acceso a la Información Pública, órgano de control de la Ley 25.326, atiende las denuncias y reclamos por incumplimiento de las normas sobre datos personales.

14. Aceptación electrónica. Este reglamento se acepta en forma electrónica desde la libreta, marcando la casilla y escribiendo nombre y apellido. Se registran la fecha, la hora, la dirección IP, el dispositivo y una huella digital (SHA-256) del texto aceptado, y se envía una copia por email. Esta aceptación tiene el valor de una firma electrónica (Ley 25.506 y Código Civil y Comercial de la Nación).

15. Ley aplicable y jurisdicción. Este reglamento se rige por las leyes de la República Argentina. Las consultas o reclamos se hacen a [COMPLETAR: email de contacto]. Para cualquier controversia son competentes los tribunales ordinarios de San Miguel de Tucumán.`

export function Reglamento({ data, redes, esSocio, onCambio }: { data: Central; redes?: PanelRedes; esSocio: boolean; onCambio: () => void }) {
  const r = data.reglamento
  const [titulo, setTitulo] = useState(r?.titulo ?? TITULO_BORRADOR)
  const [texto, setTexto] = useState(r?.texto ?? BORRADOR)
  const [guardando, setGuardando] = useState(false)
  const { preguntar, ventana } = usePregunta()
  const [config, setConfig] = useState(data.config)
  const cambio = !r || titulo.trim() !== r.titulo || texto.trim() !== r.texto
  const aceptaron = r ? data.lista.filter((e) => e.reglamento_version === r.version).length : 0
  const activos = data.lista.filter((e) => e.estado !== 'baja').length
  const tieneBorrador = texto.includes('BORRADOR') || texto.includes('[COMPLETAR')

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
      <ConexionInstagram redes={redes} esSocio={esSocio} onCambio={onCambio} />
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
          <AlertTriangle className="size-4" aria-hidden /> Completá lo que dice [COMPLETAR…] y sacá la línea &quot;BORRADOR&quot; cuando esté revisado.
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
