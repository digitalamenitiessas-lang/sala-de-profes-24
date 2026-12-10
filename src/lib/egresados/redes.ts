import { createHash } from 'crypto'
import { db, ErrorEgresados, hoyAr } from './nucleo'
import { IgError, igGraph, leerCuenta, usernameDe } from '@/lib/instagram/meta'
import type { TiendaDb } from '@/lib/tienda/db'
import type { ExtrasLibreta, Mencion, PanelRedes, PublicacionMes, Red, TarjetaRed, Verificacion } from './redes-tipos'

export type { ExtrasLibreta, Mencion, PanelRedes, PublicacionMes, Red, TarjetaRed, Verificacion } from './redes-tipos'

// ---------------------------------------------------------------------------
// Redes de los abanderados (Instagram y TikTok) y menciones a LVE.
//
// - Tarjeta de Instagram: Business Discovery con el token de la cuenta de LVE
//   (solo cuentas profesionales: Empresa o Creador). Se refresca cada 3 horas.
// - Revisión automática de links: el post o reel tiene que ser de su cuenta y
//   mencionar a LVE; la historia, haber llegado como mención (webhook).
// - TikTok: sin API pública de perfiles; el link se revisa con el oEmbed oficial.
// Todo es tolerante: si Instagram no está conectado o falla, se marca
// "sin verificar" y el equipo lo revisa a mano como siempre.
// ---------------------------------------------------------------------------

export const CUENTA_LVE_POR_DEFECTO = 'laviejaescuelatuc'
const REFRESCO_MS = 3 * 3600 * 1000
const TIMEOUT_MS = 8000

type Conexion = { account_id: string; account_name: string | null; access_token: string; estado: string; revisado_at: string | null; expires_at: string | null; updated_at: string }

// --- Usuarios y links ---------------------------------------------------------

/** "@Juan.Perez", "instagram.com/juan.perez/" o "tiktok.com/@juan" → "juan.perez" / "juan". */
export function normalizarUsuario(v: unknown, red: Red): string | null {
  let t = String(v ?? '').trim()
  if (!t) return null
  try {
    if (/^https?:\/\//i.test(t) || /^(www\.)?(instagram|tiktok)\.com\//i.test(t)) {
      const u = new URL(/^https?:/i.test(t) ? t : `https://${t}`)
      t = u.pathname.split('/').filter(Boolean)[0] ?? ''
    }
  } catch {
    return null
  }
  t = t.replace(/^@+/, '').toLowerCase()
  const max = red === 'instagram' ? 30 : 24
  if (!/^[a-z0-9._]+$/.test(t) || t.length > max) return null
  return t
}

export function urlPerfil(red: Red, usuario: string): string {
  return red === 'instagram' ? `https://www.instagram.com/${usuario}/` : `https://www.tiktok.com/@${usuario}`
}

function codigoInstagram(url: URL): string | null {
  return url.pathname.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/)?.[1] ?? null
}

function historiaInstagram(url: URL): { usuario: string } | null {
  const m = url.pathname.match(/\/stories\/([^/]+)\/?/)
  return m ? { usuario: m[1].toLowerCase() } : null
}

function mencionaA(texto: string | null | undefined, cuenta: string): boolean {
  if (!texto) return false
  const c = cuenta.toLowerCase().replace(/[.]/g, '\\.')
  return new RegExp(`@${c}(?![a-z0-9_.])`, 'i').test(texto)
}

function ahoraIso() {
  return new Date().toISOString()
}

// --- Conexión con el Instagram de LVE ------------------------------------------

export function metaConfigurado(): boolean {
  return !!(process.env.META_APP_ID?.trim() && process.env.META_APP_SECRET?.trim() && process.env.INSTAGRAM_CONFIG_ID?.trim())
}

export async function conexionLve(admin: TiendaDb = db()): Promise<Conexion | null> {
  const { data, error } = await admin
    .from('instagram_conexion')
    .select('account_id, account_name, access_token, estado, revisado_at, expires_at, updated_at')
    .eq('id', 1)
    .maybeSingle()
  if (error) return null
  return (data as Conexion | null) ?? null
}

function cuentaDe(con: Conexion | null): string {
  return (con?.account_name || CUENTA_LVE_POR_DEFECTO).toLowerCase()
}

/** Control de la conexión: ¿el token sigue sirviendo? */
export async function controlarConexion(admin: TiendaDb = db()): Promise<{ estado: string; error?: string } | null> {
  const con = await conexionLve(admin)
  if (!con) return null
  let estado = 'vigente'
  let error: string | null = null
  try {
    await leerCuenta(con.account_id, con.access_token)
  } catch (e) {
    estado = e instanceof IgError && e.code === 190 ? 'rechazada' : 'error'
    error = e instanceof Error ? e.message.slice(0, 300) : String(e)
  }
  await admin.from('instagram_conexion').update({ estado, error, revisado_at: ahoraIso() }).eq('id', 1)
  return error ? { estado, error } : { estado }
}

// --- Business Discovery ----------------------------------------------------------

type MediaIg = {
  id: string
  caption?: string
  permalink?: string
  timestamp?: string
  media_type?: string
  media_product_type?: string
  like_count?: number
  comments_count?: number
  thumbnail_url?: string
  media_url?: string
}

type Descubierto = {
  username?: string
  name?: string
  profile_picture_url?: string
  followers_count?: number
  follows_count?: number
  media_count?: number
  media?: { data?: MediaIg[] }
}

const CAMPOS_MEDIA = 'id,caption,permalink,timestamp,media_type,media_product_type,like_count,comments_count,thumbnail_url,media_url'

async function descubrir(usuario: string, con: Conexion): Promise<Descubierto> {
  const r = await igGraph<{ business_discovery?: Descubierto }>(con.account_id, con.access_token, 'la lectura del perfil', {
    query: {
      fields: `business_discovery.username(${usuario}){username,name,profile_picture_url,followers_count,follows_count,media_count,media.limit(30){${CAMPOS_MEDIA}}}`,
    },
  })
  if (!r.business_discovery) throw new IgError('Instagram no devolvió el perfil.')
  return r.business_discovery
}

function errorPerfil(e: unknown): string {
  if (e instanceof IgError && e.code === 190) return 'La conexión con el Instagram de LVE venció. Hay que volver a conectarla.'
  const m = e instanceof Error ? e.message : String(e)
  if (/business|creator|professional|2207013|cannot be found|does not exist|Invalid user id/i.test(m)) {
    return 'No es una cuenta profesional (Creador o Empresa) o el usuario no existe.'
  }
  return m.slice(0, 200)
}

/** Lee el perfil de Instagram, guarda la tarjeta y registra las publicaciones que mencionan a LVE. */
async function refrescarInstagram(admin: TiendaDb, e: { id: string; instagram: string }, con: Conexion): Promise<MediaIg[]> {
  const usuario = normalizarUsuario(e.instagram, 'instagram')
  if (!usuario) return []
  try {
    const d = await descubrir(usuario, con)
    await admin.from('egresados_redes').upsert(
      {
        egresado_id: e.id,
        red: 'instagram',
        usuario,
        nombre: d.name ?? null,
        foto_url: d.profile_picture_url ?? null,
        seguidores: d.followers_count ?? null,
        seguidos: d.follows_count ?? null,
        publicaciones: d.media_count ?? null,
        profesional: true,
        error: null,
        actualizado_at: ahoraIso(),
      },
      { onConflict: 'egresado_id,red' },
    )
    const media = d.media?.data ?? []
    const cuenta = cuentaDe(con)
    const conMencion = media.filter((m) => mencionaA(m.caption, cuenta))
    if (conMencion.length) {
      await admin.from('instagram_menciones').upsert(
        conMencion.map((m) => ({
          id: `media:${m.id}`,
          tipo: 'publicacion',
          usuario,
          egresado_id: e.id,
          media_tipo: m.media_product_type === 'REELS' ? 'reel' : (m.media_type ?? null),
          permalink: m.permalink ?? null,
          texto: (m.caption ?? '').slice(0, 2200),
          me_gusta: m.like_count ?? null,
          comentarios: m.comments_count ?? null,
          publicado_at: m.timestamp ?? null,
        })),
        { onConflict: 'id' },
      )
    }
    return media
  } catch (err) {
    if (err instanceof IgError && err.code === 190) throw err
    await admin.from('egresados_redes').upsert(
      { egresado_id: e.id, red: 'instagram', usuario, profesional: false, error: errorPerfil(err), actualizado_at: ahoraIso() },
      { onConflict: 'egresado_id,red' },
    )
    return []
  }
}

/**
 * Refresca las tarjetas de redes (las que tienen más de 3 horas, o todas con `forzar`).
 * La llama el pulso cada 10 minutos y el botón "Actualizar" del panel.
 */
export async function refrescarRedes(opciones: { forzar?: boolean; soloId?: string } = {}): Promise<{ leidos: number; error?: string }> {
  const admin = db()
  let q = admin.from('egresados').select('id, instagram, tiktok').neq('estado', 'baja')
  if (opciones.soloId) q = q.eq('id', opciones.soloId)
  const [{ data: personas, error }, { data: redes }, con] = await Promise.all([
    q,
    admin.from('egresados_redes').select('egresado_id, red, usuario, actualizado_at'),
    conexionLve(admin),
  ])
  if (error) return { leidos: 0, error: error.message }
  const previo = new Map<string, { usuario: string; actualizado_at: string }>()
  for (const r of (redes ?? []) as { egresado_id: string; red: string; usuario: string; actualizado_at: string }[]) {
    previo.set(`${r.egresado_id}:${r.red}`, r)
  }
  let leidos = 0
  for (const p of (personas ?? []) as { id: string; instagram: string | null; tiktok: string | null }[]) {
    // TikTok: solo el usuario (TikTok no publica los números de otras cuentas sin que conecten la suya)
    const tt = normalizarUsuario(p.tiktok, 'tiktok')
    if (tt && previo.get(`${p.id}:tiktok`)?.usuario !== tt) {
      await admin.from('egresados_redes').upsert(
        { egresado_id: p.id, red: 'tiktok', usuario: tt, profesional: null, error: null, actualizado_at: ahoraIso() },
        { onConflict: 'egresado_id,red' },
      )
    }
    if (!tt) await admin.from('egresados_redes').delete().eq('egresado_id', p.id).eq('red', 'tiktok')

    const ig = normalizarUsuario(p.instagram, 'instagram')
    if (!ig) {
      await admin.from('egresados_redes').delete().eq('egresado_id', p.id).eq('red', 'instagram')
      continue
    }
    if (!con || con.estado === 'rechazada') continue
    const ant = previo.get(`${p.id}:instagram`)
    const fresco = ant && ant.usuario === ig && Date.now() - new Date(ant.actualizado_at).getTime() < REFRESCO_MS
    if (fresco && !opciones.forzar) continue
    try {
      await refrescarInstagram(admin, { id: p.id, instagram: ig }, con)
      leidos++
    } catch (e) {
      await admin.from('instagram_conexion').update({ estado: 'rechazada', error: errorPerfil(e), revisado_at: ahoraIso() }).eq('id', 1)
      return { leidos, error: errorPerfil(e) }
    }
  }
  return { leidos }
}

// --- Revisión automática de un link --------------------------------------------

async function conTimeout(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
}

async function verificarTikTok(url: URL, usuario: string | null): Promise<Verificacion> {
  const base = { red: 'tiktok' as const, tipo: 'video' as const, revisado_at: ahoraIso() }
  let final = url.toString()
  if (/^(vm|vt)\.tiktok\.com$/i.test(url.hostname)) {
    try {
      final = (await conTimeout(final, { redirect: 'follow' })).url || final
    } catch {
      /* se prueba con el corto */
    }
  }
  let o: { title?: string; author_url?: string; thumbnail_url?: string }
  try {
    const res = await conTimeout(`https://www.tiktok.com/oembed?url=${encodeURIComponent(final)}`)
    if (!res.ok) return { ...base, estado: 'revisar', motivo: 'TikTok no encontró ese video (¿es privado o se borró?).' }
    o = (await res.json()) as typeof o
  } catch {
    return { ...base, estado: 'sin_verificar', motivo: 'TikTok no respondió. Revisalo a mano.' }
  }
  const autor = o.author_url?.match(/@([^/?#]+)/)?.[1]?.toLowerCase() ?? null
  if (usuario && autor && autor !== usuario) {
    return { ...base, estado: 'revisar', motivo: `El video es de @${autor}, no de @${usuario}.`, miniatura: o.thumbnail_url ?? null }
  }
  if (!/laviejaescuela/i.test(o.title ?? '')) {
    return { ...base, estado: 'revisar', motivo: 'El texto del video no menciona a La Vieja Escuela.', miniatura: o.thumbnail_url ?? null }
  }
  return { ...base, estado: 'ok', motivo: usuario ? 'Es de su cuenta y menciona a LVE.' : 'Menciona a LVE (cargá su TikTok para comprobar que es suyo).', miniatura: o.thumbnail_url ?? null }
}

async function verificarInstagram(admin: TiendaDb, url: URL, e: { id: string; instagram: string | null }): Promise<Verificacion> {
  const revisado_at = ahoraIso()
  const usuario = normalizarUsuario(e.instagram, 'instagram')
  const con = await conexionLve(admin)
  const cuenta = cuentaDe(con)

  const historia = historiaInstagram(url)
  if (historia) {
    const base = { red: 'instagram' as const, tipo: 'historia' as const, revisado_at }
    if (usuario && historia.usuario !== usuario) {
      return { ...base, estado: 'revisar', motivo: `La historia es de @${historia.usuario}, no de @${usuario}.` }
    }
    const desde = new Date(Date.now() - 72 * 3600 * 1000).toISOString()
    const { data } = await admin
      .from('instagram_menciones')
      .select('id')
      .eq('tipo', 'historia')
      .eq('usuario', historia.usuario)
      .gte('recibido_at', desde)
      .limit(1)
    if ((data ?? []).length) return { ...base, estado: 'ok', motivo: `Instagram nos avisó que @${historia.usuario} mencionó a @${cuenta} en una historia.` }
    return { ...base, estado: 'revisar', motivo: `No nos llegó la mención a @${cuenta} en historias. Mirala antes de que pasen 24 horas.` }
  }

  const codigo = codigoInstagram(url)
  if (!codigo) return { estado: 'sin_verificar', motivo: 'No parece un link de una publicación, reel o historia.', red: 'instagram', revisado_at }
  if (!usuario) return { estado: 'sin_verificar', motivo: 'Falta su usuario de Instagram en el padrón.', red: 'instagram', revisado_at }
  if (!con || con.estado === 'rechazada') {
    return { estado: 'sin_verificar', motivo: 'El Instagram de LVE no está conectado: revisalo a mano.', red: 'instagram', revisado_at }
  }
  let media: MediaIg[]
  try {
    media = await refrescarInstagram(admin, { id: e.id, instagram: usuario }, con)
  } catch (err) {
    return { estado: 'sin_verificar', motivo: errorPerfil(err), red: 'instagram', revisado_at }
  }
  if (!media.length) {
    const { data } = await admin.from('egresados_redes').select('error').eq('egresado_id', e.id).eq('red', 'instagram').maybeSingle()
    const err = (data as { error: string | null } | null)?.error
    return { estado: 'sin_verificar', motivo: err ?? 'No pudimos leer sus publicaciones.', red: 'instagram', revisado_at }
  }
  const m = media.find((x) => x.permalink && x.permalink.includes(`/${codigo}`))
  if (!m) {
    return { estado: 'revisar', motivo: `Ese link no está entre las últimas 30 publicaciones de @${usuario}.`, red: 'instagram', revisado_at }
  }
  const tipo = m.media_product_type === 'REELS' ? ('reel' as const) : ('publicacion' as const)
  const datos = {
    red: 'instagram' as const,
    tipo,
    me_gusta: m.like_count ?? null,
    comentarios: m.comments_count ?? null,
    publicado_at: m.timestamp ?? null,
    miniatura: m.thumbnail_url ?? (m.media_type === 'IMAGE' ? (m.media_url ?? null) : null),
    revisado_at,
  }
  if (!mencionaA(m.caption, cuenta)) return { ...datos, estado: 'revisar', motivo: `Es de su cuenta, pero el texto no menciona a @${cuenta}.` }
  return { ...datos, estado: 'ok', motivo: `Es de su cuenta y menciona a @${cuenta}.` }
}

export async function verificarLink(e: { id: string; instagram: string | null; tiktok?: string | null }, link: string, admin: TiendaDb = db()): Promise<Verificacion> {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return { estado: 'sin_verificar', motivo: 'El link no es válido.', red: 'otra', revisado_at: ahoraIso() }
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  try {
    if (host === 'instagram.com' || host.endsWith('.instagram.com')) return await verificarInstagram(admin, url, e)
    if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) return await verificarTikTok(url, normalizarUsuario(e.tiktok, 'tiktok'))
  } catch (err) {
    return { estado: 'sin_verificar', motivo: `No se pudo revisar: ${(err instanceof Error ? err.message : String(err)).slice(0, 150)}`, red: 'otra', revisado_at: ahoraIso() }
  }
  return { estado: 'sin_verificar', motivo: 'Es de otra red: revisalo a mano.', red: 'otra', revisado_at: ahoraIso() }
}

/** Revisa el link de una tarea y guarda el resultado. Nunca tira error: la carga del link ya quedó hecha. */
export async function verificarContenido(contenidoId: string): Promise<Verificacion | null> {
  const admin = db()
  try {
    const { data } = await admin
      .from('egresados_contenidos')
      .select('id, link, egresados(id, instagram, tiktok)')
      .eq('id', contenidoId)
      .maybeSingle()
    const c = data as { id: string; link: string | null; egresados: { id: string; instagram: string | null; tiktok: string | null } | null } | null
    if (!c?.link || !c.egresados) return null
    const v = await verificarLink(c.egresados, c.link, admin)
    await admin.from('egresados_contenidos').update({ verificacion: v }).eq('id', c.id)
    return v
  } catch (e) {
    console.error('[egresados/redes] verificar:', e instanceof Error ? e.message : e)
    return null
  }
}

// --- Webhook: menciones en historias y publicaciones ------------------------------

type EventoWebhook = {
  object?: string
  entry?: {
    id?: string
    messaging?: {
      sender?: { id?: string }
      message?: { mid?: string; is_echo?: boolean; attachments?: { type?: string; payload?: { url?: string } }[] }
      timestamp?: number
    }[]
    changes?: { field?: string; value?: { media_id?: string; comment_id?: string } }[]
  }[]
}

async function egresadoPorUsuario(admin: TiendaDb, usuario: string | null): Promise<string | null> {
  if (!usuario) return null
  const { data } = await admin.from('egresados').select('id, instagram').not('instagram', 'is', null).neq('estado', 'baja')
  const e = ((data ?? []) as { id: string; instagram: string }[]).find((x) => normalizarUsuario(x.instagram, 'instagram') === usuario)
  return e?.id ?? null
}

async function guardarCopia(admin: TiendaDb, url: string, id: string): Promise<{ path: string; tipo: string } | null> {
  try {
    const res = await conTimeout(url)
    if (!res.ok) return null
    const tipo = res.headers.get('content-type') ?? 'application/octet-stream'
    const ext = tipo.includes('video') ? 'mp4' : tipo.includes('png') ? 'png' : 'jpg'
    const path = `menciones/${createHash('sha256').update(id).digest('hex').slice(0, 32)}.${ext}`
    const buf = Buffer.from(await res.arrayBuffer())
    const { error } = await admin.storage.from('egresados').upload(path, buf, { contentType: tipo, upsert: true })
    if (error) return null
    return { path, tipo: tipo.includes('video') ? 'video' : 'imagen' }
  } catch {
    return null
  }
}

/** La mención en historia de un abanderado cierra sola su tarea pendiente más vieja (queda para aprobar). */
async function asignarHistoria(admin: TiendaDb, mencionId: string, egresadoId: string, usuario: string, cuenta: string) {
  const v: Verificacion = {
    estado: 'ok',
    motivo: `Instagram nos avisó que mencionó a @${cuenta} en una historia (se guardó una copia).`,
    red: 'instagram',
    tipo: 'historia',
    publicado_at: ahoraIso(),
    revisado_at: ahoraIso(),
  }
  const { data } = await admin
    .from('egresados_contenidos')
    .select('id, estado, link, verificacion')
    .eq('egresado_id', egresadoId)
    .in('estado', ['pendiente', 'rechazado', 'enviado'])
    .is('mencion_id', null)
    .order('vence_at', { ascending: true })
    .limit(10)
  const tareas = (data ?? []) as { id: string; estado: string; link: string | null; verificacion: Verificacion | null }[]
  // Primero una que ya mandó con link de historia y no se pudo comprobar; si no, la pendiente más vieja.
  const t =
    tareas.find((x) => x.estado === 'enviado' && x.link?.includes('/stories/') && x.verificacion?.estado !== 'ok') ??
    tareas.find((x) => x.estado === 'pendiente' || x.estado === 'rechazado')
  if (!t) return
  const cambios: Record<string, unknown> = { verificacion: v, mencion_id: mencionId }
  if (t.estado !== 'enviado') {
    Object.assign(cambios, { estado: 'enviado', link: `https://www.instagram.com/stories/${usuario}/`, enviado_at: ahoraIso(), nota: null })
  }
  await admin.from('egresados_contenidos').update(cambios).eq('id', t.id)
  await admin.from('instagram_menciones').update({ contenido_id: t.id }).eq('id', mencionId)
  void import('./push')
    .then((m) => m.avisar(egresadoId, { titulo: 'Registramos tu historia ✓', cuerpo: `Vimos tu mención a @${cuenta}. ¡Gracias! Queda para que el equipo la apruebe.` }, admin))
    .catch(() => {})
}

export async function procesarWebhook(evento: EventoWebhook): Promise<number> {
  if (evento.object !== 'instagram') return 0
  const admin = db()
  const con = await conexionLve(admin)
  if (!con) return 0
  const cuenta = cuentaDe(con)
  let n = 0
  for (const entry of evento.entry ?? []) {
    if (entry.id && entry.id !== con.account_id) continue

    for (const ev of entry.messaging ?? []) {
      const msg = ev.message
      if (!msg?.mid || msg.is_echo || ev.sender?.id === con.account_id) continue
      const adjunto = (msg.attachments ?? []).find((a) => a.type === 'story_mention')
      if (!adjunto) continue
      const id = `historia:${msg.mid}`
      const { data: ya } = await admin.from('instagram_menciones').select('id').eq('id', id).maybeSingle()
      if (ya) continue
      const usuario = ev.sender?.id ? ((await usernameDe(ev.sender.id, con.access_token))?.toLowerCase() ?? null) : null
      const copia = adjunto.payload?.url ? await guardarCopia(admin, adjunto.payload.url, id) : null
      const egresadoId = await egresadoPorUsuario(admin, usuario)
      const { error } = await admin.from('instagram_menciones').insert({
        id,
        tipo: 'historia',
        usuario,
        igsid: ev.sender?.id ?? null,
        egresado_id: egresadoId,
        media_path: copia?.path ?? null,
        media_tipo: copia?.tipo ?? null,
        publicado_at: ev.timestamp ? new Date(ev.timestamp).toISOString() : ahoraIso(),
      })
      if (error) continue
      n++
      if (egresadoId && usuario) await asignarHistoria(admin, id, egresadoId, usuario, cuenta)
    }

    for (const ch of entry.changes ?? []) {
      if (ch.field !== 'mentions' || !ch.value?.media_id || ch.value.comment_id) continue
      try {
        const r = await igGraph<{ mentioned_media?: MediaIg & { username?: string } }>(con.account_id, con.access_token, 'la mención', {
          query: { fields: `mentioned_media.media_id(${ch.value.media_id}){${CAMPOS_MEDIA},username}` },
        })
        const m = r.mentioned_media
        if (!m?.id) continue
        const usuario = m.username?.toLowerCase() ?? null
        const egresadoId = await egresadoPorUsuario(admin, usuario)
        await admin.from('instagram_menciones').upsert(
          {
            id: `media:${m.id}`,
            tipo: 'publicacion',
            usuario,
            egresado_id: egresadoId,
            media_tipo: m.media_product_type === 'REELS' ? 'reel' : (m.media_type ?? null),
            permalink: m.permalink ?? null,
            texto: (m.caption ?? '').slice(0, 2200),
            me_gusta: m.like_count ?? null,
            comentarios: m.comments_count ?? null,
            publicado_at: m.timestamp ?? null,
          },
          { onConflict: 'id' },
        )
        n++
      } catch (e) {
        console.error('[instagram/webhook] mención:', e instanceof Error ? e.message : e)
      }
    }
  }
  return n
}

// --- Lo que ven el panel y la libreta ----------------------------------------------

function inicioMesAr(): string {
  return `${hoyAr().slice(0, 8)}01T03:00:00.000Z`
}

function aTarjeta(r: Record<string, unknown>): TarjetaRed {
  const red = r.red as Red
  const usuario = r.usuario as string
  return {
    red,
    usuario,
    url: urlPerfil(red, usuario),
    nombre: (r.nombre as string | null) ?? null,
    foto_url: (r.foto_url as string | null) ?? null,
    seguidores: (r.seguidores as number | null) ?? null,
    seguidos: (r.seguidos as number | null) ?? null,
    publicaciones: (r.publicaciones as number | null) ?? null,
    profesional: (r.profesional as boolean | null) ?? null,
    error: (r.error as string | null) ?? null,
    actualizado_at: (r.actualizado_at as string | null) ?? null,
  }
}

async function firmar(admin: TiendaDb, path: string | null): Promise<string | null> {
  if (!path) return null
  const { data } = await admin.storage.from('egresados').createSignedUrl(path, 3600)
  return data?.signedUrl ?? null
}

function publicacionesDelMes(filas: { egresado_id: string | null; publicado_at: string | null; permalink: string | null }[]) {
  const desde = inicioMesAr()
  const mapa = new Map<string, PublicacionMes>()
  for (const f of filas) {
    if (!f.egresado_id || !f.publicado_at || f.publicado_at < desde) continue
    const ant = mapa.get(f.egresado_id)
    if (!ant || (ant.fecha ?? '') < f.publicado_at) mapa.set(f.egresado_id, { hecha: true, fecha: f.publicado_at, permalink: f.permalink })
  }
  return mapa
}

export async function panelRedes(): Promise<PanelRedes> {
  const admin = db()
  const desdeMenciones = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString()
  const [conRow, redes, menciones, conts] = await Promise.all([
    admin.from('instagram_conexion').select('account_name, estado, revisado_at, error').eq('id', 1).maybeSingle(),
    admin.from('egresados_redes').select('*'),
    admin.from('instagram_menciones').select('*').gte('recibido_at', desdeMenciones).order('recibido_at', { ascending: false }).limit(60),
    admin
      .from('egresados_contenidos')
      .select('id, verificacion, mencion_id')
      .in('estado', ['pendiente', 'enviado', 'vencido', 'rechazado'])
      .not('verificacion', 'is', null),
  ])
  if (redes.error) throw redes.error
  const c = conRow.data as { account_name: string | null; estado: string; revisado_at: string | null; error: string | null } | null

  const porPersona: Record<string, TarjetaRed[]> = {}
  for (const r of (redes.data ?? []) as Record<string, unknown>[]) {
    const id = r.egresado_id as string
    ;(porPersona[id] ??= []).push(aTarjeta(r))
  }
  const filasMenciones = (menciones.data ?? []) as Record<string, unknown>[]
  const mediaPorMencion = new Map<string, string | null>()
  const lista: Mencion[] = await Promise.all(
    filasMenciones.map(async (m) => {
      const url = await firmar(admin, (m.media_path as string | null) ?? null)
      mediaPorMencion.set(m.id as string, url)
      return {
        id: m.id as string,
        tipo: m.tipo as Mencion['tipo'],
        usuario: (m.usuario as string | null) ?? null,
        egresado_id: (m.egresado_id as string | null) ?? null,
        media_url: url,
        media_tipo: (m.media_tipo as string | null) ?? null,
        permalink: (m.permalink as string | null) ?? null,
        texto: (m.texto as string | null) ?? null,
        me_gusta: (m.me_gusta as number | null) ?? null,
        comentarios: (m.comentarios as number | null) ?? null,
        fecha: ((m.publicado_at as string | null) ?? (m.recibido_at as string)) as string,
      }
    }),
  )
  const { data: mes } = await admin
    .from('instagram_menciones')
    .select('egresado_id, publicado_at, permalink')
    .eq('tipo', 'publicacion')
    .gte('publicado_at', inicioMesAr())
  const verificaciones: PanelRedes['verificaciones'] = {}
  for (const r of (conts.data ?? []) as { id: string; verificacion: Verificacion; mencion_id: string | null }[]) {
    verificaciones[r.id] = { ...r.verificacion, media_url: r.mencion_id ? (mediaPorMencion.get(r.mencion_id) ?? null) : null }
  }
  return {
    conexion: {
      configurado: metaConfigurado(),
      conectada: !!c,
      cuenta: (c?.account_name || CUENTA_LVE_POR_DEFECTO).toLowerCase(),
      estado: c?.estado ?? null,
      revisado_at: c?.revisado_at ?? null,
      error: c?.error ?? null,
    },
    redes: porPersona,
    publicacion_mes: Object.fromEntries(publicacionesDelMes((mes ?? []) as { egresado_id: string; publicado_at: string; permalink: string | null }[])),
    verificaciones,
    menciones: lista,
  }
}

/** Lo que suma la libreta del abanderado. Si falta la migración, devuelve null y la libreta sigue igual. */
export async function extrasLibreta(egresadoId: string): Promise<ExtrasLibreta | null> {
  const admin = db()
  try {
    const [p, redes, conts, mes] = await Promise.all([
      admin.from('egresados').select('tiktok').eq('id', egresadoId).maybeSingle(),
      admin.from('egresados_redes').select('*').eq('egresado_id', egresadoId),
      admin.from('egresados_contenidos').select('id, verificacion').eq('egresado_id', egresadoId).not('verificacion', 'is', null).limit(30),
      admin
        .from('instagram_menciones')
        .select('egresado_id, publicado_at, permalink')
        .eq('egresado_id', egresadoId)
        .eq('tipo', 'publicacion')
        .gte('publicado_at', inicioMesAr()),
    ])
    if (p.error || redes.error) return null
    const verificaciones: ExtrasLibreta['verificaciones'] = {}
    for (const r of (conts.data ?? []) as { id: string; verificacion: Verificacion }[]) {
      verificaciones[r.id] = { estado: r.verificacion.estado, motivo: r.verificacion.motivo }
    }
    return {
      redes: ((redes.data ?? []) as Record<string, unknown>[]).map(aTarjeta),
      tiktok: (p.data as { tiktok: string | null } | null)?.tiktok ?? null,
      verificaciones,
      publicacion_mes: publicacionesDelMes((mes.data ?? []) as { egresado_id: string; publicado_at: string; permalink: string | null }[]).get(egresadoId) ?? {
        hecha: false,
        fecha: null,
        permalink: null,
      },
    }
  } catch {
    return null
  }
}

/** El abanderado carga o corrige sus redes desde la libreta. */
export async function guardarRedes(egresadoId: string, datos: { instagram?: unknown; tiktok?: unknown }) {
  const admin = db()
  const cambios: Record<string, string | null> = {}
  for (const red of ['instagram', 'tiktok'] as const) {
    if (!(red in datos)) continue
    const crudo = String(datos[red] ?? '').trim()
    const u = crudo ? normalizarUsuario(crudo, red) : null
    if (crudo && !u) throw new ErrorEgresados(red === 'instagram' ? 'Ese usuario de Instagram no es válido.' : 'Ese usuario de TikTok no es válido.')
    cambios[red] = u
  }
  if (!Object.keys(cambios).length) return
  const { error } = await admin.from('egresados').update({ ...cambios, updated_at: ahoraIso() }).eq('id', egresadoId)
  if (error) throw error
  await refrescarRedes({ forzar: true, soloId: egresadoId })
}
