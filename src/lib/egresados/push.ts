import { createHash } from 'node:crypto'
import webpush from 'web-push'
import { db, ErrorEgresados, hoyAr } from './nucleo'
import { SITIO_WEB } from '@/lib/tienda/web'
import type { TiendaDb } from '@/lib/tienda/db'

// ---------------------------------------------------------------------------
// Avisos push a "Mi libreta" (web app de abanderados y egresados).
// Mismas claves VAPID que la Sala de Profes. La suscripción la crea el
// navegador en la landing (service worker /sw-libreta.js) y llega acá por
// /api/egresados/publico. Todo es "mejor esfuerzo": si falla, no corta nada.
// ---------------------------------------------------------------------------

const VAPID_PUBLIC = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ''
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY ?? ''
let configurado = false

function listo(): boolean {
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return false
  if (!configurado) {
    webpush.setVapidDetails('mailto:info@laviejaescuelabar.com.ar', VAPID_PUBLIC, VAPID_PRIVATE)
    configurado = true
  }
  return true
}

export function clavePublicaPush(): string {
  return VAPID_PUBLIC
}

export type Aviso = { titulo: string; cuerpo: string; url?: string; clave?: string }

// --- Suscripciones -----------------------------------------------------------------

export async function suscribir(egresadoId: string, s: unknown, userAgent: string | null) {
  const sub = s as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null
  const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint : ''
  const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh : ''
  const auth = typeof sub?.keys?.auth === 'string' ? sub.keys.auth : ''
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || !auth) throw new ErrorEgresados('La suscripción a los avisos no es válida.')
  const { error } = await db()
    .from('egresados_push')
    .upsert({ egresado_id: egresadoId, endpoint, p256dh, auth, user_agent: userAgent?.slice(0, 300) ?? null }, { onConflict: 'endpoint' })
  if (error) throw error
}

export async function desuscribir(egresadoId: string, endpoint: unknown) {
  if (typeof endpoint !== 'string') return
  await db().from('egresados_push').delete().eq('egresado_id', egresadoId).eq('endpoint', endpoint)
}

// --- Envío ---------------------------------------------------------------------------

/**
 * Manda un aviso a todos los celulares de la persona. Con `clave`, lo manda una sola vez
 * (sirve para los recordatorios automáticos). Devuelve cuántos dispositivos lo recibieron.
 */
export async function avisar(egresadoId: string, a: Aviso, admin: TiendaDb = db()): Promise<number> {
  try {
    if (!listo()) return 0
    const { data: subs } = await admin.from('egresados_push').select('id, endpoint, p256dh, auth').eq('egresado_id', egresadoId)
    const lista = (subs ?? []) as { id: string; endpoint: string; p256dh: string; auth: string }[]
    if (!lista.length) return 0
    if (a.clave) {
      const { data: nuevo, error } = await admin
        .from('egresados_avisos')
        .upsert({ egresado_id: egresadoId, clave: a.clave.slice(0, 200) }, { onConflict: 'egresado_id,clave', ignoreDuplicates: true })
        .select('clave')
      if (error || !(nuevo ?? []).length) return 0
    }
    const mensaje = JSON.stringify({
      title: a.titulo,
      body: a.cuerpo,
      url: a.url ?? `${SITIO_WEB}/libreta`,
      tag: a.clave?.split(':')[0] ?? 'libreta',
    })
    let ok = 0
    await Promise.all(
      lista.map(async (s) => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, mensaje, { TTL: 24 * 3600 })
          ok++
          await admin.from('egresados_push').update({ ultimo_ok_at: new Date().toISOString() }).eq('id', s.id)
        } catch (err) {
          const code = (err as { statusCode?: number }).statusCode
          if (code === 404 || code === 410) await admin.from('egresados_push').delete().eq('id', s.id)
        }
      }),
    )
    return ok
  } catch (e) {
    console.error('[egresados/push]', e instanceof Error ? e.message : e)
    return 0
  }
}

/** Para todos los que no están de baja (reglamento nuevo, novedades). */
export async function avisarATodos(a: Aviso, admin: TiendaDb = db()): Promise<number> {
  const { data } = await admin.from('egresados_push').select('egresado_id, egresados!inner(estado)').neq('egresados.estado', 'baja')
  const ids = [...new Set(((data ?? []) as { egresado_id: string }[]).map((r) => r.egresado_id))]
  let n = 0
  for (const id of ids) n += await avisar(id, a, admin)
  return n
}

// --- Avisos de cada momento ------------------------------------------------------------

const NOMBRE: Record<string, string> = {
  carta: 'tu plato a la carta',
  menu: 'el menú del día',
  cafe: 'tu café del plan',
  producto: 'tu producto',
  otro: 'tu consumo',
  bienvenida: 'tu café de bienvenida',
  cuarto: 'tu 1/4 de café del mes',
  box: 'tu box dulce del mes',
}

export function avisoCanje(egresadoId: string, tipo: string, horas: number, abanderado: boolean) {
  const debe = abanderado && (tipo === 'carta' || tipo === 'menu')
  return avisar(egresadoId, {
    titulo: '¡Presente! ✓',
    cuerpo: debe
      ? `Quedó registrado ${NOMBRE[tipo] ?? 'tu consumo'}. Tenés ${horas} h para subir tu historia mencionando a @laviejaescuelatuc.`
      : `Quedó registrado ${NOMBRE[tipo] ?? 'tu consumo'}. ¡Que lo disfrutes!`,
  })
}

// --- Recordatorios automáticos (los dispara el pulso cada 10 minutos) --------------------

function horaAr(): number {
  return Number(new Date().toLocaleString('en-US', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', hourCycle: 'h23' }))
}

function diaSemanaAr(): number {
  const d = new Date(`${hoyAr()}T12:00:00Z`)
  return d.getUTCDay() // 0 domingo, 1 lunes
}

function corto(t: string): string {
  return createHash('sha256').update(t).digest('hex').slice(0, 10)
}

export async function recordatorios(): Promise<Record<string, number>> {
  const admin = db()
  if (!listo()) return { sin_vapid: 1 }
  const { count } = await admin.from('egresados_push').select('id', { count: 'exact', head: true })
  if (!count) return { sin_suscriptos: 1 }
  const out: Record<string, number> = {}
  const suma = (k: string, n: number) => (out[k] = (out[k] ?? 0) + n)
  const hoy = hoyAr()
  const hora = horaAr()
  const ahora = Date.now()

  // 1. Historias por vencer (quedan menos de 6 horas)
  const { data: porVencer } = await admin
    .from('egresados_contenidos')
    .select('id, egresado_id, vence_at')
    .eq('estado', 'pendiente')
    .gt('vence_at', new Date(ahora).toISOString())
    .lt('vence_at', new Date(ahora + 6 * 3600_000).toISOString())
  for (const c of (porVencer ?? []) as { id: string; egresado_id: string; vence_at: string }[]) {
    const h = Math.max(1, Math.round((new Date(c.vence_at).getTime() - ahora) / 3600_000))
    suma('por_vencer', await avisar(c.egresado_id, {
      titulo: 'Tu historia está por vencer ⏳',
      cuerpo: `Te quedan ${h === 1 ? '1 hora' : `${h} horas`} para subirla mencionando a @laviejaescuelatuc. Si no, cuenta como vencida.`,
      clave: `vence:${c.id}`,
    }, admin))
  }

  const { data: personas } = await admin
    .from('egresados')
    .select('id, tipo, estado, motivo_estado, vence_el, updated_at, plan, plan_hasta')
    .neq('estado', 'baja')
  const lista = (personas ?? []) as {
    id: string
    tipo: string
    estado: string
    motivo_estado: string | null
    vence_el: string | null
    updated_at: string
    plan?: string | null
    plan_hasta?: string | null
  }[]

  for (const e of lista) {
    // 2. Suspensión (manual o automática)
    if (e.estado === 'suspendido') {
      suma('suspendidas', await avisar(e.id, {
        titulo: 'Tu libreta está suspendida',
        cuerpo: e.motivo_estado || 'Escribinos para ver cómo reactivarla.',
        clave: `suspendido:${e.updated_at.slice(0, 10)}:${corto(e.motivo_estado ?? '')}`,
      }, admin))
      continue
    }
    if (e.estado !== 'activo') continue

    // 3. Lunes 10 h: se renovó el plato de la semana
    if (e.tipo === 'abanderado' && diaSemanaAr() === 1 && hora >= 10 && hora < 13) {
      suma('lunes', await avisar(e.id, {
        titulo: 'Nueva semana, nuevo plato 🍽️',
        cuerpo: 'Ya tenés disponible tu plato a la carta de esta semana. ¡Te esperamos!',
        clave: `lunes:${hoy}`,
      }, admin))
    }

    // 3b. Club: el 1° de cada mes, a las 10, se renuevan los cafés de los planes pagos
    if (e.tipo === 'egresado' && e.plan && e.plan !== 'gratis' && (!e.plan_hasta || e.plan_hasta >= hoy) && hoy.endsWith('-01') && hora >= 10) {
      suma('club_mes', await avisar(e.id, {
        titulo: 'Se renovaron tus beneficios ☕',
        cuerpo: 'Ya tenés los cafés de este mes y tu 1/4 para llevar. ¡Te esperamos!',
        clave: `club_mes:${hoy.slice(0, 7)}`,
      }, admin))
    }

    // 4. Libreta por vencer (7 días antes)
    if (e.vence_el) {
      const dias = Math.round((new Date(`${e.vence_el}T12:00:00Z`).getTime() - new Date(`${hoy}T12:00:00Z`).getTime()) / 86400_000)
      if (dias >= 0 && dias <= 7 && hora >= 11) {
        suma('libreta_vence', await avisar(e.id, {
          titulo: 'Tu libreta vence pronto',
          cuerpo: `Vence el ${e.vence_el.split('-').reverse().join('/')}. Escribinos si querés renovarla.`,
          clave: `vence_libreta:${e.vence_el}`,
        }, admin))
      }
    }
  }

  // 5. Día 25, 11 h: falta la publicación del mes (si la conexión con Instagram la puede ver)
  const dia = Number(hoy.slice(8, 10))
  if (dia >= 25 && hora >= 11) {
    const { data: con } = await admin.from('instagram_conexion').select('estado').eq('id', 1).maybeSingle()
    if ((con as { estado: string } | null)?.estado === 'vigente') {
      const { data: hechas } = await admin
        .from('instagram_menciones')
        .select('egresado_id')
        .eq('tipo', 'publicacion')
        .gte('publicado_at', `${hoy.slice(0, 8)}01T03:00:00.000Z`)
      const conPub = new Set(((hechas ?? []) as { egresado_id: string | null }[]).map((r) => r.egresado_id))
      for (const e of lista) {
        if (e.tipo !== 'abanderado' || e.estado !== 'activo' || conPub.has(e.id)) continue
        suma('mes', await avisar(e.id, {
          titulo: 'Falta tu publicación del mes 📸',
          cuerpo: 'Subí un posteo o reel a tu feed mencionando a @laviejaescuelatuc antes de fin de mes.',
          clave: `mes:${hoy.slice(0, 7)}`,
        }, admin))
      }
    }
  }
  return out
}
