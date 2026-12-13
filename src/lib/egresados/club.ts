import { db, ErrorEgresados, hoyAr } from './nucleo'
import { SITIO_WEB } from '@/lib/tienda/web'
import type { TiendaDb } from '@/lib/tienda/db'
import type { BeneficiosClub, Cupo, EventoClub, PlanClub, PlanId, SucursalEgresados, SuscripcionClub, TipoCanje } from './tipos'

// ---------------------------------------------------------------------------
// Club LVE — planes mensuales de los egresados (Gratis, Premium, Gold).
//
// Cobro: suscripción de Mercado Pago (POST /preapproval, débito automático con
// tarjeta). La persona autoriza en Mercado Pago y MP cobra solo todos los meses.
// La fuente de verdad es la API de MP: los avisos (webhook) solo traen un id, y
// con ese id se lee la suscripción y se recalcula hasta cuándo está pago el plan.
//
//   egresados.plan        plan que tiene hoy (lo que usa la caja)
//   egresados.plan_hasta  hasta qué día está pago; pasada esa fecha vuelve a Gratis
//
// Los cupos mensuales (café del mes, cuarto, box) se cuentan por "mes de socio": se renuevan
// el mismo día del mes en que la persona entró al Club (si entró un 31, el último día de los
// meses más cortos). El café por día se renueva cada mañana.
// ---------------------------------------------------------------------------

const API_MP = 'https://api.mercadopago.com'
/** Días de gracia después del próximo cobro (MP reintenta los rechazos varios días). */
const GRACIA_DIAS = 5
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

type FilaClub = {
  id: string
  email: string
  nombre: string
  tipo: string
  plan?: string | null
  plan_hasta?: string | null
  cumple?: string | null
  /** Alta en el Club: de acá sale el día en que se renuevan los cupos. */
  created_at?: string | null
}

// --- Mercado Pago ---------------------------------------------------------------

function tokenMp(): string | null {
  const t = process.env.MP_ACCESS_TOKEN?.trim()
  return t && t.length >= 20 ? t : null
}

export function cobroDisponible(): boolean {
  return tokenMp() !== null
}

async function mp<T>(ruta: string, metodo: 'GET' | 'POST' | 'PUT' = 'GET', body?: unknown): Promise<T> {
  const token = tokenMp()
  if (!token) throw new ErrorEgresados('El cobro con tarjeta todavía no está habilitado.', 503, 'no_disponible')
  const res = await fetch(`${API_MP}${ruta}`, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  })
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!res.ok) {
    const msg = String(json?.message ?? json?.error ?? res.status)
    console.error(`[club] MP ${metodo} ${ruta.split('?')[0]}: ${res.status} ${msg}`)
    if (res.status === 404) throw new ErrorEgresados('No existe en Mercado Pago.', 404, 'mp_no_existe')
    if (/payer.*email|cannot operate between|different countries|test user/i.test(msg)) {
      throw new ErrorEgresados('Mercado Pago no aceptó ese email. Usá el email de tu cuenta de Mercado Pago.', 400, 'mp_email')
    }
    throw new ErrorEgresados('Mercado Pago no respondió bien. Probá de nuevo en un ratito.', 502, 'mp_error')
  }
  return json as T
}

type PreapprovalMp = {
  id: string
  status: 'pending' | 'authorized' | 'paused' | 'cancelled'
  external_reference?: string | null
  payer_email?: string | null
  init_point?: string
  next_payment_date?: string | null
  auto_recurring?: { transaction_amount?: number }
  summarized?: { charged_quantity?: number | null; last_charged_date?: string | null; last_charged_amount?: number | null } | null
}

// --- Planes ------------------------------------------------------------------------

function aPlan(r: Record<string, unknown>): PlanClub {
  return {
    id: r.id as PlanId,
    nombre: String(r.nombre),
    lema: String(r.lema ?? ''),
    precio: Number(r.precio ?? 0),
    cafes_mes: Number(r.cafes_mes ?? 0),
    cafes_dia: Number(r.cafes_dia ?? 0),
    cafe_detalle: String(r.cafe_detalle ?? ''),
    cupo: Number(r.cupo ?? 0),
    cuarto_mes: Number(r.cuarto_mes ?? 0),
    cuarto_detalle: String(r.cuarto_detalle ?? ''),
    box_mes: Number(r.box_mes ?? 0),
    descuento_cuarto: Number(r.descuento_cuarto ?? 0),
    descuento_salon: Number(r.descuento_salon ?? 0),
    descuento_llevar: r.descuento_llevar === true,
    descuento_efectivo: r.descuento_efectivo === true,
    descuento_cuarto_efectivo: r.descuento_cuarto_efectivo === true,
    extras: (r.extras as string[] | null) ?? [],
    cumple: String(r.cumple ?? ''),
    regalo: String(r.regalo ?? ''),
    regalo_mes: Number(r.regalo_mes ?? 0),
    orden: Number(r.orden ?? 0),
    activo: r.activo !== false,
  }
}

export async function leerPlanes(admin: TiendaDb = db(), soloActivos = false): Promise<PlanClub[]> {
  const { data, error } = await admin.from('club_planes').select('*').order('orden')
  if (error) throw error
  const planes = ((data ?? []) as Record<string, unknown>[]).map(aPlan)
  // Socios fundadores: cuántos lugares quedan en los planes con cupo.
  if (planes.some((p) => p.cupo > 0)) {
    const { data: subs } = await admin.from('club_suscripciones').select('plan').in('estado', ['activa', 'pausada'])
    const ocupados = (id: string) => ((subs ?? []) as { plan: string }[]).filter((s) => s.plan === id).length
    for (const p of planes) p.quedan = p.cupo > 0 ? Math.max(0, p.cupo - ocupados(p.id)) : null
  }
  return soloActivos ? planes.filter((p) => p.activo) : planes
}

/** Texto de los descuentos para mostrar (libreta y caja). */
export function descuentosDe(p: PlanClub): string[] {
  const d: string[] = []
  if (p.descuento_salon > 0) d.push(`${p.descuento_salon}% en el salón${p.descuento_llevar ? ' y para llevar' : ''}${p.descuento_efectivo ? ', pagando en efectivo' : ''}`)
  if (p.descuento_cuarto > 0) d.push(`${p.descuento_cuarto}% en cuartos de café para llevar${p.descuento_cuarto_efectivo ? ', pagando en efectivo' : ''}`)
  return d
}

// --- Beneficios del mes ------------------------------------------------------------

function inicioMesAr(): string {
  return `${hoyAr().slice(0, 8)}01T03:00:00.000Z`
}

/** Último día del mes (mes 1-12). */
function ultimoDia(anio: number, mes: number): number {
  return new Date(Date.UTC(anio, mes, 0)).getUTCDate()
}

function fechaDe(anio: number, mes: number, dia: number): string {
  // mes puede salir de rango (0 o 13): Date lo acomoda al año correcto
  const d = new Date(Date.UTC(anio, mes - 1, 1))
  const a = d.getUTCFullYear()
  const m = d.getUTCMonth() + 1
  return `${a}-${String(m).padStart(2, '0')}-${String(Math.min(dia, ultimoDia(a, m))).padStart(2, '0')}`
}

/**
 * Mes de socio en curso: desde (inclusive) y renueva (el día en que empieza el próximo),
 * en AAAA-MM-DD argentino. Sin fecha de alta, cae al mes calendario.
 */
export function cicloDe(alta: string | null | undefined, hoy = hoyAr()): { desde: string; renueva: string } {
  const altaAr = alta ? new Date(new Date(alta).getTime() - 3 * 3600_000).toISOString().slice(0, 10) : null
  const diaAlta = altaAr ? Number(altaAr.slice(8, 10)) : 1
  const anio = Number(hoy.slice(0, 4))
  const mes = Number(hoy.slice(5, 7))
  const esteMes = fechaDe(anio, mes, diaAlta)
  const desde = hoy >= esteMes ? esteMes : fechaDe(anio, mes - 1, diaAlta)
  const dm = Number(desde.slice(5, 7))
  const renueva = fechaDe(Number(desde.slice(0, 4)), dm + 1, diaAlta)
  return { desde, renueva }
}

const ddmm = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}`

function inicioDiaAr(): string {
  return `${hoyAr()}T03:00:00.000Z`
}

function cupo(incluidos: number, usados: number): Cupo {
  return { incluidos, usados: Math.min(usados, Math.max(incluidos, usados)), quedan: Math.max(0, incluidos - usados) }
}

async function suscripcionVigente(egresadoId: string, admin: TiendaDb): Promise<SuscripcionClub | null> {
  const { data } = await admin
    .from('club_suscripciones')
    .select('id, plan, monto, estado, proximo_cobro, ultimo_cobro')
    .eq('egresado_id', egresadoId)
    .in('estado', ['activa', 'pausada', 'pendiente'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const s = data as Record<string, unknown> | null
  if (!s) return null
  const { data: ultimo } = await admin
    .from('club_pagos')
    .select('estado')
    .eq('suscripcion_id', s.id as string)
    .order('fecha', { ascending: false })
    .limit(1)
    .maybeSingle()
  return {
    cobro_fallido: cobroFallido((ultimo as { estado?: string } | null)?.estado),
    id: s.id as string,
    plan: s.plan as PlanId,
    monto: Number(s.monto),
    estado: s.estado as SuscripcionClub['estado'],
    proximo_cobro: (s.proximo_cobro as string | null) ?? null,
    ultimo_cobro: (s.ultimo_cobro as string | null) ?? null,
  }
}

/** Plan que corresponde hoy (si venció lo pagado, Gratis). */
export function planEfectivo(e: Pick<FilaClub, 'plan' | 'plan_hasta'>): PlanId {
  const p = (e.plan ?? 'gratis') as PlanId
  if (p === 'gratis') return p
  if (e.plan_hasta && e.plan_hasta < hoyAr()) return 'gratis'
  return p
}

export async function beneficiosDe(e: FilaClub, admin: TiendaDb = db()): Promise<BeneficiosClub | null> {
  if (e.tipo !== 'egresado') return null
  try {
    const planes = await leerPlanes(admin)
    const id = planEfectivo(e)
    const plan = planes.find((p) => p.id === id) ?? planes.find((p) => p.id === 'gratis')
    if (!plan) return null
    let alta = e.created_at ?? null
    if (!alta) {
      const { data: f } = await admin.from('egresados').select('created_at').eq('id', e.id).maybeSingle()
      alta = (f as { created_at?: string } | null)?.created_at ?? null
    }
    const ciclo = cicloDe(alta)
    const [mes, unicos, sus, cobros, dni] = await Promise.all([
      admin.from('egresados_canjes').select('tipo, created_at').eq('egresado_id', e.id).eq('anulado', false).gte('created_at', `${ciclo.desde}T03:00:00.000Z`).in('tipo', ['cafe', 'cuarto', 'box']),
      admin.from('egresados_canjes').select('tipo, created_at').eq('egresado_id', e.id).eq('anulado', false).in('tipo', ['bienvenida', 'cumple', 'regalo']),
      suscripcionVigente(e.id, admin),
      admin.from('club_suscripciones').select('cobros').eq('egresado_id', e.id).eq('plan', id),
      dniDe(e.id, admin).catch(() => null),
    ])
    const delMes = (mes.data ?? []) as { tipo: string; created_at: string }[]
    const usados = (t: string) => delMes.filter((c) => c.tipo === t).length
    const porDia = plan.cafes_dia > 0
    const cafesHoy = delMes.filter((c) => c.tipo === 'cafe' && c.created_at >= inicioDiaAr()).length
    const incluyeCafe = porDia || plan.cafes_mes > 0
    const una = ((unicos.data ?? []) as { tipo: string; created_at: string }[])
    const cumpleUsado = una.some((c) => c.tipo === 'cumple' && Date.now() - new Date(c.created_at).getTime() < 300 * 86400_000)
    const enFecha = cumpleEnRango(e.cumple ?? null)
    const totalCobros = ((cobros.data ?? []) as { cobros: number }[]).reduce((a, s) => a + Number(s.cobros ?? 0), 0)
    const entregado = una.some((c) => c.tipo === 'regalo')
    return {
      plan,
      plan_hasta: id === 'gratis' ? null : (e.plan_hasta ?? null),
      mes: MESES[Number(hoyAr().slice(5, 7)) - 1],
      ciclo: { desde: ciclo.desde, renueva: ciclo.renueva, renueva_texto: ddmm(ciclo.renueva) },
      // El café de bienvenida queda solo para planes sin café propio.
      bienvenida: !incluyeCafe && !una.some((c) => c.tipo === 'bienvenida'),
      cafes: porDia ? cupo(plan.cafes_dia, cafesHoy) : cupo(plan.cafes_mes, usados('cafe')),
      cafes_por: porDia ? 'dia' : 'mes',
      cafes_del_mes: usados('cafe'),
      cuarto: cupo(plan.cuarto_mes, usados('cuarto')),
      box: cupo(plan.box_mes, usados('box')),
      descuentos: descuentosDe(plan),
      extras: plan.extras,
      suscripcion: sus,
      cobro_disponible: cobroDisponible(),
      dni_cargado: !!dni,
      cumple: {
        regalo: plan.cumple,
        fecha: e.cumple ? `${e.cumple.slice(8, 10)}/${e.cumple.slice(5, 7)}` : null,
        disponible: !!plan.cumple && enFecha && !cumpleUsado,
        usado: cumpleUsado,
      },
      regalo:
        plan.regalo && plan.regalo_mes > 0
          ? { texto: plan.regalo, desde_cobro: plan.regalo_mes, cobros: totalCobros, disponible: !entregado && totalCobros >= plan.regalo_mes, entregado }
          : null,
    }
  } catch (err) {
    // Sin la migración del Club la libreta sigue andando.
    console.error('[club] beneficios:', err instanceof Error ? err.message : err)
    return null
  }
}

/** ¿Hoy está entre 3 días antes y 7 después del cumpleaños? (solo día y mes) */
export function cumpleEnRango(cumple: string | null, hoy = hoyAr()): boolean {
  if (!cumple || !/^\d{4}-\d{2}-\d{2}$/.test(cumple)) return false
  const anio = Number(hoy.slice(0, 4))
  const h = new Date(`${hoy}T12:00:00Z`).getTime()
  return [anio - 1, anio, anio + 1].some((a) => {
    const d = (new Date(`${a}-${cumple.slice(5)}T12:00:00Z`).getTime() - h) / 86400_000
    return d <= 3 && d >= -7
  })
}

/** Antes de registrar un consumo de un egresado: ¿le queda ese beneficio? */
export async function validarCanjeClub(e: FilaClub, tipo: TipoCanje, admin: TiendaDb = db()): Promise<void> {
  if (e.tipo !== 'egresado') {
    if (['bienvenida', 'cuarto', 'box', 'cumple', 'regalo'].includes(tipo)) throw new ErrorEgresados('Ese beneficio es del Club de egresados.', 409, 'no_disponible')
    return
  }
  if (tipo === 'carta' || tipo === 'menu') throw new ErrorEgresados('Los platos son beneficio de los abanderados.', 409, 'no_disponible')
  if (!['bienvenida', 'cafe', 'cuarto', 'box', 'cumple', 'regalo'].includes(tipo)) return
  const b = await beneficiosDe(e, admin)
  if (!b) throw new ErrorEgresados('No pudimos leer su plan. Probá de nuevo.', 503, 'no_disponible')
  const nombre = `${b.plan.nombre}`
  if (tipo === 'cumple' && !b.cumple.disponible) {
    throw new ErrorEgresados(
      b.cumple.usado ? 'Ya usó su regalo de cumpleaños este año.' : b.cumple.fecha ? 'El regalo vale del 3 días antes al 7 después del cumple.' : 'No tiene cargado el cumpleaños.',
      409,
      'no_disponible',
    )
  }
  if (tipo === 'regalo' && !b.regalo?.disponible) {
    throw new ErrorEgresados(
      !b.regalo ? 'Su plan no tiene regalo.' : b.regalo.entregado ? 'Ya retiró su regalo.' : `El regalo se entrega desde el cobro ${b.regalo.desde_cobro} (lleva ${b.regalo.cobros}).`,
      409,
      'no_disponible',
    )
  }
  if (tipo === 'bienvenida' && !b.bienvenida) throw new ErrorEgresados('Ya usó su café de bienvenida.', 409, 'no_disponible')
  if (tipo === 'cafe' && b.cafes.quedan <= 0) {
    const ya = b.cafes_por === 'dia'
      ? 'Ya tomó su café de hoy. Mañana tiene otro.'
      : `${b.cafes.incluidos === 1 ? 'Ya usó su café del mes' : `Ya usó los ${b.cafes.incluidos} cafés del mes`}. Se renueva el ${b.ciclo.renueva_texto}.`
    throw new ErrorEgresados(b.cafes.incluidos ? ya : `Su plan ${nombre} no incluye cafés.`, 409, 'no_disponible')
  }
  if (tipo === 'cuarto' && b.cuarto.quedan <= 0) {
    throw new ErrorEgresados(b.cuarto.incluidos ? `Ya retiró su 1/4 de café del mes. Se renueva el ${b.ciclo.renueva_texto}.` : `Su plan ${nombre} no incluye el 1/4 de café.`, 409, 'no_disponible')
  }
  if (tipo === 'box' && b.box.quedan <= 0) {
    throw new ErrorEgresados(b.box.incluidos ? `Ya retiró su box dulce del mes. Se renueva el ${b.ciclo.renueva_texto}.` : `Su plan ${nombre} no incluye el box dulce.`, 409, 'no_disponible')
  }
}

// --- Alta gratis desde la web ---------------------------------------------------------

/**
 * Suma a alguien al Club (plan Gratis) desde la web. Queda "invitado" hasta que
 * entra con el código del email. Si el email ya existe, no lo avisa (devuelve null).
 */
export function leerCumple(v: unknown): string | null {
  const t = String(v ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null
  const d = new Date(`${t}T12:00:00Z`)
  if (Number.isNaN(d.getTime()) || t < '1920-01-01' || t > hoyAr()) return null
  return t
}

export async function guardarCumple(e: FilaClub, v: unknown, admin: TiendaDb = db()) {
  const cumple = leerCumple(v)
  if (!cumple) throw new ErrorEgresados('Elegí una fecha válida.')
  if (e.cumple) throw new ErrorEgresados('Tu cumpleaños ya está cargado. Si hay un error, avisanos en la caja.', 409)
  const { error } = await admin.from('egresados').update({ cumple, updated_at: new Date().toISOString() }).eq('id', e.id)
  if (error) throw error
}

/** DNI argentino: solo números, 7 u 8 dígitos (acepta puntos y espacios). */
export function leerDni(v: unknown): string | null {
  const t = String(v ?? '').replace(/[.\s-]/g, '')
  return /^\d{7,8}$/.test(t) && !/^0+$/.test(t) ? t : null
}

async function dniDe(id: string, admin: TiendaDb): Promise<string | null> {
  const { data } = await admin.from('egresados').select('dni').eq('id', id).maybeSingle()
  return ((data as { dni?: string | null } | null)?.dni ?? null) || null
}

async function dniLibre(dni: string, admin: TiendaDb, salvo?: string) {
  let q = admin.from('egresados').select('id').eq('dni', dni).neq('estado', 'baja').limit(1)
  if (salvo) q = q.neq('id', salvo)
  const { data, error } = await q
  if (error) throw error
  if ((data ?? []).length) throw new ErrorEgresados('Ese DNI ya está en el Club. Entrá con tu email o avisanos en la caja.', 409, 'ya_existe')
}

/** Socios anteriores al DNI obligatorio: lo cargan una vez desde la libreta. */
export async function guardarDni(e: FilaClub, v: unknown, admin: TiendaDb = db()) {
  const dni = leerDni(v)
  if (!dni) throw new ErrorEgresados('Escribí tu DNI, solo números.')
  if (await dniDe(e.id, admin)) throw new ErrorEgresados('Tu DNI ya está cargado. Si hay un error, avisanos en la caja.', 409)
  await dniLibre(dni, admin, e.id)
  const { error } = await admin.from('egresados').update({ dni, updated_at: new Date().toISOString() }).eq('id', e.id)
  if (error) {
    if ((error as { code?: string }).code === '23505') throw new ErrorEgresados('Ese DNI ya está en el Club.', 409, 'ya_existe')
    throw error
  }
}

export async function altaClub(d: { nombre: unknown; email: unknown; telefono: unknown; acepta: unknown; cumple?: unknown; dni?: unknown }, admin: TiendaDb = db()) {
  const nombre = String(d.nombre ?? '').trim().replace(/\s+/g, ' ').slice(0, 120)
  const email = String(d.email ?? '').trim().toLowerCase().slice(0, 160)
  const telefono = String(d.telefono ?? '').replace(/[^\d+]/g, '').slice(0, 20)
  if (nombre.length < 3 || !nombre.includes(' ')) throw new ErrorEgresados('Escribí tu nombre y apellido.')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ErrorEgresados('Revisá el email.')
  if (telefono.replace(/\D/g, '').length < 8) throw new ErrorEgresados('Escribí tu celular con característica (ej. 381 555 1234).')
  const dni = leerDni(d.dni)
  if (!dni) throw new ErrorEgresados('Escribí tu DNI, solo números.')
  if (d.acepta !== true) throw new ErrorEgresados('Tenés que aceptar los términos del Club.')

  const { data: ya } = await admin.from('egresados').select('id').eq('email', email).maybeSingle()
  if (ya) return null
  // Un café de bienvenida por persona: el celular tampoco se puede repetir.
  const { data: mismoTel } = await admin.from('egresados').select('id').eq('telefono', telefono).neq('estado', 'baja').limit(1)
  if ((mismoTel ?? []).length) throw new ErrorEgresados('Ese celular ya está en el Club. Entrá con tu email.', 409, 'ya_existe')
  // La cuenta queda asociada a una persona: un DNI, una cuenta.
  await dniLibre(dni, admin)

  const { data, error } = await admin
    .from('egresados')
    .insert({ nombre, email, telefono, dni, tipo: 'egresado', plan: 'gratis', origen: 'web', terminos_at: new Date().toISOString(), cumple: leerCumple(d.cumple) })
    .select('id')
    .single()
  if (error) {
    if ((error as { code?: string }).code === '23505') {
      if (/dni/i.test((error as { message?: string }).message ?? '')) throw new ErrorEgresados('Ese DNI ya está en el Club. Entrá con tu email.', 409, 'ya_existe')
      return null
    }
    throw error
  }
  return (data as { id: string }).id
}

// --- Suscripción con Mercado Pago -------------------------------------------------------

export async function suscribir(e: FilaClub, planId: unknown, payerEmail: unknown, admin: TiendaDb = db()): Promise<{ url: string }> {
  if (e.tipo !== 'egresado') throw new ErrorEgresados('Los planes son para egresados.', 409)
  const planes = await leerPlanes(admin, true)
  const plan = planes.find((p) => p.id === planId && p.id !== 'gratis')
  if (!plan || plan.precio <= 0) throw new ErrorEgresados('Elegí un plan.')
  if (plan.quedan === 0) {
    throw new ErrorEgresados(`Se completaron los lugares de socios fundadores de ${plan.nombre}. Te avisamos por email cuando abramos más.`, 409, 'cupo_lleno')
  }
  if (!(await dniDe(e.id, admin))) throw new ErrorEgresados('Cargá tu DNI antes de pagar.', 409, 'falta_dni')
  const email = String(payerEmail ?? e.email).trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ErrorEgresados('Revisá el email de Mercado Pago.')

  const pre = await mp<PreapprovalMp>('/preapproval', 'POST', {
    reason: `Club LVE · Plan ${plan.nombre}`,
    external_reference: `club:${e.id}:${plan.id}`,
    payer_email: email,
    back_url: `${SITIO_WEB}/libreta?club=listo`,
    auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: plan.precio, currency_id: 'ARS' },
    status: 'pending',
  })
  if (!pre.init_point) throw new ErrorEgresados('Mercado Pago no devolvió el link de pago.', 502, 'mp_error')
  const { error } = await admin.from('club_suscripciones').insert({
    egresado_id: e.id,
    plan: plan.id,
    monto: plan.precio,
    mp_preapproval_id: pre.id,
    estado: 'pendiente',
    payer_email: email,
    fundador: plan.cupo > 0,
  })
  if (error) throw error
  return { url: pre.init_point }
}

const ESTADO: Record<PreapprovalMp['status'], SuscripcionClub['estado']> = {
  pending: 'pendiente',
  authorized: 'activa',
  paused: 'pausada',
  cancelled: 'cancelada',
}

function sumarDias(iso: string, dias: number): string {
  return new Date(new Date(iso).getTime() + dias * 86400_000 - 3 * 3600_000).toISOString().slice(0, 10)
}

/** Lee la suscripción en MP y deja al día la fila y el plan de la persona. */
export async function sincronizar(preapprovalId: string, admin: TiendaDb = db()): Promise<SuscripcionClub['estado'] | null> {
  if (!/^[\w-]{6,80}$/.test(preapprovalId)) return null
  const pre = await mp<PreapprovalMp>(`/preapproval/${encodeURIComponent(preapprovalId)}`)
  const ref = /^club:([0-9a-f-]{36}):(premium|gold)$/.exec(pre.external_reference ?? '')
  if (!ref) return null
  const [, egresadoId, plan] = ref
  const estado = ESTADO[pre.status] ?? 'pendiente'
  const cobros = Number(pre.summarized?.charged_quantity ?? 0)
  const ultimo = pre.summarized?.last_charged_date ?? null

  await admin.from('club_suscripciones').upsert(
    {
      egresado_id: egresadoId,
      plan,
      monto: Number(pre.auto_recurring?.transaction_amount ?? 0),
      mp_preapproval_id: pre.id,
      estado,
      payer_email: pre.payer_email ?? null,
      proximo_cobro: pre.next_payment_date ?? null,
      ultimo_cobro: ultimo,
      cobros,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'mp_preapproval_id' },
  )

  const { data: fila } = await admin.from('egresados').select('id, plan, plan_hasta').eq('id', egresadoId).maybeSingle()
  const actual = fila as { id: string; plan: string; plan_hasta: string | null } | null
  if (!actual) return estado

  if (estado === 'activa') {
    // Pago al día hasta el próximo cobro (+ gracia). Sin fecha de MP: un mes desde hoy.
    const base = pre.next_payment_date ?? new Date(Date.now() + 31 * 86400_000).toISOString()
    const hasta = sumarDias(base, GRACIA_DIAS)
    const nuevo = !actual.plan_hasta || actual.plan_hasta < hasta || actual.plan !== plan
    if (nuevo) {
      const subio = actual.plan !== plan
      await admin.from('egresados').update({ plan, plan_hasta: hasta, updated_at: new Date().toISOString() }).eq('id', egresadoId)
      if (subio) {
        // Si tenía otra suscripción activa (cambió de plan), se cancela la vieja en MP.
        const { data: viejas } = await admin
          .from('club_suscripciones')
          .select('mp_preapproval_id')
          .eq('egresado_id', egresadoId)
          .in('estado', ['activa', 'pausada'])
          .neq('mp_preapproval_id', pre.id)
        for (const v of (viejas ?? []) as { mp_preapproval_id: string | null }[]) {
          if (v.mp_preapproval_id) await cancelarEnMp(v.mp_preapproval_id, admin).catch(() => null)
        }
        const planes = await leerPlanes(admin)
        const p = planes.find((x) => x.id === plan)
        void import('./push')
          .then((m) =>
            m.avisar(egresadoId, {
              titulo: `¡Bienvenido a ${p?.nombre ?? 'tu nuevo plan'}! 🎉`,
              cuerpo: 'Tu plan ya está activo. Mostrá tu QR en la caja para usar tus beneficios.',
            }, admin),
          )
          .catch(() => {})
      }
    }
  }
  // Pausada o cancelada: no se toca; el plan dura hasta plan_hasta y después vuelve a Gratis.
  return estado
}

async function cancelarEnMp(preapprovalId: string, admin: TiendaDb) {
  await mp(`/preapproval/${encodeURIComponent(preapprovalId)}`, 'PUT', { status: 'cancelled' })
  await admin.from('club_suscripciones').update({ estado: 'cancelada', updated_at: new Date().toISOString() }).eq('mp_preapproval_id', preapprovalId)
}

/**
 * La persona da de baja la suscripción (botón de baja, Res. 316/2018): no se le cobra más y
 * recibe un número de gestión por email. Dentro de los 10 días corridos desde la contratación
 * es arrepentimiento (art. 34, Ley 24.240): se le devuelve todo y el plan termina hoy.
 */
export async function cancelar(e: FilaClub, motivo: unknown = null, admin: TiendaDb = db()): Promise<{ numero: string; arrepentimiento: boolean; hasta: string | null }> {
  const { data } = await admin
    .from('club_suscripciones')
    .select('mp_preapproval_id, plan, created_at, estado')
    .eq('egresado_id', e.id)
    .in('estado', ['activa', 'pausada', 'pendiente'])
  const lista = ((data ?? []) as { mp_preapproval_id: string | null; plan: string; created_at: string; estado: string }[]).filter((s) => s.mp_preapproval_id)
  if (!lista.length) throw new ErrorEgresados('No tenés una suscripción activa.', 409)
  for (const s of lista) await cancelarEnMp(s.mp_preapproval_id as string, admin)

  const { count: anteriores } = await admin.from('club_suscripciones').select('id', { count: 'exact', head: true }).eq('egresado_id', e.id).eq('estado', 'cancelada')
  const primera = lista.reduce((a, s) => (s.created_at < a.created_at ? s : a))
  const arrepentimiento =
    (anteriores ?? 0) <= lista.length && Date.now() - new Date(primera.created_at).getTime() <= 10 * 86400_000 && lista.some((s) => s.estado !== 'pendiente')
  const numero = `B-${hoyAr().replace(/-/g, '').slice(2)}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`
  const plan = (await leerPlanes(admin)).find((p) => p.id === primera.plan)?.nombre ?? primera.plan
  await admin.from('club_bajas').insert({
    numero,
    egresado_id: e.id,
    plan: primera.plan,
    arrepentimiento,
    motivo: typeof motivo === 'string' ? motivo.trim().slice(0, 300) || null : null,
  })
  let hasta = e.plan_hasta ?? null
  if (arrepentimiento) {
    await admin.from('egresados').update({ plan: 'gratis', plan_hasta: null, updated_at: new Date().toISOString() }).eq('id', e.id)
    hasta = null
  }
  void import('./emails').then((m) => m.mandarBajaClub({ email: e.email, nombre: e.nombre, numero, plan, hasta, arrepentimiento })).catch(() => {})
  void import('@/lib/push/send')
    .then((m) =>
      m.sendPushToRoles(['socio'], {
        title: arrepentimiento ? 'Club: arrepentimiento, hay que reintegrar' : 'Club: baja de suscripción',
        body: `${e.nombre} dio de baja ${plan} (${numero}).${arrepentimiento ? ' Devolvé el cobro desde Mercado Pago.' : ''}`,
        url: '/egresados',
      }),
    )
    .catch(() => {})
  return { numero, arrepentimiento, hasta }
}

/** Al volver de Mercado Pago (o desde la libreta): pone al día las suscripciones de la persona. */
export async function sincronizarDe(egresadoId: string, admin: TiendaDb = db()) {
  if (!cobroDisponible()) return
  const { data } = await admin
    .from('club_suscripciones')
    .select('mp_preapproval_id')
    .eq('egresado_id', egresadoId)
    .in('estado', ['pendiente', 'activa', 'pausada'])
    .gte('updated_at', new Date(Date.now() - 400 * 86400_000).toISOString())
  for (const s of (data ?? []) as { mp_preapproval_id: string | null }[]) {
    if (s.mp_preapproval_id) await sincronizar(s.mp_preapproval_id, admin).catch(() => null)
  }
}

/** Estados de Mercado Pago que significan que la cuota no se pudo cobrar. */
function cobroFallido(estado: string | null | undefined): boolean {
  return estado === 'rejected' || estado === 'recycling'
}

/** Aviso de Mercado Pago (webhook). Devuelve true si era del Club. */
export async function procesarAvisoMp(tipo: string, dataId: string, admin: TiendaDb = db()): Promise<boolean> {
  if (tipo === 'subscription_preapproval' || tipo === 'preapproval') {
    await sincronizar(dataId, admin)
    return true
  }
  if (tipo === 'subscription_authorized_payment' || tipo === 'authorized_payment') {
    const cobro = await mp<{ id: number | string; preapproval_id?: string; transaction_amount?: number; status?: string; date_created?: string }>(
      `/authorized_payments/${encodeURIComponent(dataId)}`,
    )
    if (cobro.preapproval_id) {
      await sincronizar(cobro.preapproval_id, admin)
      const { data: s } = await admin.from('club_suscripciones').select('id, egresado_id').eq('mp_preapproval_id', cobro.preapproval_id).maybeSingle()
      const sus = s as { id: string; egresado_id: string } | null
      const estado = String(cobro.status ?? 'desconocido')
      const { data: previo } = await admin.from('club_pagos').select('estado').eq('id', String(cobro.id)).maybeSingle()
      const yaAvisado = cobroFallido((previo as { estado?: string } | null)?.estado)
      await admin.from('club_pagos').upsert({
        id: String(cobro.id),
        suscripcion_id: sus?.id ?? null,
        egresado_id: sus?.egresado_id ?? null,
        monto: Number(cobro.transaction_amount ?? 0),
        estado,
        fecha: cobro.date_created ?? new Date().toISOString(),
      })
      if (sus?.egresado_id && cobroFallido(estado) && !yaAvisado) await avisarCobroFallido(sus.egresado_id, admin)
    }
    return true
  }
  return false
}

/** Push y mail al socio cuando Mercado Pago no pudo cobrar la cuota. Mejor esfuerzo. */
async function avisarCobroFallido(egresadoId: string, admin: TiendaDb) {
  const { data } = await admin.from('egresados').select('email, nombre, plan, plan_hasta').eq('id', egresadoId).maybeSingle()
  const e = data as { email: string | null; nombre: string; plan: string; plan_hasta: string | null } | null
  if (!e) return
  const plan = (await leerPlanes(admin)).find((p) => p.id === e.plan)?.nombre ?? e.plan
  void import('./push')
    .then((m) =>
      m.avisar(egresadoId, {
        titulo: 'No pudimos cobrar tu cuota',
        cuerpo: `Actualizá la tarjeta en Mercado Pago para no perder los beneficios de ${plan}.`,
        url: `${SITIO_WEB}/libreta#tu-plan`,
      }, admin),
    )
    .catch(() => {})
  if (e.email) {
    const email = e.email
    void import('./emails').then((m) => m.mandarCobroFallido({ email, nombre: e.nombre, plan, hasta: e.plan_hasta })).catch(() => {})
  }
}

/** Diario (pulso): planes vencidos vuelven a Gratis y se repasan las suscripciones. */
export async function mantenimientoClub(admin: TiendaDb = db()): Promise<Record<string, number>> {
  const hoy = hoyAr()
  const { data: vencidos } = await admin
    .from('egresados')
    .update({ plan: 'gratis', plan_hasta: null, updated_at: new Date().toISOString() })
    .neq('plan', 'gratis')
    .lt('plan_hasta', hoy)
    .select('id')
  let repasadas = 0
  if (cobroDisponible()) {
    const { data } = await admin
      .from('club_suscripciones')
      .select('mp_preapproval_id')
      .in('estado', ['pendiente', 'activa', 'pausada'])
      .lt('updated_at', new Date(Date.now() - 20 * 3600_000).toISOString())
      .limit(40)
    for (const s of (data ?? []) as { mp_preapproval_id: string | null }[]) {
      if (s.mp_preapproval_id && (await sincronizar(s.mp_preapproval_id, admin).catch(() => null))) repasadas++
    }
  }
  return { volvieron_a_gratis: (vencidos ?? []).length, repasadas }
}

// --- Panel del equipo -------------------------------------------------------------------

export type PanelClub = {
  planes: PlanClub[]
  socios: { plan: PlanId; cantidad: number }[]
  suscripciones: {
    id: string
    egresado: string
    email: string
    plan: PlanId
    monto: number
    estado: SuscripcionClub['estado']
    proximo_cobro: string | null
    cobros: number
    created_at: string
  }[]
  ingreso_mensual: number
  cobrado_mes: number
  cobro_disponible: boolean
  sitio: string
  eventos: EventoStaff[]
  bajas: Awaited<ReturnType<typeof bajasStaff>>
}

export async function panelClub(admin: TiendaDb = db()): Promise<PanelClub> {
  const [planes, egr, subs, pagos] = await Promise.all([
    leerPlanes(admin),
    admin.from('egresados').select('plan, plan_hasta').eq('tipo', 'egresado').neq('estado', 'baja'),
    admin
      .from('club_suscripciones')
      .select('id, plan, monto, estado, proximo_cobro, cobros, created_at, egresados(nombre, email)')
      .order('created_at', { ascending: false })
      .limit(300),
    admin.from('club_pagos').select('monto, estado').gte('fecha', inicioMesAr()),
  ])
  const cuenta = new Map<PlanId, number>()
  for (const r of (egr.data ?? []) as FilaClub[]) {
    const p = planEfectivo({ ...r, id: '', email: '', nombre: '', tipo: 'egresado' })
    cuenta.set(p, (cuenta.get(p) ?? 0) + 1)
  }
  const suscripciones = ((subs.data ?? []) as Record<string, unknown>[]).map((s) => {
    const e = s.egresados as { nombre: string; email: string } | null
    return {
      id: s.id as string,
      egresado: e?.nombre ?? '—',
      email: e?.email ?? '',
      plan: s.plan as PlanId,
      monto: Number(s.monto),
      estado: s.estado as SuscripcionClub['estado'],
      proximo_cobro: (s.proximo_cobro as string | null) ?? null,
      cobros: Number(s.cobros ?? 0),
      created_at: s.created_at as string,
    }
  })
  return {
    planes,
    socios: planes.map((p) => ({ plan: p.id, cantidad: cuenta.get(p.id) ?? 0 })),
    suscripciones,
    ingreso_mensual: suscripciones.filter((s) => s.estado === 'activa').reduce((a, s) => a + s.monto, 0),
    cobrado_mes: ((pagos.data ?? []) as { monto: number; estado: string }[])
      .filter((p) => p.estado === 'processed' || p.estado === 'approved')
      .reduce((a, p) => a + Number(p.monto), 0),
    cobro_disponible: cobroDisponible(),
    sitio: SITIO_WEB,
    eventos: await eventosStaff(admin).catch(() => []),
    bajas: await bajasStaff(admin).catch(() => []),
  }
}

export async function guardarPlan(b: Record<string, unknown>, admin: TiendaDb = db()) {
  const id = String(b.id)
  if (!['gratis', 'premium', 'gold'].includes(id)) throw new ErrorEgresados('Plan inválido.')
  const n = (v: unknown, max: number) => {
    const x = Math.round(Number(v))
    return Number.isFinite(x) ? Math.min(max, Math.max(0, x)) : undefined
  }
  const t = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined)
  const extras = Array.isArray(b.extras)
    ? (b.extras as unknown[]).map((x) => String(x).trim().slice(0, 80)).filter(Boolean).slice(0, 8)
    : undefined
  const cambios = {
    nombre: t(b.nombre, 40),
    lema: t(b.lema, 140),
    precio: id === 'gratis' ? 0 : n(b.precio, 2_000_000),
    cafes_mes: n(b.cafes_mes, 60),
    cafes_dia: n(b.cafes_dia, 5),
    cafe_detalle: t(b.cafe_detalle, 120),
    cupo: n(b.cupo, 100_000),
    cuarto_mes: n(b.cuarto_mes, 10),
    cuarto_detalle: t(b.cuarto_detalle, 80),
    box_mes: n(b.box_mes, 10),
    descuento_cuarto: n(b.descuento_cuarto, 90),
    descuento_salon: n(b.descuento_salon, 90),
    descuento_llevar: typeof b.descuento_llevar === 'boolean' ? b.descuento_llevar : undefined,
    descuento_efectivo: typeof b.descuento_efectivo === 'boolean' ? b.descuento_efectivo : undefined,
    descuento_cuarto_efectivo: typeof b.descuento_cuarto_efectivo === 'boolean' ? b.descuento_cuarto_efectivo : undefined,
    extras,
    cumple: t(b.cumple, 80),
    regalo: t(b.regalo, 80),
    regalo_mes: n(b.regalo_mes, 24),
    activo: id === 'gratis' ? true : typeof b.activo === 'boolean' ? b.activo : undefined,
    updated_at: new Date().toISOString(),
  }
  if (cambios.nombre === '') throw new ErrorEgresados('El plan necesita un nombre.')
  const { error } = await admin.from('club_planes').update(cambios).eq('id', id)
  if (error) throw error
}

// --- Escuela de Baristas y eventos ----------------------------------------------------

function precioPara(ev: Record<string, unknown>, plan: PlanId): number {
  return Number(plan === 'gold' ? ev.precio_gold : plan === 'premium' ? ev.precio_premium : ev.precio) || 0
}

/** Próximos cursos y eventos, con el precio según el plan de la persona. */
export async function eventosPara(e: FilaClub | null, admin: TiendaDb = db()): Promise<EventoClub[]> {
  const { data, error } = await admin
    .from('club_eventos')
    .select('*, club_inscripciones(egresado_id)')
    .eq('publicado', true)
    .gte('fecha', new Date(Date.now() - 2 * 3600_000).toISOString())
    .order('fecha')
    .limit(20)
  if (error) throw error
  const plan = e ? planEfectivo(e) : 'gratis'
  return ((data ?? []) as Record<string, unknown>[]).map((r) => {
    const ins = (r.club_inscripciones as { egresado_id: string }[] | null) ?? []
    return {
      id: r.id as string,
      tipo: r.tipo as EventoClub['tipo'],
      titulo: String(r.titulo),
      descripcion: String(r.descripcion ?? ''),
      fecha: r.fecha as string,
      duracion_min: Number(r.duracion_min ?? 90),
      sucursal: r.sucursal as EventoClub['sucursal'],
      cupo: Number(r.cupo ?? 0),
      inscriptos: ins.length,
      precio: precioPara(r, plan),
      inscripto: !!e && ins.some((i) => i.egresado_id === e.id),
    }
  })
}

export async function inscribir(e: FilaClub, eventoId: unknown, quiere: boolean, admin: TiendaDb = db()) {
  const id = String(eventoId ?? '')
  const { data: ev } = await admin.from('club_eventos').select('*, club_inscripciones(egresado_id)').eq('id', id).eq('publicado', true).maybeSingle()
  const r = ev as (Record<string, unknown> & { club_inscripciones: { egresado_id: string }[] }) | null
  if (!r) throw new ErrorEgresados('Ese curso ya no está disponible.', 404)
  if (!quiere) {
    await admin.from('club_inscripciones').delete().eq('evento_id', id).eq('egresado_id', e.id)
    return
  }
  if (new Date(r.fecha as string).getTime() < Date.now()) throw new ErrorEgresados('Ese curso ya empezó.', 409)
  if (r.club_inscripciones.some((i) => i.egresado_id === e.id)) return
  if (r.club_inscripciones.length >= Number(r.cupo)) throw new ErrorEgresados('No quedan lugares. Te avisamos cuando haya otra fecha.', 409)
  const { error } = await admin.from('club_inscripciones').insert({ evento_id: id, egresado_id: e.id, precio: precioPara(r, planEfectivo(e)) })
  if (error && (error as { code?: string }).code !== '23505') throw error
}

export type EventoStaff = EventoClub & {
  precio_gratis: number
  precio_premium: number
  precio_gold: number
  publicado: boolean
  lista: { nombre: string; email: string; telefono: string | null; precio: number }[]
}

export async function eventosStaff(admin: TiendaDb = db()): Promise<EventoStaff[]> {
  const { data, error } = await admin
    .from('club_eventos')
    .select('*, club_inscripciones(precio, egresados(nombre, email, telefono))')
    .gte('fecha', new Date(Date.now() - 7 * 86400_000).toISOString())
    .order('fecha')
  if (error) throw error
  return ((data ?? []) as Record<string, unknown>[]).map((r) => {
    const ins = (r.club_inscripciones as { precio: number; egresados: { nombre: string; email: string; telefono: string | null } | null }[] | null) ?? []
    return {
      id: r.id as string,
      tipo: r.tipo as EventoClub['tipo'],
      titulo: String(r.titulo),
      descripcion: String(r.descripcion ?? ''),
      fecha: r.fecha as string,
      duracion_min: Number(r.duracion_min ?? 90),
      sucursal: r.sucursal as EventoClub['sucursal'],
      cupo: Number(r.cupo ?? 0),
      inscriptos: ins.length,
      precio: Number(r.precio ?? 0),
      inscripto: false,
      precio_gratis: Number(r.precio ?? 0),
      precio_premium: Number(r.precio_premium ?? 0),
      precio_gold: Number(r.precio_gold ?? 0),
      publicado: r.publicado !== false,
      lista: ins.map((i) => ({ nombre: i.egresados?.nombre ?? '—', email: i.egresados?.email ?? '', telefono: i.egresados?.telefono ?? null, precio: Number(i.precio) })),
    }
  })
}

export async function guardarEvento(b: Record<string, unknown>, admin: TiendaDb = db()): Promise<string> {
  const titulo = String(b.titulo ?? '').trim().slice(0, 120)
  const fecha = new Date(String(b.fecha ?? ''))
  if (titulo.length < 3) throw new ErrorEgresados('Escribí el nombre del curso o evento.')
  if (Number.isNaN(fecha.getTime())) throw new ErrorEgresados('Elegí la fecha y la hora.')
  const n = (v: unknown, max: number) => Math.min(max, Math.max(0, Math.round(Number(v) || 0)))
  const fila = {
    tipo: ['curso', 'cata', 'evento'].includes(String(b.tipo)) ? String(b.tipo) : 'curso',
    titulo,
    descripcion: String(b.descripcion ?? '').trim().slice(0, 1000),
    fecha: fecha.toISOString(),
    duracion_min: n(b.duracion_min, 600) || 90,
    sucursal: b.sucursal === '24-de-septiembre' ? '24-de-septiembre' : 'santa-fe',
    cupo: n(b.cupo, 500) || 10,
    precio: n(b.precio_gratis, 5_000_000),
    precio_premium: n(b.precio_premium, 5_000_000),
    precio_gold: n(b.precio_gold, 5_000_000),
    publicado: b.publicado !== false,
  }
  if (typeof b.id === 'string' && b.id) {
    const { error } = await admin.from('club_eventos').update(fila).eq('id', b.id)
    if (error) throw error
    return b.id
  }
  const { data, error } = await admin.from('club_eventos').insert(fila).select('id').single()
  if (error) throw error
  return (data as { id: string }).id
}

/** Aviso push a todo el Club cuando se publica un curso o evento (una sola vez). */
export async function avisarEventoNuevo(id: string, admin: TiendaDb = db()): Promise<number> {
  const { data } = await admin.from('club_eventos').update({ avisado_at: new Date().toISOString() }).eq('id', id).is('avisado_at', null).eq('publicado', true).select('titulo, fecha, tipo')
  const ev = ((data ?? []) as { titulo: string; fecha: string; tipo: string }[])[0]
  if (!ev) return 0
  const cuando = new Date(ev.fecha).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
  const m = await import('./push')
  return m.avisarATodos({ titulo: ev.tipo === 'curso' ? `Escuela de Baristas: ${ev.titulo}` : `Nuevo en LVE: ${ev.titulo}`, cuerpo: `${cuando}. Anotate desde tu libreta, los lugares son pocos.` }, admin)
}

export async function bajasStaff(admin: TiendaDb = db()) {
  const { data } = await admin
    .from('club_bajas')
    .select('numero, plan, arrepentimiento, motivo, reintegrado_at, created_at, egresado_id, egresados(nombre, email, dni)')
    .order('created_at', { ascending: false })
    .limit(100)
  const filas = (data ?? []) as Record<string, unknown>[]
  // En los arrepentimientos, lo que usó en los 10 días: sirve de respaldo para un reclamo.
  const usos = new Map<string, string>()
  await Promise.all(
    filas
      .filter((r) => r.arrepentimiento)
      .map(async (r) => {
        const hasta = r.created_at as string
        const desde = new Date(new Date(hasta).getTime() - 11 * 86400_000).toISOString()
        const { data: c } = await admin
          .from('egresados_canjes')
          .select('tipo')
          .eq('egresado_id', r.egresado_id as string)
          .eq('anulado', false)
          .gte('created_at', desde)
          .lte('created_at', hasta)
          .in('tipo', ['cafe', 'cuarto', 'box', 'regalo', 'cumple'])
        const n: Record<string, number> = {}
        for (const x of (c ?? []) as { tipo: string }[]) n[x.tipo] = (n[x.tipo] ?? 0) + 1
        const nombres: Record<string, [string, string]> = { cafe: ['café', 'cafés'], cuarto: ['1/4 de café', '1/4 de café'], box: ['box', 'box'], regalo: ['regalo', 'regalos'], cumple: ['regalo de cumple', 'regalos de cumple'] }
        usos.set(r.numero as string, Object.entries(n).map(([t, k]) => `${k} ${nombres[t][k === 1 ? 0 : 1]}`).join(', '))
      }),
  )
  return filas.map((r) => {
    const e = r.egresados as { nombre: string; email: string; dni?: string | null } | null
    return {
      numero: r.numero as string,
      nombre: e?.nombre ?? '—',
      email: e?.email ?? '',
      dni: e?.dni ?? null,
      usado: r.arrepentimiento ? usos.get(r.numero as string) || 'nada' : null,
      plan: (r.plan as string | null) ?? '',
      arrepentimiento: !!r.arrepentimiento,
      motivo: (r.motivo as string | null) ?? null,
      reintegrado_at: (r.reintegrado_at as string | null) ?? null,
      created_at: r.created_at as string,
    }
  })
}

// --- Movimientos: cada canje con quién, cuándo, dónde y con qué plan --------------------

export type MovimientoClub = {
  id: string
  fecha: string
  /** Día (AAAA-MM-DD) y hora (0-23) en horario argentino. */
  dia: string
  hora: number
  sucursal: SucursalEgresados
  tipo: TipoCanje
  detalle: string | null
  monto: number
  plan: PlanId | null
  persona: 'abanderado' | 'egresado'
  egresado_id: string
  nombre: string
  dni: string | null
  registrado_por: string
  anulado: boolean
}

export type Conteo = { clave: string; cantidad: number }

export type MovimientosClub = {
  desde: string
  hasta: string
  filas: MovimientoClub[]
  /** Si hay más canjes que los que se devolvieron (tope de filas). */
  recortado: boolean
  resumen: {
    canjes: number
    cafes: number
    personas: number
    valor: number
    por_dia: Conteo[]
    por_hora: Conteo[]
    por_sucursal: Conteo[]
    por_tipo: Conteo[]
    por_plan: Conteo[]
    por_persona: (Conteo & { nombre: string })[]
    por_caja: Conteo[]
  }
}

const TOPE_MOVIMIENTOS = 5000
const ES_CAFE = new Set<TipoCanje>(['cafe', 'bienvenida'])

function contar<T>(filas: T[], clave: (f: T) => string): Conteo[] {
  const m = new Map<string, number>()
  for (const f of filas) m.set(clave(f), (m.get(clave(f)) ?? 0) + 1)
  return [...m.entries()].map(([clave, cantidad]) => ({ clave, cantidad }))
}

/** Canjes entre dos días (horario argentino), con filtros, y sus totales. */
export async function movimientosClub(
  f: { desde?: unknown; hasta?: unknown; sucursal?: unknown; tipo?: unknown; persona?: unknown },
  admin: TiendaDb = db(),
): Promise<MovimientosClub> {
  const esDia = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  const hoy = hoyAr()
  const hasta = esDia(f.hasta) ? f.hasta : hoy
  const desde = esDia(f.desde) && f.desde <= hasta ? f.desde : hasta
  let q = admin
    .from('egresados_canjes')
    .select('id, egresado_id, tipo, detalle, monto, sucursal, registrado_por, anulado, created_at, plan, egresados(nombre, dni, tipo)')
    .gte('created_at', `${desde}T03:00:00.000Z`)
    .lt('created_at', new Date(new Date(`${hasta}T03:00:00.000Z`).getTime() + 86400_000).toISOString())
    .order('created_at', { ascending: false })
    .limit(TOPE_MOVIMIENTOS + 1)
  if (f.sucursal === 'santa-fe' || f.sucursal === '24-de-septiembre') q = q.eq('sucursal', f.sucursal)
  if (typeof f.tipo === 'string' && f.tipo) q = q.eq('tipo', f.tipo)
  const { data, error } = await q
  if (error) throw error
  let filas = ((data ?? []) as Record<string, unknown>[]).map((r): MovimientoClub => {
    const e = r.egresados as { nombre?: string; dni?: string | null; tipo?: string } | null
    // Hora argentina: UTC-3 fijo, sin horario de verano.
    const local = new Date(new Date(r.created_at as string).getTime() - 3 * 3600_000).toISOString()
    return {
      id: r.id as string,
      fecha: r.created_at as string,
      dia: local.slice(0, 10),
      hora: Number(local.slice(11, 13)),
      sucursal: r.sucursal as SucursalEgresados,
      tipo: r.tipo as TipoCanje,
      detalle: (r.detalle as string | null) ?? null,
      monto: Number(r.monto ?? 0),
      plan: (r.plan as PlanId | null) ?? null,
      persona: e?.tipo === 'abanderado' ? 'abanderado' : 'egresado',
      egresado_id: r.egresado_id as string,
      nombre: e?.nombre ?? '—',
      dni: e?.dni ?? null,
      registrado_por: (r.registrado_por as string) ?? '',
      anulado: Boolean(r.anulado),
    }
  })
  if (f.persona === 'abanderado' || f.persona === 'egresado') filas = filas.filter((x) => x.persona === f.persona)
  const recortado = filas.length > TOPE_MOVIMIENTOS
  if (recortado) filas = filas.slice(0, TOPE_MOVIMIENTOS)
  const ok = filas.filter((x) => !x.anulado)
  const nombres = new Map(ok.map((x) => [x.egresado_id, x.nombre]))
  const orden = (a: Conteo, b: Conteo) => b.cantidad - a.cantidad
  return {
    desde,
    hasta,
    filas,
    recortado,
    resumen: {
      canjes: ok.length,
      cafes: ok.filter((x) => ES_CAFE.has(x.tipo)).length,
      personas: nombres.size,
      valor: ok.reduce((a, x) => a + x.monto, 0),
      por_dia: contar(ok, (x) => x.dia).sort((a, b) => a.clave.localeCompare(b.clave)),
      por_hora: contar(ok, (x) => String(x.hora).padStart(2, '0')).sort((a, b) => a.clave.localeCompare(b.clave)),
      por_sucursal: contar(ok, (x) => x.sucursal).sort(orden),
      por_tipo: contar(ok, (x) => x.tipo).sort(orden),
      por_plan: contar(ok, (x) => (x.persona === 'abanderado' ? 'abanderado' : (x.plan ?? 'sin dato'))).sort(orden),
      por_persona: contar(ok, (x) => x.egresado_id).sort(orden).slice(0, 15).map((c) => ({ ...c, nombre: nombres.get(c.clave) ?? '—' })),
      por_caja: contar(ok, (x) => x.registrado_por || '—').sort(orden),
    },
  }
}
