import { db, ErrorEgresados, hoyAr } from './nucleo'
import { SITIO_WEB } from '@/lib/tienda/web'
import type { TiendaDb } from '@/lib/tienda/db'
import type { BeneficiosClub, Cupo, PlanClub, PlanId, SuscripcionClub, TipoCanje } from './tipos'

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
// Los cupos (cafés, cuarto, box) se cuentan por mes calendario y se renuevan el 1°.
// ---------------------------------------------------------------------------

const API_MP = 'https://api.mercadopago.com'
/** Días de gracia después del próximo cobro (MP reintenta los rechazos varios días). */
const GRACIA_DIAS = 5
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

type FilaClub = { id: string; email: string; nombre: string; tipo: string; plan?: string | null; plan_hasta?: string | null }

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
    cuarto_mes: Number(r.cuarto_mes ?? 0),
    cuarto_detalle: String(r.cuarto_detalle ?? ''),
    box_mes: Number(r.box_mes ?? 0),
    descuento_cuarto: Number(r.descuento_cuarto ?? 0),
    descuento_salon: Number(r.descuento_salon ?? 0),
    extras: (r.extras as string[] | null) ?? [],
    orden: Number(r.orden ?? 0),
    activo: r.activo !== false,
  }
}

export async function leerPlanes(admin: TiendaDb = db(), soloActivos = false): Promise<PlanClub[]> {
  const { data, error } = await admin.from('club_planes').select('*').order('orden')
  if (error) throw error
  const planes = ((data ?? []) as Record<string, unknown>[]).map(aPlan)
  return soloActivos ? planes.filter((p) => p.activo) : planes
}

/** Texto de los descuentos para mostrar (libreta y caja). */
export function descuentosDe(p: PlanClub): string[] {
  const d: string[] = []
  if (p.descuento_salon > 0) d.push(`${p.descuento_salon}% en el salón`)
  if (p.descuento_cuarto > 0) d.push(`${p.descuento_cuarto}% en cuartos de café para llevar`)
  return d
}

// --- Beneficios del mes ------------------------------------------------------------

function inicioMesAr(): string {
  return `${hoyAr().slice(0, 8)}01T03:00:00.000Z`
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
  return {
    id: s.id as string,
    plan: s.plan as PlanId,
    monto: Number(s.monto),
    estado: s.estado as SuscripcionClub['estado'],
    proximo_cobro: (s.proximo_cobro as string | null) ?? null,
    ultimo_cobro: (s.ultimo_cobro as string | null) ?? null,
  }
}

/** Plan que corresponde hoy (si venció lo pagado, Gratis). */
function planEfectivo(e: FilaClub): PlanId {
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
    const [mes, bienv, sus] = await Promise.all([
      admin.from('egresados_canjes').select('tipo').eq('egresado_id', e.id).eq('anulado', false).gte('created_at', inicioMesAr()).in('tipo', ['cafe', 'cuarto', 'box']),
      admin.from('egresados_canjes').select('id', { count: 'exact', head: true }).eq('egresado_id', e.id).eq('anulado', false).eq('tipo', 'bienvenida'),
      suscripcionVigente(e.id, admin),
    ])
    const usados = (t: string) => ((mes.data ?? []) as { tipo: string }[]).filter((c) => c.tipo === t).length
    return {
      plan,
      plan_hasta: id === 'gratis' ? null : (e.plan_hasta ?? null),
      mes: MESES[Number(hoyAr().slice(5, 7)) - 1],
      bienvenida: (bienv.count ?? 0) === 0,
      cafes: cupo(plan.cafes_mes, usados('cafe')),
      cuarto: cupo(plan.cuarto_mes, usados('cuarto')),
      box: cupo(plan.box_mes, usados('box')),
      descuentos: descuentosDe(plan),
      extras: plan.extras,
      suscripcion: sus,
      cobro_disponible: cobroDisponible(),
    }
  } catch (err) {
    // Sin la migración del Club la libreta sigue andando.
    console.error('[club] beneficios:', err instanceof Error ? err.message : err)
    return null
  }
}

/** Antes de registrar un consumo de un egresado: ¿le queda ese beneficio? */
export async function validarCanjeClub(e: FilaClub, tipo: TipoCanje, admin: TiendaDb = db()): Promise<void> {
  if (e.tipo !== 'egresado') {
    if (tipo === 'bienvenida' || tipo === 'cuarto' || tipo === 'box') throw new ErrorEgresados('Ese beneficio es del Club de egresados.', 409, 'no_disponible')
    return
  }
  if (tipo === 'carta' || tipo === 'menu') throw new ErrorEgresados('Los platos son beneficio de los abanderados.', 409, 'no_disponible')
  if (!['bienvenida', 'cafe', 'cuarto', 'box'].includes(tipo)) return
  const b = await beneficiosDe(e, admin)
  if (!b) throw new ErrorEgresados('No pudimos leer su plan. Probá de nuevo.', 503, 'no_disponible')
  const nombre = `${b.plan.nombre}`
  if (tipo === 'bienvenida' && !b.bienvenida) throw new ErrorEgresados('Ya usó su café de bienvenida.', 409, 'no_disponible')
  if (tipo === 'cafe' && b.cafes.quedan <= 0) {
    throw new ErrorEgresados(b.cafes.incluidos ? `Ya usó los ${b.cafes.incluidos} cafés de ${b.mes}.` : `Su plan ${nombre} no incluye cafés del mes.`, 409, 'no_disponible')
  }
  if (tipo === 'cuarto' && b.cuarto.quedan <= 0) {
    throw new ErrorEgresados(b.cuarto.incluidos ? `Ya retiró su 1/4 de café de ${b.mes}.` : `Su plan ${nombre} no incluye el 1/4 de café.`, 409, 'no_disponible')
  }
  if (tipo === 'box' && b.box.quedan <= 0) {
    throw new ErrorEgresados(b.box.incluidos ? `Ya retiró su box dulce de ${b.mes}.` : `Su plan ${nombre} no incluye el box dulce.`, 409, 'no_disponible')
  }
}

// --- Alta gratis desde la web ---------------------------------------------------------

/**
 * Suma a alguien al Club (plan Gratis) desde la web. Queda "invitado" hasta que
 * entra con el código del email. Si el email ya existe, no lo avisa (devuelve null).
 */
export async function altaClub(d: { nombre: unknown; email: unknown; telefono: unknown; acepta: unknown }, admin: TiendaDb = db()) {
  const nombre = String(d.nombre ?? '').trim().replace(/\s+/g, ' ').slice(0, 120)
  const email = String(d.email ?? '').trim().toLowerCase().slice(0, 160)
  const telefono = String(d.telefono ?? '').replace(/[^\d+]/g, '').slice(0, 20)
  if (nombre.length < 3 || !nombre.includes(' ')) throw new ErrorEgresados('Escribí tu nombre y apellido.')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ErrorEgresados('Revisá el email.')
  if (telefono.replace(/\D/g, '').length < 8) throw new ErrorEgresados('Escribí tu celular con característica (ej. 381 555 1234).')
  if (d.acepta !== true) throw new ErrorEgresados('Tenés que aceptar los términos del Club.')

  const { data: ya } = await admin.from('egresados').select('id').eq('email', email).maybeSingle()
  if (ya) return null
  // Un café de bienvenida por persona: el celular tampoco se puede repetir.
  const { data: mismoTel } = await admin.from('egresados').select('id').eq('telefono', telefono).neq('estado', 'baja').limit(1)
  if ((mismoTel ?? []).length) throw new ErrorEgresados('Ese celular ya está en el Club. Entrá con tu email.', 409, 'ya_existe')

  const { data, error } = await admin
    .from('egresados')
    .insert({ nombre, email, telefono, tipo: 'egresado', plan: 'gratis', origen: 'web', terminos_at: new Date().toISOString() })
    .select('id')
    .single()
  if (error) {
    if ((error as { code?: string }).code === '23505') return null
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

/** La persona da de baja la suscripción: no se le cobra más; el plan sigue hasta lo pagado. */
export async function cancelar(e: FilaClub, admin: TiendaDb = db()) {
  const { data } = await admin
    .from('club_suscripciones')
    .select('mp_preapproval_id')
    .eq('egresado_id', e.id)
    .in('estado', ['activa', 'pausada', 'pendiente'])
  const lista = ((data ?? []) as { mp_preapproval_id: string | null }[]).filter((s) => s.mp_preapproval_id)
  if (!lista.length) throw new ErrorEgresados('No tenés una suscripción activa.', 409)
  for (const s of lista) await cancelarEnMp(s.mp_preapproval_id as string, admin)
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
      await admin.from('club_pagos').upsert({
        id: String(cobro.id),
        suscripcion_id: sus?.id ?? null,
        egresado_id: sus?.egresado_id ?? null,
        monto: Number(cobro.transaction_amount ?? 0),
        estado: String(cobro.status ?? 'desconocido'),
        fecha: cobro.date_created ?? new Date().toISOString(),
      })
    }
    return true
  }
  return false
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
    cuarto_mes: n(b.cuarto_mes, 10),
    cuarto_detalle: t(b.cuarto_detalle, 80),
    box_mes: n(b.box_mes, 10),
    descuento_cuarto: n(b.descuento_cuarto, 90),
    descuento_salon: n(b.descuento_salon, 90),
    extras,
    activo: id === 'gratis' ? true : typeof b.activo === 'boolean' ? b.activo : undefined,
    updated_at: new Date().toISOString(),
  }
  if (cambios.nombre === '') throw new ErrorEgresados('El plan necesita un nombre.')
  const { error } = await admin.from('club_planes').update(cambios).eq('id', id)
  if (error) throw error
}
