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

1. Organizador y objeto. El programa "Abanderados de La Vieja Escuela" (el "Programa") lo organiza [COMPLETAR: razón social y CUIT], titular de La Vieja Escuela ("LVE"), con locales en Santa Fe 746 y en 24 de Septiembre y Chacabuco, San Miguel de Tucumán. El Programa invita a personas que crean contenido en redes sociales (cada una, un "Abanderado") a recibir beneficios en los locales a cambio de contar su experiencia en sus redes. La participación es por invitación de LVE, voluntaria y gratuita.

2. Requisitos. Para participar hay que ser mayor de 18 años, tener una cuenta pública de Instagram y aceptar este reglamento desde la libreta digital. Los lugares son limitados (cupo fijado por LVE) y LVE elige a quién invita.

3. Naturaleza de la relación. El Programa es un acuerdo de colaboración de canje. No crea relación laboral, de dependencia, sociedad, mandato ni representación entre LVE y el Abanderado. El Abanderado no recibe sueldo ni dinero, no tiene horarios ni exclusividad, y puede colaborar con otras marcas.

4. Beneficios. Mientras la libreta esté activa, el Abanderado puede consumir, para sí:
a) un plato a la carta por semana (la semana va de lunes a domingo y el beneficio se renueva cada lunes); y
b) el menú del día, de lunes a viernes, una vez por día.
LVE puede, además, invitarle a probar productos nuevos o enviarle café. Los beneficios valen en el horario de atención de cada local y según disponibilidad; no incluyen bebidas alcohólicas salvo que LVE lo indique; no son acumulables (lo que no se usa en la semana o en el día se pierde), no se canjean por dinero ni por otros productos y no se pueden ceder. LVE puede excluir fechas especiales avisando con anticipación por la libreta o por email. La propina es voluntaria.

5. Libreta digital. El beneficio se usa mostrando el código QR de la libreta en laviejaescuelabar.com.ar/libreta. El código cambia cada 30 segundos, por lo que no sirven capturas de pantalla. El personal compara la foto de la libreta con la persona y puede pedir un documento. La libreta es personal e intransferible: no se presta ni se usa para otra persona. El código de ingreso que llega por email no se comparte con nadie. Si el Abanderado cree que alguien usó o vio su libreta, tiene que avisar a LVE para que genere un QR nuevo.

6. Acompañantes. Para ir con un acompañante hace falta una autorización previa de LVE para una fecha determinada (el "Permiso del Director"), que se pide a LVE y aparece en la libreta. Lo que consuma el acompañante se paga, salvo que el permiso diga otra cosa.

7. Contenido a publicar. Por cada beneficio usado (plato a la carta o menú del día), el Abanderado se compromete a:
a) publicar, dentro de las 48 horas, al menos una historia, publicación o reel en Instagram donde se vea el producto o el local;
b) mencionar a @laviejaescuelatuc y, si es posible, la ubicación del local;
c) identificar la publicación como colaboración (por ejemplo, con la herramienta de colaboración pagada de Instagram o con "#canje"), para que sus seguidores sepan que hay un beneficio de por medio;
d) no borrar ni archivar publicaciones y reels antes de 30 días; y
e) cargar el link de la publicación en su libreta.
La opinión del Abanderado es libre y LVE no le pide que diga nada en particular. Sí le pide que lo publicado sea verdadero, que respete a las personas y que no muestre a otros clientes o al personal sin su permiso. LVE revisa cada publicación y puede aprobarla o pedir que se corrija, indicando el motivo en la libreta.

8. Autorización de uso de imagen y contenido. El Abanderado conserva la autoría de su contenido. Autoriza a LVE, en forma gratuita y no exclusiva, a compartir, republicar y mostrar en sus redes sociales, su web y sus locales el contenido que publique sobre LVE, incluida su imagen y su voz, siempre mencionando su autoría. La autorización dura mientras participe del Programa y 12 meses más. LVE no puede usar el contenido en publicidad paga ni modificarlo de forma que cambie su sentido sin acuerdo aparte. Lo ya publicado por LVE durante ese plazo puede quedar en sus redes como archivo.

9. Incumplimientos y suspensión.
a) Si el Abanderado acumula 2 publicaciones vencidas o rechazadas, la libreta se suspende automáticamente hasta que LVE la reactive.
b) LVE puede suspender o dar de baja la libreta, indicando el motivo, si el Abanderado presta la libreta, la usa para otra persona, la falsifica o la usa de forma indebida; trata mal al personal o a otros clientes; publica contenido falso, ofensivo o que dañe la imagen de LVE; o incumple este reglamento.
c) Mientras la libreta esté suspendida no se pueden usar los beneficios. Si LVE la reactiva, se dejan sin efecto las publicaciones adeudadas.
d) Los beneficios ya usados no generan deuda en dinero: la consecuencia del incumplimiento es la suspensión o la baja.

10. Vigencia y baja. La libreta vence en la fecha que figura en ella, que en principio es de seis meses, y LVE puede renovarla. El Abanderado puede dejar el Programa cuando quiera, avisando a LVE. LVE puede modificar o terminar el Programa avisando por email con al menos 7 días de anticipación, salvo los casos del punto 9.b, que tienen efecto inmediato.

11. Cambios al reglamento. Si este reglamento cambia, la libreta pide leer y aceptar la nueva versión antes de seguir usándola. Si el Abanderado no la acepta, puede dejar el Programa sin ninguna consecuencia.

12. Datos personales. LVE guarda el nombre, email, teléfono, usuario de Instagram, foto, el historial de consumos y de publicaciones, y el registro de aceptación de este reglamento, solo para administrar el Programa y cumplir sus obligaciones. No los vende ni los comparte con terceros, salvo con los proveedores que alojan los sistemas, con las mismas reservas. El titular puede pedir acceso, corrección o supresión de sus datos escribiendo a [COMPLETAR: email de contacto] (Ley 25.326). La Agencia de Acceso a la Información Pública, órgano de control de la Ley 25.326, atiende las denuncias y reclamos por incumplimiento de las normas sobre datos personales.

13. Aceptación electrónica. Este reglamento se acepta en forma electrónica desde la libreta, marcando la casilla y escribiendo nombre y apellido. Se registran la fecha, la hora, la dirección IP, el dispositivo y una huella digital (SHA-256) del texto aceptado, y se envía una copia por email. Esta aceptación tiene el valor de una firma electrónica (Ley 25.506 y Código Civil y Comercial de la Nación).

14. Ley aplicable y consultas. Este reglamento se rige por las leyes de la República Argentina. Ante cualquier duda o reclamo, el Abanderado puede escribir a [COMPLETAR: email de contacto] o hablar con el encargado del local; las partes intentarán resolverlo de buena fe. Si no hay acuerdo, son competentes los tribunales ordinarios de San Miguel de Tucumán.`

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
