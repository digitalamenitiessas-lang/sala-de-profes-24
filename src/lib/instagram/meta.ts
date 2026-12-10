// Copiada de la skill conexion-meta-instagram (plantilla probada, Graph API v27.0).
// Plantilla: Instagram API con inicio de sesión unificado (Unified Login, Facebook Login for Business).
// Probada en producción (MR-Abogado, 30/11/2026, Graph API v27.0). Sin APIs de Deno: solo fetch y WebCrypto,
// así que sirve en Supabase Edge Functions, Cloudflare Workers, Node 18+ y se testea con vitest.
//
// Qué trae: enlace de login (config_id), canje del code, cuentas compartidas, suscripción al webhook, control de
// la clave de la app, publicación (imagen, reel, historia, carrusel) con espera de videos, caption validado,
// firma del webhook, state firmado del OAuth, mensajes y respuestas a comentarios.
// Adaptar: TZ_AR y HORA_POR_DEFECTO (programación), textos de error, campos que se suscriben al webhook.
//
// Docs: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started

/** Comparación de secretos en tiempo constante. */
export function secretoIgual(recibido: string | null | undefined, esperado: string): boolean {
  if (!recibido || !esperado) return false
  const a = new TextEncoder().encode(recibido)
  const b = new TextEncoder().encode(esperado)
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

export const ERROR_SIN_MEDIA = 'Instagram necesita una imagen o un video.'

/** Única versión de la Graph API que usa la integración. */
export const IG_GRAPH_VERSION = 'v27.0'
/** Con Unified Login todo va a graph.facebook.com, con el id de la cuenta de Instagram en la ruta. */
export const IG_GRAPH = `https://graph.facebook.com/${IG_GRAPH_VERSION}`

/** Diálogo de Facebook Login for Business: deja entrar con Instagram o con Facebook. */
export const IG_AUTHORIZE_URL = 'https://www.facebook.com/dialog/oauth'
export const IG_CODE_URL = `${IG_GRAPH}/oauth/access_token`

/**
 * Permisos de la configuración de Unified Login. Los pide la configuración (config_id), no el enlace: acá
 * quedan para registrar la conexión. Meta agrega ads_management y ads_read por defecto; no se usan.
 */
export const IG_SCOPES = [
  'instagram_basic',
  'instagram_manage_comments',
  'instagram_manage_messages',
]
/**
 * Campos del webhook: 'messages' trae las menciones en historias (adjunto story_mention) y 'mentions' las
 * menciones con @ en publicaciones de otras cuentas.
 */
export const IG_WEBHOOK_FIELDS = ['messages', 'mentions']

export const CAPTION_MAX_CARACTERES = 2200
export const CAPTION_MAX_HASHTAGS = 30
export const CAPTION_MAX_MENCIONES = 20
/** Hora de Argentina en que se publica un contenido programado sin hora. */
export const HORA_POR_DEFECTO = '10:00'
export const TZ_AR = 'America/Argentina/Buenos_Aires'
/** Un video que sigue en proceso más de esto se da por fallido. */
export const CONTENEDOR_MAX_MIN = 60

// ── Errores ─────────────────────────────────────────────────────────────────

/** Error con mensaje en castellano para mostrar al equipo. */
export class IgError extends Error {
  code?: number
  subcode?: number
  constructor(message: string, code?: number, subcode?: number) {
    super(message)
    this.name = 'IgError'
    this.code = code
    this.subcode = subcode
  }
}

interface GraphError {
  message?: string
  code?: number
  error_subcode?: number
  error_user_msg?: string
  error_message?: string
}

export function mensajeGraph(status: number, body: unknown, accion: string): IgError {
  const raw = (body ?? {}) as { error?: GraphError | string; error_message?: string }
  const e: GraphError = typeof raw.error === 'object' && raw.error
    ? raw.error
    : { message: raw.error_message ?? (typeof raw.error === 'string' ? raw.error : undefined) }
  if (e.code === 190) {
    return new IgError('La conexión con Instagram venció o se revocó. Hay que volver a conectar Instagram.', 190, e.error_subcode)
  }
  if (e.error_subcode === 2207042) {
    return new IgError('Instagram no deja publicar más por hoy: se llegó al límite de publicaciones de las últimas 24 horas.', e.code, e.error_subcode)
  }
  const detalle = (e.error_user_msg || e.message || e.error_message || `HTTP ${status}`).slice(0, 300)
  return new IgError(`Instagram rechazó ${accion}: ${detalle}`, e.code, e.error_subcode)
}

// ── Caption ─────────────────────────────────────────────────────────────────

const RE_HASHTAG = /(?<![\p{L}\p{N}_])#[\p{L}\p{N}_]+/gu
// Sin letra antes de la @, para no contar mails (juan@mail.com) como menciones.
const RE_MENCION = /(?<![\p{L}\p{N}_.])@[\p{L}\p{N}_.]+/gu

/** Normaliza el campo hashtags: "derecho, #laboral tucuman" → "#derecho #laboral #tucuman". */
export function normalizarHashtags(hashtags: string | null | undefined): string {
  const vistos = new Set<string>()
  const out: string[] = []
  for (const t of (hashtags ?? '').split(/[\s,;]+/)) {
    const limpio = t.replace(/^#+/, '').trim()
    if (!limpio) continue
    const k = limpio.toLowerCase()
    if (vistos.has(k)) continue
    vistos.add(k)
    out.push(`#${limpio}`)
  }
  return out.join(' ')
}

export function contarHashtags(texto: string): number {
  return (texto.match(RE_HASHTAG) ?? []).length
}

export function contarMenciones(texto: string): number {
  return (texto.match(RE_MENCION) ?? []).length
}

/** cuerpo + hashtags, validado contra los límites de Instagram. */
export function armarCaption(cuerpo: string | null | undefined, hashtags: string | null | undefined): string {
  const caption = [(cuerpo ?? '').trim(), normalizarHashtags(hashtags)].filter(Boolean).join('\n\n')
  const largo = Array.from(caption).length
  if (largo > CAPTION_MAX_CARACTERES) {
    throw new IgError(`El texto tiene ${largo} caracteres con los hashtags; Instagram acepta hasta ${CAPTION_MAX_CARACTERES}.`)
  }
  const hs = contarHashtags(caption)
  if (hs > CAPTION_MAX_HASHTAGS) {
    throw new IgError(`El texto tiene ${hs} hashtags; Instagram acepta hasta ${CAPTION_MAX_HASHTAGS}.`)
  }
  const ms = contarMenciones(caption)
  if (ms > CAPTION_MAX_MENCIONES) {
    throw new IgError(`El texto tiene ${ms} menciones (@); Instagram acepta hasta ${CAPTION_MAX_MENCIONES}.`)
  }
  return caption
}

// ── Imagen o video ──────────────────────────────────────────────────────────

export type TipoMedia = 'IMAGE' | 'REELS' | 'STORIES' | 'CAROUSEL'

/** Instagram acepta carruseles de 2 a 10 imágenes o videos. */
export const CARRUSEL_MIN = 2
export const CARRUSEL_MAX = 10

export interface MediaElegida {
  tipo: TipoMedia
  url: string
  /** Solo en historias: true si es un video, false si es una imagen. */
  esVideo?: boolean
  /** Solo en carruseles: las imágenes en orden (url es la primera). */
  urls?: string[]
}

const EXT_NO_JPEG = new Set(['png', 'webp', 'gif', 'heic', 'heif', 'avif', 'bmp', 'tif', 'tiff', 'svg'])

function extension(url: string): string | null {
  try {
    const m = new URL(url).pathname.toLowerCase().match(/\.([a-z0-9]{2,5})$/)
    return m ? m[1] : null
  } catch {
    return null
  }
}

function urlHttps(url: string, que: string): string {
  let u: URL
  try { u = new URL(url) } catch { throw new IgError(`El link ${que} no es válido.`) }
  if (u.protocol !== 'https:') throw new IgError(`El link ${que} tiene que empezar con https://.`)
  return u.toString()
}

function imagenJpeg(imagen: string): string {
  const ext = extension(imagen)
  if (ext && EXT_NO_JPEG.has(ext)) {
    throw new IgError(`Instagram solo acepta imágenes JPEG y esta es .${ext}. Exportala como .jpg y volvé a adjuntarla.`)
  }
  return urlHttps(imagen, 'de la imagen')
}

/**
 * Video → reel; si no, imagen (Instagram solo acepta JPEG); si no hay ninguno, error.
 * Con instagram_formato 'historia' va como historia (el video si hay; si no, la imagen); con 'carrusel', las
 * imágenes de `imagenes` como un carrusel. 'reel' y 'publicacion' siguen la regla general.
 */
export function elegirMedia(
  c: { imagen_url?: string | null; video_url?: string | null; instagram_formato?: string | null; imagenes?: string[] | null },
): MediaElegida {
  const video = c.video_url?.trim()
  const imagen = c.imagen_url?.trim()
  if (c.instagram_formato === 'carrusel') {
    const urls = (c.imagenes ?? []).map((u) => u?.trim()).filter((u): u is string => !!u)
    if (urls.length < CARRUSEL_MIN) {
      throw new IgError(`Un carrusel necesita al menos ${CARRUSEL_MIN} imágenes y este tiene ${urls.length}.`)
    }
    if (urls.length > CARRUSEL_MAX) {
      throw new IgError(`Instagram acepta carruseles de hasta ${CARRUSEL_MAX} imágenes y este tiene ${urls.length}.`)
    }
    const jpeg = urls.map((u) => imagenJpeg(u))
    return { tipo: 'CAROUSEL', url: jpeg[0], urls: jpeg }
  }
  if (c.instagram_formato === 'historia') {
    if (video) return { tipo: 'STORIES', url: urlHttps(video, 'del video'), esVideo: true }
    if (imagen) return { tipo: 'STORIES', url: imagenJpeg(imagen), esVideo: false }
    throw new IgError(ERROR_SIN_MEDIA)
  }
  if (video) return { tipo: 'REELS', url: urlHttps(video, 'del video') }
  if (imagen) return { tipo: 'IMAGE', url: imagenJpeg(imagen) }
  throw new IgError(ERROR_SIN_MEDIA)
}

/**
 * Portada de un reel (cover_url): la imagen del contenido cuando también hay video (la fábrica de
 * reels deja el JPG ahí). Solo JPEG y https; si no, Instagram elige un cuadro del video.
 */
export function portadaDelReel(c: { imagen_url?: string | null; video_url?: string | null }): string | null {
  const imagen = c.imagen_url?.trim()
  if (!c.video_url?.trim() || !imagen) return null
  const ext = extension(imagen)
  if (ext && EXT_NO_JPEG.has(ext)) return null
  try {
    return new URL(imagen).protocol === 'https:' ? imagen : null
  } catch {
    return null
  }
}

// ── Firma del webhook (X-Hub-Signature-256) ─────────────────────────────────

function aBytes(datos: string | Uint8Array): Uint8Array {
  return typeof datos === 'string' ? new TextEncoder().encode(datos) : datos
}

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function hmacSha256Hex(clave: string, datos: string | Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(clave) as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  )
  return hex(await crypto.subtle.sign('HMAC', key, aBytes(datos) as BufferSource))
}

/** Meta firma el cuerpo crudo con el app secret: "sha256=<hex>". Comparación en tiempo constante. */
export async function firmaWebhookValida(
  cuerpoCrudo: string | Uint8Array, encabezado: string | null | undefined, appSecret: string,
): Promise<boolean> {
  if (!encabezado || !appSecret) return false
  const m = encabezado.trim().match(/^sha256=([0-9a-fA-F]{64})$/)
  if (!m) return false
  const esperado = await hmacSha256Hex(appSecret, cuerpoCrudo)
  return secretoIgual(m[1].toLowerCase(), esperado)
}

// ── state del OAuth (firmado, vence en 15 minutos) ──────────────────────────

const STATE_CONTEXTO = 'instagram-oauth:'
export const STATE_VIGENCIA_MS = 15 * 60 * 1000

function b64url(s: string): string {
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function desdeB64url(s: string): string {
  const b = s.replace(/-/g, '+').replace(/_/g, '/')
  return atob(b + '='.repeat((4 - (b.length % 4)) % 4))
}

export async function firmarState(userId: string, secreto: string, ahoraMs = Date.now()): Promise<string> {
  const nonce = hex(crypto.getRandomValues(new Uint8Array(8)).buffer as ArrayBuffer)
  const payload = b64url(JSON.stringify({ u: userId, e: ahoraMs + STATE_VIGENCIA_MS, n: nonce }))
  return `${payload}.${await hmacSha256Hex(secreto, STATE_CONTEXTO + payload)}`
}

/** Devuelve el user id si la firma es válida y no venció; si no, null. */
export async function leerState(state: string | null | undefined, secreto: string, ahoraMs = Date.now()): Promise<string | null> {
  if (!state || !secreto) return null
  const [payload, firma, sobra] = state.split('.')
  if (!payload || !firma || sobra !== undefined) return null
  if (!secretoIgual(firma, await hmacSha256Hex(secreto, STATE_CONTEXTO + payload))) return null
  try {
    const d = JSON.parse(desdeB64url(payload)) as { u?: unknown; e?: unknown }
    if (typeof d.u !== 'string' || typeof d.e !== 'number' || d.e < ahoraMs) return null
    return d.u
  } catch {
    return null
  }
}

// ── Programación (hora de Argentina) ────────────────────────────────────────

/** Fecha 'YYYY-MM-DD' y hora 'HH:MM' de Argentina para un instante. */
export function ahoraEnArgentina(d: Date): { fecha: string; hora: string } {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ_AR, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(d).map((p) => [p.type, p.value]),
  ) as Record<string, string>
  return { fecha: `${partes.year}-${partes.month}-${partes.day}`, hora: `${partes.hour}:${partes.minute}` }
}

/** 'YYYY-MM-DD' corrido `dias` días (negativo = para atrás). */
export function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

/** ¿Ya llegó la fecha y hora (de Argentina) programada? Sin hora = 10:00. */
export function tocaPublicar(publicarEl: string | null | undefined, publicarHora: string | null | undefined, ahora: Date): boolean {
  if (!publicarEl || !/^\d{4}-\d{2}-\d{2}$/.test(publicarEl.slice(0, 10))) return false
  const hora = (publicarHora && /^\d{2}:\d{2}/.test(publicarHora) ? publicarHora : HORA_POR_DEFECTO).slice(0, 5)
  const { fecha, hora: horaAhora } = ahoraEnArgentina(ahora)
  return `${publicarEl.slice(0, 10)} ${hora}` <= `${fecha} ${horaAhora}`
}

// ── Graph API ───────────────────────────────────────────────────────────────

async function leerJson(res: Response): Promise<unknown> {
  const t = await res.text()
  try { return t ? JSON.parse(t) : {} } catch { return { error_message: t.slice(0, 200) } }
}

/** Llamada a graph.facebook.com/<versión> con el token en el encabezado. */
export async function igGraph<T>(
  path: string, token: string, accion: string,
  opciones: { method?: 'GET' | 'POST'; query?: Record<string, string>; form?: Record<string, string>; json?: unknown } = {},
): Promise<T> {
  const u = new URL(`${IG_GRAPH}/${path.replace(/^\//, '')}`)
  for (const [k, v] of Object.entries(opciones.query ?? {})) u.searchParams.set(k, v)
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  let body: BodyInit | undefined
  if (opciones.form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    body = new URLSearchParams(opciones.form)
  } else if (opciones.json !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opciones.json)
  }
  const res = await fetch(u, { method: opciones.method ?? (body ? 'POST' : 'GET'), headers, body })
  const data = await leerJson(res)
  if (!res.ok || (data as { error?: unknown }).error) throw mensajeGraph(res.status, data, accion)
  return data as T
}

// OAuth ----------------------------------------------------------------------

/**
 * Enlace del diálogo de Facebook Login for Business para la configuración de Unified Login. Los permisos y el
 * vencimiento del token los fija la configuración. prompt=login muestra siempre las dos opciones (Instagram y
 * Facebook): sin eso, quien ya tiene abierto Facebook sigue con esa cuenta.
 */
export function urlAutorizacion(p: { appId: string; configId: string; redirectUri: string; state: string }): string {
  const u = new URL(IG_AUTHORIZE_URL)
  u.searchParams.set('client_id', p.appId)
  u.searchParams.set('config_id', p.configId)
  u.searchParams.set('redirect_uri', p.redirectUri)
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('prompt', 'login')
  u.searchParams.set('state', p.state)
  return u.toString()
}

export interface TokenSistema {
  accessToken: string
  /** Segundos hasta que vence; null si no vence (configuración con vencimiento «Nunca»). */
  expiresIn: number | null
}

/**
 * code → token de usuario del sistema de la integración (lo emite el portfolio comercial de la cuenta, no la
 * persona que entró). Con el id y la clave de la app de Meta, no los de Instagram. Solo desde el servidor.
 */
export async function canjearCode(p: { appId: string; appSecret: string; redirectUri: string; code: string }): Promise<TokenSistema> {
  const u = new URL(IG_CODE_URL)
  u.searchParams.set('client_id', p.appId)
  u.searchParams.set('client_secret', p.appSecret)
  u.searchParams.set('redirect_uri', p.redirectUri)
  u.searchParams.set('code', p.code.replace(/#_$/, ''))
  const res = await fetch(u)
  const data = await leerJson(res) as { access_token?: string; expires_in?: number | string }
  if (!res.ok || !data.access_token) throw mensajeGraph(res.status, data, 'el código de autorización')
  const exp = Number(data.expires_in)
  return { accessToken: data.access_token, expiresIn: Number.isFinite(exp) && exp > 0 ? exp : null }
}

export interface CuentaInstagram {
  /** Id de la cuenta profesional: el que publica y el que llega como entry.id en el webhook. */
  id: string
  username: string | null
}

/** Cuentas de Instagram que el portfolio compartió con la app al conectarse (con este token, /me no es la cuenta). */
export async function cuentasAsignadas(token: string): Promise<CuentaInstagram[]> {
  const r = await igGraph<{ data?: { id?: string | number; username?: string }[] }>(
    'me/assigned_instagram_accounts', token, 'la lectura de la cuenta', { query: { fields: 'id,username' } },
  )
  return (r.data ?? [])
    .filter((c) => c.id !== undefined && c.id !== null && String(c.id) !== '')
    .map((c) => ({ id: String(c.id), username: c.username ?? null }))
}

/** Suscribe la cuenta a los avisos del webhook (mensajes y comentarios). */
export function suscribirWebhooks(igId: string, token: string): Promise<{ success?: boolean }> {
  return igGraph(`${igId}/subscribed_apps`, token, 'la suscripción a menciones y mensajes', {
    method: 'POST', form: { subscribed_fields: IG_WEBHOOK_FIELDS.join(',') },
  })
}

/**
 * Comprueba que Meta acepte el id y la clave de la app: pide un token de app (client_credentials), que no se
 * guarda ni se muestra. Sirve para separar "la clave está mal cargada" de otros errores del login.
 */
export async function verificarAppMeta(appId: string, appSecret: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const u = new URL(IG_CODE_URL)
  u.searchParams.set('client_id', appId)
  u.searchParams.set('client_secret', appSecret)
  u.searchParams.set('grant_type', 'client_credentials')
  const res = await fetch(u)
  const data = await leerJson(res) as { access_token?: string }
  if (res.ok && data.access_token) return { ok: true }
  return { ok: false, error: mensajeGraph(res.status, data, 'la clave de la app').message }
}

/** Lectura barata para saber si el token sigue sirviendo (la usa el control diario de la conexión). */
export function leerCuenta(igId: string, token: string): Promise<{ id: string; username?: string }> {
  return igGraph(igId, token, 'la lectura de la cuenta', { query: { fields: 'id,username' } })
}

// Publicación ------------------------------------------------------------------

export interface ContenidoInstagram {
  cuerpo?: string | null
  hashtags?: string | null
  imagen_url?: string | null
  video_url?: string | null
  /** 'historia' → se publica como historia (sin texto de publicación); 'carrusel' → carrusel con `imagenes`. */
  instagram_formato?: string | null
  /** Imágenes del carrusel, en orden. */
  imagenes?: string[] | null
}

export type ResultadoInstagram =
  | { estado: 'publicado'; mediaId: string; permalink: string | null }
  | { estado: 'en_proceso'; containerId: string }

export interface OpcionesPublicacion {
  /** Para links de Storage privados: devuelve un link firmado que Instagram pueda descargar. */
  resolverUrl?: (url: string) => Promise<string>
  /** Cuánto esperar a que Instagram procese un video antes de devolver 'en_proceso'. */
  esperarMs?: number
  intervaloMs?: number
  dormir?: (ms: number) => Promise<void>
}

export interface EstadoContenedor {
  status_code?: 'EXPIRED' | 'ERROR' | 'FINISHED' | 'IN_PROGRESS' | 'PUBLISHED' | string
  status?: string
}

export function estadoContenedor(containerId: string, token: string): Promise<EstadoContenedor> {
  return igGraph(containerId, token, 'la consulta del video', { query: { fields: 'status_code,status' } })
}

/** Publica un contenedor listo y trae el link de la publicación (si Instagram lo da). */
export async function publicarContenedor(igId: string, token: string, containerId: string): Promise<ResultadoInstagram> {
  const pub = await igGraph<{ id: string }>(`${igId}/media_publish`, token, 'la publicación', {
    method: 'POST', form: { creation_id: containerId },
  })
  let permalink: string | null = null
  try {
    const m = await igGraph<{ permalink?: string }>(pub.id, token, 'la lectura del link', { query: { fields: 'permalink' } })
    permalink = m.permalink ?? null
  } catch (e) {
    console.error('[instagram] permalink:', e instanceof Error ? e.message : e)
  }
  return { estado: 'publicado', mediaId: pub.id, permalink }
}

export function errorDeContenedor(st: EstadoContenedor): IgError {
  if (st.status_code === 'EXPIRED') return new IgError('El video no se publicó dentro de las 24 horas y Instagram lo descartó. Volvé a publicarlo.')
  if (st.status_code === 'PUBLISHED') return new IgError('Instagram indica que este video ya se publicó. Revisá el perfil antes de reintentar.')
  return new IgError(`Instagram no pudo procesar el archivo${st.status ? ` (${st.status.slice(0, 200)})` : ''}. Revisá que el link sea público y que el formato sea compatible.`)
}

/**
 * Revisa un contenedor y, si está listo, lo publica. Si sigue procesando devuelve 'en_proceso'.
 * Errores (ERROR, EXPIRED, rechazo al publicar) salen como IgError.
 */
export async function continuarContenedor(igId: string, token: string, containerId: string): Promise<ResultadoInstagram> {
  const st = await estadoContenedor(containerId, token)
  if (st.status_code === 'FINISHED') return publicarContenedor(igId, token, containerId)
  if (st.status_code === 'IN_PROGRESS' || !st.status_code) return { estado: 'en_proceso', containerId }
  throw errorDeContenedor(st)
}

/**
 * Núcleo de la publicación: arma el texto, elige imagen o reel, crea el contenedor,
 * espera el procesamiento del video (hasta esperarMs) y publica.
 */
export async function publicarEnInstagram(
  contenido: ContenidoInstagram, token: string, igId: string, op: OpcionesPublicacion = {},
): Promise<ResultadoInstagram> {
  const media = elegirMedia(contenido)
  // Las historias no llevan texto de publicación.
  const caption = media.tipo === 'STORIES' ? '' : armarCaption(contenido.cuerpo, contenido.hashtags)

  if (media.tipo === 'CAROUSEL') {
    // Un contenedor por imagen (is_carousel_item) y uno del carrusel con los hijos en orden y el texto.
    const hijos: string[] = []
    for (const [i, u] of (media.urls ?? []).entries()) {
      const url = op.resolverUrl ? await op.resolverUrl(u) : u
      const h = await igGraph<{ id: string }>(`${igId}/media`, token, `la imagen ${i + 1} del carrusel`, {
        method: 'POST', form: { image_url: url, is_carousel_item: 'true' },
      })
      hijos.push(h.id)
    }
    const form: Record<string, string> = { media_type: 'CAROUSEL', children: hijos.join(',') }
    if (caption) form.caption = caption
    const cont = await igGraph<{ id: string }>(`${igId}/media`, token, 'el carrusel', { method: 'POST', form })
    return await publicarOEsperar(igId, token, cont.id, true, op)
  }

  const url = op.resolverUrl ? await op.resolverUrl(media.url) : media.url

  const form: Record<string, string> = media.tipo === 'REELS'
    ? { media_type: 'REELS', video_url: url, share_to_feed: 'true' }
    : media.tipo === 'STORIES'
      ? (media.esVideo ? { media_type: 'STORIES', video_url: url } : { media_type: 'STORIES', image_url: url })
      : { image_url: url }
  const portada = media.tipo === 'REELS' ? portadaDelReel(contenido) : null
  if (portada) form.cover_url = op.resolverUrl ? await op.resolverUrl(portada) : portada
  if (caption) form.caption = caption
  const cont = await igGraph<{ id: string }>(`${igId}/media`, token, 'la imagen o el video', { method: 'POST', form })
  return await publicarOEsperar(igId, token, cont.id, media.tipo === 'IMAGE' || (media.tipo === 'STORIES' && !media.esVideo), op)
}

/**
 * Publica un contenedor recién creado. Las imágenes (y los carruseles de imágenes) suelen quedar listas enseguida:
 * se intenta publicar de una; si no, se espera como con los videos (hasta esperarMs) y si sigue procesando
 * devuelve 'en_proceso' para que lo termine el cron.
 */
async function publicarOEsperar(
  igId: string, token: string, containerId: string, esImagen: boolean, op: OpcionesPublicacion,
): Promise<ResultadoInstagram> {
  if (esImagen) {
    try { return await publicarContenedor(igId, token, containerId) } catch (e) {
      if (!(e instanceof IgError) || e.code !== 9007) throw e // 9007: el contenedor todavía no está listo
    }
  }
  const cont = { id: containerId }

  const dormir = op.dormir ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const intervalo = op.intervaloMs ?? 10_000
  const hasta = Date.now() + (op.esperarMs ?? 0)
  while (true) {
    const r = await continuarContenedor(igId, token, cont.id)
    if (r.estado === 'publicado') return r
    if (Date.now() + intervalo > hasta) return r
    await dormir(intervalo)
  }
}

// Mensajes y comentarios ---------------------------------------------------------

/** Mensaje directo a una persona (IGSID) o respuesta privada a un comentario (comment_id). */
export function enviarMensaje(
  igId: string, token: string, destinatario: { id: string } | { comment_id: string }, texto: string,
): Promise<{ recipient_id?: string; message_id?: string }> {
  return igGraph(`${igId}/messages`, token, 'el mensaje', {
    method: 'POST', json: { recipient: destinatario, message: { text: texto } },
  })
}

export function responderComentario(commentId: string, token: string, texto: string): Promise<{ id?: string }> {
  return igGraph(`${commentId}/replies`, token, 'la respuesta al comentario', { method: 'POST', form: { message: texto } })
}

/** username de quien escribió (requiere que la persona haya mandado un mensaje). */
export async function usernameDe(igsid: string, token: string): Promise<string | null> {
  try {
    const p = await igGraph<{ username?: string }>(igsid, token, 'el perfil', { query: { fields: 'username' } })
    return p.username ?? null
  } catch {
    return null
  }
}
