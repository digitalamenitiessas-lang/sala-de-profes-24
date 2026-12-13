import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { tiendaAdmin, type TiendaDb } from '@/lib/tienda/db'
import type {
  CanjeResumen,
  ConfigEgresados,
  ContenidoLibreta,
  Disponibilidad,
  EstadoEgresado,
  Ficha,
  Libreta,
  SucursalEgresados,
  TipoCanje,
  TipoEgresado,
} from './tipos'
import { beneficiosDe, planEfectivo, validarCanjeClub } from './club'

// ---------------------------------------------------------------------------
// Egresados LVE — lógica central. Corre SOLO en Santa Fe (dueña del padrón).
// La 24 llega acá por /api/egresados/sucursal/* (ver ./central.ts).
// ---------------------------------------------------------------------------

export class ErrorEgresados extends Error {
  constructor(
    message: string,
    public status = 400,
    public codigo = 'datos_invalidos',
  ) {
    super(message)
  }
}

export function db(): TiendaDb {
  return tiendaAdmin()
}

type Fila = {
  id: string
  nombre: string
  email: string
  telefono: string | null
  instagram: string | null
  foto_path: string | null
  tipo: TipoEgresado
  estado: EstadoEgresado
  motivo_estado: string | null
  vence_el: string | null
  qr_secreto: string
  notas: string | null
  created_at: string
  plan: string | null
  plan_hasta: string | null
  cumple: string | null
}

const COLUMNAS =
  'id, nombre, email, telefono, instagram, foto_path, tipo, estado, motivo_estado, vence_el, qr_secreto, notas, created_at, plan, plan_hasta, cumple'

// --- Fechas en hora argentina (UTC-3, sin horario de verano) ----------------

const OFFSET_AR_MS = 3 * 60 * 60 * 1000

/** Fecha AAAA-MM-DD de hoy en Argentina. */
export function hoyAr(ahora = new Date()): string {
  return new Date(ahora.getTime() - OFFSET_AR_MS).toISOString().slice(0, 10)
}

/** Inicio del día argentino como instante UTC. */
function inicioDiaAr(ahora = new Date()): Date {
  return new Date(`${hoyAr(ahora)}T03:00:00.000Z`)
}

/** Lunes 00:00 de esta semana (hora argentina) como instante UTC. */
function inicioSemanaAr(ahora = new Date()): Date {
  const dia = inicioDiaAr(ahora)
  const dow = new Date(ahora.getTime() - OFFSET_AR_MS).getUTCDay() // 0 domingo
  const desdeLunes = (dow + 6) % 7
  return new Date(dia.getTime() - desdeLunes * 24 * 60 * 60 * 1000)
}

function esDiaHabilAr(ahora = new Date()): boolean {
  const dow = new Date(ahora.getTime() - OFFSET_AR_MS).getUTCDay()
  return dow >= 1 && dow <= 5
}

// --- Hashes y secretos -------------------------------------------------------

export function sha256(t: string): string {
  return createHash('sha256').update(t, 'utf8').digest('hex')
}

function iguales(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest()
  const hb = createHash('sha256').update(b).digest()
  return timingSafeEqual(ha, hb)
}

function clavePase(): string {
  const base = process.env.EGRESADOS_PASE_SECRET?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!base) throw new ErrorEgresados('Falta configurar el servidor.', 500, 'error_interno')
  return sha256(`egresados-pase:${base}`)
}

// --- QR dinámico (como los códigos de los bancos: cambia cada 30 s) ---------

export const PASO_QR_S = 30

function codigoEn(secretoHex: string, paso: number): string {
  const contador = Buffer.alloc(8)
  contador.writeBigUInt64BE(BigInt(paso))
  const h = createHmac('sha256', Buffer.from(secretoHex, 'hex')).update(contador).digest()
  const o = h[h.length - 1] & 0x0f
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]
  return String(n % 1_000_000).padStart(6, '0')
}

function pasoActual(ahora = Date.now()): number {
  return Math.floor(ahora / 1000 / PASO_QR_S)
}

/** Vale el código del paso actual y el anterior (hasta 60 s de margen). */
function codigoValido(secretoHex: string, codigo: string): boolean {
  const p = pasoActual()
  return [p, p - 1].some((x) => iguales(codigoEn(secretoHex, x), codigo))
}

export function qrDe(e: { id: string; qr_secreto: string }) {
  const paso = pasoActual()
  const codigo = codigoEn(e.qr_secreto, paso)
  const vence_en = (paso + 1) * PASO_QR_S - Math.floor(Date.now() / 1000)
  return { payload: `LVE1.${e.id}.${codigo}`, codigo, vence_en }
}

// --- Pase firmado entre "escanear" y "registrar canje" ----------------------

const VIDA_PASE_MS = 5 * 60 * 1000

function crearPase(egresadoId: string): string {
  const cuerpo = Buffer.from(JSON.stringify({ e: egresadoId, x: Date.now() + VIDA_PASE_MS })).toString('base64url')
  const firma = createHmac('sha256', clavePase()).update(cuerpo).digest('base64url')
  return `${cuerpo}.${firma}`
}

function leerPase(pase: string): string {
  const [cuerpo, firma] = String(pase ?? '').split('.')
  if (!cuerpo || !firma) throw new ErrorEgresados('Volvé a escanear el QR.', 400, 'pase_invalido')
  const esperada = createHmac('sha256', clavePase()).update(cuerpo).digest('base64url')
  if (!iguales(firma, esperada)) throw new ErrorEgresados('Volvé a escanear el QR.', 400, 'pase_invalido')
  const datos = JSON.parse(Buffer.from(cuerpo, 'base64url').toString('utf8')) as { e: string; x: number }
  if (Date.now() > datos.x) throw new ErrorEgresados('Pasaron más de 5 minutos: volvé a escanear el QR.', 400, 'pase_vencido')
  return datos.e
}

// --- Lecturas básicas --------------------------------------------------------

export async function leerConfigEgresados(admin = db()): Promise<ConfigEgresados> {
  const { data, error } = await admin.from('egresados_config').select('cupo, horas_contenido, vencidas_para_suspender').eq('id', 1).maybeSingle()
  if (error) throw error
  return (data as ConfigEgresados | null) ?? { cupo: 15, horas_contenido: 48, vencidas_para_suspender: 2 }
}

export async function egresadoPorId(id: string, admin = db()): Promise<Fila | null> {
  const { data, error } = await admin.from('egresados').select(COLUMNAS).eq('id', id).maybeSingle()
  if (error) throw error
  return data as Fila | null
}

export async function fotoUrl(path: string | null, admin = db()): Promise<string | null> {
  if (!path) return null
  const { data } = await admin.storage.from('egresados').createSignedUrl(path, 60 * 60)
  return data?.signedUrl ?? null
}

export async function reglamentoVigente(admin = db()) {
  const { data, error } = await admin
    .from('egresados_reglamentos')
    .select('version, titulo, texto, hash, creado_por, created_at')
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data as { version: number; titulo: string; texto: string; hash: string; creado_por: string | null; created_at: string } | null
}

async function ultimaAceptacion(egresadoId: string, admin = db()) {
  const { data, error } = await admin
    .from('egresados_aceptaciones')
    .select('version, hash, nombre_firmado, aceptado_at')
    .eq('egresado_id', egresadoId)
    .order('aceptado_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data as { version: number; hash: string; nombre_firmado: string; aceptado_at: string } | null
}

// --- Mantenimiento: contenidos vencidos y suspensión automática ------------

/**
 * Marca vencidos los contenidos sin link pasado el plazo y suspende a quien
 * junte N vencidos o rechazados. Se corre en cada lectura (son pocas personas).
 */
export async function mantenimiento(admin = db()): Promise<void> {
  const ahora = new Date().toISOString()
  const { error } = await admin.from('egresados_contenidos').update({ estado: 'vencido' }).eq('estado', 'pendiente').lt('vence_at', ahora)
  if (error) throw error

  const { vencidas_para_suspender: n } = await leerConfigEgresados(admin)
  if (n <= 0) return
  const { data: malos, error: e2 } = await admin
    .from('egresados_contenidos')
    .select('egresado_id')
    .in('estado', ['vencido', 'rechazado'])
  if (e2) throw e2
  const cuenta = new Map<string, number>()
  for (const r of (malos ?? []) as { egresado_id: string }[]) cuenta.set(r.egresado_id, (cuenta.get(r.egresado_id) ?? 0) + 1)
  const suspender = [...cuenta].filter(([, c]) => c >= n).map(([id]) => id)
  if (suspender.length === 0) return
  await admin
    .from('egresados')
    .update({ estado: 'suspendido', motivo_estado: `Se suspendió sola: ${n} publicaciones sin subir o rechazadas.`, updated_at: ahora })
    .in('id', suspender)
    .eq('estado', 'activo')
}

// --- Disponibilidad del día ---------------------------------------------------

async function canjesDesde(egresadoId: string, desde: Date, admin = db()) {
  const { data, error } = await admin
    .from('egresados_canjes')
    .select('tipo, created_at')
    .eq('egresado_id', egresadoId)
    .eq('anulado', false)
    .gte('created_at', desde.toISOString())
  if (error) throw error
  return (data ?? []) as { tipo: TipoCanje; created_at: string }[]
}

function bloqueoDe(e: Fila, aceptoVigente: boolean, haySinReglamento: boolean): string | null {
  if (e.estado === 'baja') return 'Está dado de baja.'
  if (e.estado === 'suspendido') return e.motivo_estado || 'La libreta está suspendida.'
  if (e.vence_el && e.vence_el < hoyAr()) return `La libreta venció el ${e.vence_el.split('-').reverse().join('/')}. Hay que renovarla.`
  // Los egresados del Club no firman el reglamento de abanderados (aceptan los términos al sumarse).
  if (e.tipo === 'egresado') return e.estado === 'invitado' ? 'Todavía no activó su libreta en la web.' : null
  if (haySinReglamento) return 'Todavía no hay reglamento publicado.'
  if (e.estado === 'invitado' || !aceptoVigente) return 'Todavía no aceptó el reglamento en la web.'
  return null
}

async function disponibilidad(e: Fila, bloqueo: string | null, admin = db()): Promise<{ carta: Disponibilidad; menu: Disponibilidad }> {
  if (bloqueo) return { carta: { disponible: false, motivo: bloqueo }, menu: { disponible: false, motivo: bloqueo } }
  if (e.tipo !== 'abanderado') {
    const no = { disponible: false, motivo: 'No está incluido en su plan.' }
    return { carta: no, menu: no }
  }
  const semana = await canjesDesde(e.id, inicioSemanaAr(), admin)
  const hoy = inicioDiaAr().getTime()
  const cartaUsada = semana.find((c) => c.tipo === 'carta')
  const menuHoy = semana.find((c) => c.tipo === 'menu' && new Date(c.created_at).getTime() >= hoy)
  return {
    carta: cartaUsada
      ? { disponible: false, motivo: 'Ya usó el plato a la carta de esta semana (se renueva el lunes).' }
      : { disponible: true, motivo: null },
    menu: !esDiaHabilAr()
      ? { disponible: false, motivo: 'El menú del día es de lunes a viernes.' }
      : menuHoy
        ? { disponible: false, motivo: 'Ya comió el menú del día de hoy.' }
        : { disponible: true, motivo: null },
  }
}

async function permisoDeHoy(egresadoId: string, admin = db()) {
  const { data, error } = await admin
    .from('egresados_permisos')
    .select('id, acompanante')
    .eq('egresado_id', egresadoId)
    .eq('fecha', hoyAr())
    .eq('usado', false)
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data as { id: string; acompanante: string | null } | null
}

function aCanje(r: Record<string, unknown>): CanjeResumen {
  return {
    id: r.id as string,
    tipo: r.tipo as TipoCanje,
    detalle: (r.detalle as string | null) ?? null,
    monto: Number(r.monto ?? 0),
    sucursal: r.sucursal as SucursalEgresados,
    acompanante: Boolean(r.acompanante),
    registrado_por: r.registrado_por as string,
    anulado: Boolean(r.anulado),
    created_at: r.created_at as string,
    plan: (r.plan as CanjeResumen['plan']) ?? null,
  }
}

const COLS_CANJE = 'id, egresado_id, tipo, detalle, monto, sucursal, acompanante, registrado_por, anulado, created_at, plan'

async function estadoActual(e: Fila, admin = db()) {
  const [vigente, acept] = await Promise.all([reglamentoVigente(admin), ultimaAceptacion(e.id, admin)])
  const aceptoVigente = !!vigente && !!acept && acept.version === vigente.version
  return { vigente, acept, aceptoVigente, bloqueo: bloqueoDe(e, aceptoVigente, !vigente) }
}

// --- Escanear (equipo) ---------------------------------------------------------

/** Acepta el texto del QR (LVE1.<id>.<código>) o solo los 6 números. */
export async function verificarCodigo(entrada: string): Promise<Ficha> {
  const admin = db()
  await mantenimiento(admin)
  const t = String(entrada ?? '').trim()
  let fila: Fila | null = null

  const m = /^LVE1\.([0-9a-f-]{36})\.(\d{6})$/i.exec(t)
  if (m) {
    const e = await egresadoPorId(m[1], admin)
    if (e && codigoValido(e.qr_secreto, m[2])) fila = e
  } else if (/^\d{6}$/.test(t)) {
    const { data, error } = await admin.from('egresados').select(COLUMNAS).in('estado', ['activo', 'suspendido'])
    if (error) throw error
    const coinciden = ((data ?? []) as Fila[]).filter((e) => codigoValido(e.qr_secreto, t))
    if (coinciden.length > 1) throw new ErrorEgresados('Ese código coincide con dos personas: escaneá el QR.', 409, 'ambiguo')
    fila = coinciden[0] ?? null
  }
  if (!fila) throw new ErrorEgresados('El código no es válido o ya cambió. Pedile que muestre el QR de nuevo.', 404, 'no_encontrado')
  return ficha(fila, admin)
}

async function ficha(e: Fila, admin = db()): Promise<Ficha> {
  const { bloqueo } = await estadoActual(e, admin)
  const [hoy, permiso, foto, pend, ult, club] = await Promise.all([
    disponibilidad(e, bloqueo, admin),
    permisoDeHoy(e.id, admin),
    fotoUrl(e.foto_path, admin),
    admin.from('egresados_contenidos').select('id', { count: 'exact', head: true }).eq('egresado_id', e.id).in('estado', ['pendiente', 'vencido']),
    admin.from('egresados_canjes').select(COLS_CANJE).eq('egresado_id', e.id).eq('anulado', false).order('created_at', { ascending: false }).limit(5),
    beneficiosDe(e, admin),
  ])
  return {
    id: e.id,
    nombre: e.nombre,
    tipo: e.tipo,
    estado: e.estado,
    motivo_estado: e.motivo_estado,
    instagram: e.instagram,
    foto_url: foto,
    vence_el: e.vence_el,
    puede_consumir: !bloqueo,
    bloqueo,
    hoy,
    club,
    permiso,
    contenidos_pendientes: pend.count ?? 0,
    ultimos: ((ult.data ?? []) as Record<string, unknown>[]).map(aCanje),
    pase: crearPase(e.id),
  }
}

export type DatosCanje = {
  pase: string
  tipo: TipoCanje
  detalle?: string | null
  monto?: number | null
  acompanante?: boolean
}

export async function registrarCanje(d: DatosCanje, sucursal: SucursalEgresados, registradoPor: string): Promise<{ ficha: Ficha; canje: CanjeResumen }> {
  const admin = db()
  const id = leerPase(d.pase)
  const tipos: TipoCanje[] = ['carta', 'menu', 'cafe', 'producto', 'otro', 'bienvenida', 'cuarto', 'box', 'cumple', 'regalo']
  if (!tipos.includes(d.tipo)) throw new ErrorEgresados('Elegí qué consumió.')
  const e = await egresadoPorId(id, admin)
  if (!e) throw new ErrorEgresados('No encontramos a esa persona.', 404, 'no_encontrado')

  const { bloqueo } = await estadoActual(e, admin)
  if (bloqueo) throw new ErrorEgresados(bloqueo, 409, 'bloqueado')
  await validarCanjeClub(e, d.tipo, admin)
  const hoy = await disponibilidad(e, null, admin)
  if (d.tipo === 'carta' && !hoy.carta.disponible) throw new ErrorEgresados(hoy.carta.motivo ?? 'No disponible.', 409, 'no_disponible')
  if (d.tipo === 'menu' && !hoy.menu.disponible) throw new ErrorEgresados(hoy.menu.motivo ?? 'No disponible.', 409, 'no_disponible')

  let permisoId: string | null = null
  if (d.acompanante) {
    const p = await permisoDeHoy(e.id, admin)
    if (!p) throw new ErrorEgresados('No tiene permiso del Director para venir con acompañante hoy.', 409, 'sin_permiso')
    permisoId = p.id
  }

  const monto = Math.max(0, Math.round(Number(d.monto ?? 0) * 100) / 100)
  const { data, error } = await admin
    .from('egresados_canjes')
    .insert({
      egresado_id: e.id,
      sucursal,
      tipo: d.tipo,
      detalle: d.detalle?.toString().trim().slice(0, 200) || null,
      monto: Number.isFinite(monto) ? monto : 0,
      acompanante: !!d.acompanante,
      permiso_id: permisoId,
      registrado_por: registradoPor.slice(0, 120),
      // Foto del plan al canjear: sirve para cruzar consumos con lo que pagaba.
      plan: e.tipo === 'egresado' ? planEfectivo(e) : null,
    })
    .select(COLS_CANJE)
    .single()
  if (error) throw error
  if (permisoId) await admin.from('egresados_permisos').update({ usado: true }).eq('id', permisoId)

  if (e.tipo === 'abanderado' && (d.tipo === 'carta' || d.tipo === 'menu')) {
    const { horas_contenido } = await leerConfigEgresados(admin)
    await admin.from('egresados_contenidos').insert({
      egresado_id: e.id,
      canje_id: (data as { id: string }).id,
      vence_at: new Date(Date.now() + horas_contenido * 3600 * 1000).toISOString(),
    })
  }
  // Aviso push al celular del abanderado ("¡Presente!"). No frena el registro si falla.
  void leerConfigEgresados(admin)
    .then((cfg) => import('./push').then((m) => m.avisoCanje(e.id, d.tipo, cfg.horas_contenido, e.tipo === 'abanderado')))
    .catch(() => {})
  return { ficha: await ficha(e, admin), canje: aCanje(data as Record<string, unknown>) }
}

export async function canjesDeSucursal(sucursal: SucursalEgresados | null, limite = 100) {
  const admin = db()
  let q = admin
    .from('egresados_canjes')
    .select(`${COLS_CANJE}, egresados(nombre)`)
    .order('created_at', { ascending: false })
    .limit(limite)
  if (sucursal) q = q.eq('sucursal', sucursal)
  const { data, error } = await q
  if (error) throw error
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    ...aCanje(r),
    egresado_id: r.egresado_id as string,
    egresado: ((r.egresados as { nombre?: string } | null)?.nombre ?? '') as string,
  }))
}

// --- Ingreso a "Mi libreta" ----------------------------------------------------

const VIDA_CODIGO_MS = 10 * 60 * 1000
/** La sesión dura un año y se renueva sola cada vez que abre la libreta: en la práctica, no se sale nunca. */
const VIDA_SESION_MS = 365 * 24 * 60 * 60 * 1000
const RENOVAR_SESION_MS = 300 * 24 * 60 * 60 * 1000

/** Devuelve el código a mandar por mail, o null si el email no está en el padrón (no se avisa afuera). */
export async function pedirCodigo(email: string): Promise<{ egresado: Fila; codigo: string } | null> {
  const admin = db()
  const limpio = email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(limpio)) throw new ErrorEgresados('Revisá el email.', 400, 'datos_invalidos')
  const { data, error } = await admin.from('egresados').select(COLUMNAS).eq('email', limpio).neq('estado', 'baja').maybeSingle()
  if (error) throw error
  const e = data as Fila | null
  if (!e) return null

  const desde = new Date(Date.now() - 15 * 60 * 1000).toISOString()
  const { count } = await admin.from('egresados_codigos').select('id', { count: 'exact', head: true }).eq('egresado_id', e.id).gte('created_at', desde)
  if ((count ?? 0) >= 3) throw new ErrorEgresados('Ya te mandamos varios códigos. Esperá unos minutos.', 429, 'demasiados_intentos')

  const codigo = String(randomInt(0, 1_000_000)).padStart(6, '0')
  const { error: e2 } = await admin.from('egresados_codigos').insert({
    egresado_id: e.id,
    codigo_hash: sha256(`${e.id}:${codigo}`),
    expira_at: new Date(Date.now() + VIDA_CODIGO_MS).toISOString(),
  })
  if (e2) throw e2
  return { egresado: e, codigo }
}

export async function entrar(email: string, codigo: string): Promise<{ token: string }> {
  const admin = db()
  const limpio = email.trim().toLowerCase()
  const mal = new ErrorEgresados('El código no es correcto o venció. Pedí uno nuevo.', 401, 'codigo_invalido')
  const { data } = await admin.from('egresados').select('id').eq('email', limpio).neq('estado', 'baja').maybeSingle()
  const id = (data as { id: string } | null)?.id
  if (!id) throw mal
  const { data: c } = await admin
    .from('egresados_codigos')
    .select('id, codigo_hash, expira_at, intentos, usado')
    .eq('egresado_id', id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const cod = c as { id: string; codigo_hash: string; expira_at: string; intentos: number; usado: boolean } | null
  if (!cod || cod.usado || cod.intentos >= 5 || new Date(cod.expira_at).getTime() < Date.now()) throw mal
  if (!iguales(cod.codigo_hash, sha256(`${id}:${String(codigo).trim()}`))) {
    await admin.from('egresados_codigos').update({ intentos: cod.intentos + 1 }).eq('id', cod.id)
    throw mal
  }
  await admin.from('egresados_codigos').update({ usado: true }).eq('id', cod.id)
  // Los del Club quedan activos al entrar por primera vez (el email ya está verificado).
  await admin.from('egresados').update({ estado: 'activo', updated_at: new Date().toISOString() }).eq('id', id).eq('tipo', 'egresado').eq('estado', 'invitado')
  const token = randomBytes(32).toString('base64url')
  const { error } = await admin.from('egresados_sesiones').insert({
    token_hash: sha256(token),
    egresado_id: id,
    expira_at: new Date(Date.now() + VIDA_SESION_MS).toISOString(),
  })
  if (error) throw error
  return { token }
}

export async function egresadoDeSesion(token: string | null): Promise<Fila> {
  const admin = db()
  const fuera = new ErrorEgresados('Tu sesión terminó. Volvé a entrar.', 401, 'sin_sesion')
  if (!token || token.length < 20) throw fuera
  const { data } = await admin.from('egresados_sesiones').select('egresado_id, expira_at').eq('token_hash', sha256(token)).maybeSingle()
  const s = data as { egresado_id: string; expira_at: string } | null
  if (!s || new Date(s.expira_at).getTime() < Date.now()) throw fuera
  if (new Date(s.expira_at).getTime() - Date.now() < RENOVAR_SESION_MS) {
    await admin.from('egresados_sesiones').update({ expira_at: new Date(Date.now() + VIDA_SESION_MS).toISOString() }).eq('token_hash', sha256(token))
  }
  const e = await egresadoPorId(s.egresado_id, admin)
  if (!e || e.estado === 'baja') throw fuera
  return e
}

export async function salir(token: string | null): Promise<void> {
  if (!token) return
  await db().from('egresados_sesiones').delete().eq('token_hash', sha256(token))
}

// --- Libreta (lo que ve el abanderado) --------------------------------------

export async function libretaDe(e: Fila): Promise<Libreta> {
  const admin = db()
  await mantenimiento(admin)
  const fresco = (await egresadoPorId(e.id, admin)) ?? e
  const { vigente, acept, aceptoVigente, bloqueo } = await estadoActual(fresco, admin)
  const esClub = fresco.tipo === 'egresado'
  const [hoy, permiso, foto, conts, hist, config, textoAceptado, club] = await Promise.all([
    disponibilidad(fresco, bloqueo, admin),
    permisoDeHoy(fresco.id, admin),
    fotoUrl(fresco.foto_path, admin),
    admin
      .from('egresados_contenidos')
      .select('id, estado, vence_at, link, nota, egresados_canjes(tipo, sucursal, created_at)')
      .eq('egresado_id', fresco.id)
      .order('created_at', { ascending: false })
      .limit(30),
    admin.from('egresados_canjes').select(COLS_CANJE).eq('egresado_id', fresco.id).eq('anulado', false).order('created_at', { ascending: false }).limit(60),
    leerConfigEgresados(admin),
    acept
      ? admin.from('egresados_reglamentos').select('titulo, texto').eq('version', acept.version).maybeSingle()
      : Promise.resolve({ data: null }),
    beneficiosDe(fresco, admin),
  ])
  const ta = textoAceptado.data as { titulo: string; texto: string } | null
  const { count: antes } = await admin.from('egresados').select('id', { count: 'exact', head: true }).lte('created_at', fresco.created_at)
  return {
    perfil: {
      numero: antes ?? 1,
      desde: fresco.created_at,
      nombre: fresco.nombre,
      tipo: fresco.tipo,
      estado: fresco.estado,
      motivo_estado: fresco.motivo_estado,
      instagram: fresco.instagram,
      foto_url: foto,
      vence_el: fresco.vence_el,
    },
    reglamento_pendiente:
      !esClub && vigente && !aceptoVigente ? { version: vigente.version, titulo: vigente.titulo, texto: vigente.texto, hash: vigente.hash } : null,
    sin_reglamento: !esClub && !vigente,
    aceptacion: acept && ta ? { ...acept, titulo: ta.titulo, texto: ta.texto } : null,
    hoy,
    permiso_hoy: permiso ? { acompanante: permiso.acompanante } : null,
    contenidos: ((conts.data ?? []) as Record<string, unknown>[]).map((r): ContenidoLibreta => {
      const c = r.egresados_canjes as { tipo: TipoCanje; sucursal: SucursalEgresados; created_at: string } | null
      return {
        id: r.id as string,
        estado: r.estado as ContenidoLibreta['estado'],
        vence_at: r.vence_at as string,
        link: (r.link as string | null) ?? null,
        nota: (r.nota as string | null) ?? null,
        canje: c ? { tipo: c.tipo, sucursal: c.sucursal, fecha: c.created_at } : null,
      }
    }),
    historial: ((hist.data ?? []) as Record<string, unknown>[]).map(aCanje),
    horas_contenido: config.horas_contenido,
    vencidas_para_suspender: config.vencidas_para_suspender,
    club,
  }
}

export async function qrDeSesion(e: Fila) {
  const { bloqueo } = await estadoActual(e)
  if (e.estado === 'invitado' && e.tipo !== 'egresado') throw new ErrorEgresados('Primero aceptá el reglamento.', 409, 'sin_reglamento')
  return { ...qrDe(e), bloqueo }
}

export async function aceptarReglamento(
  e: Fila,
  datos: { version: number; nombre_firmado: string; ip: string | null; user_agent: string | null },
) {
  const admin = db()
  const vigente = await reglamentoVigente(admin)
  if (!vigente || vigente.version !== Number(datos.version)) {
    throw new ErrorEgresados('El reglamento cambió mientras lo leías. Recargá la página.', 409, 'reglamento_cambio')
  }
  const firma = String(datos.nombre_firmado ?? '').trim().replace(/\s+/g, ' ')
  if (firma.length < 5 || !firma.includes(' ')) throw new ErrorEgresados('Escribí tu nombre y apellido completos.', 400, 'datos_invalidos')
  const { data, error } = await admin
    .from('egresados_aceptaciones')
    .insert({
      egresado_id: e.id,
      version: vigente.version,
      hash: vigente.hash,
      nombre_firmado: firma.slice(0, 120),
      ip: datos.ip?.slice(0, 64) || null,
      user_agent: datos.user_agent?.slice(0, 300) || null,
    })
    .select('aceptado_at')
    .single()
  if (error) throw error
  if (e.estado === 'invitado') {
    await admin.from('egresados').update({ estado: 'activo', motivo_estado: null, updated_at: new Date().toISOString() }).eq('id', e.id)
  }
  return { vigente, aceptado_at: (data as { aceptado_at: string }).aceptado_at, nombre_firmado: firma }
}

export async function cargarLinkContenido(e: Fila, id: string, link: string) {
  const admin = db()
  let url: URL
  try {
    url = new URL(String(link ?? '').trim())
  } catch {
    throw new ErrorEgresados('Pegá el link completo de la publicación (empieza con https://).')
  }
  if (url.protocol !== 'https:') throw new ErrorEgresados('El link tiene que empezar con https://')
  const { data } = await admin.from('egresados_contenidos').select('id, estado').eq('id', id).eq('egresado_id', e.id).maybeSingle()
  const c = data as { id: string; estado: string } | null
  if (!c) throw new ErrorEgresados('No encontramos esa tarea.', 404, 'no_encontrado')
  if (!['pendiente', 'rechazado', 'enviado'].includes(c.estado)) throw new ErrorEgresados('Esa tarea ya está cerrada.', 409, 'cerrada')
  const { error } = await admin
    .from('egresados_contenidos')
    .update({ link: url.toString().slice(0, 500), enviado_at: new Date().toISOString(), estado: 'enviado', nota: null })
    .eq('id', id)
  if (error) throw error
}

// --- Reglamento (equipo) -------------------------------------------------------

export function hashReglamento(titulo: string, texto: string): string {
  return sha256(`${titulo.trim()}\n\n${texto.trim()}`)
}
