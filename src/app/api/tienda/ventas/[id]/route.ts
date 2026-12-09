import { after, NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { isManagerOrAbove } from '@/lib/roles'
import { requireRolActivo } from '@/lib/tienda/auth'
import { faltaMigracion, MENSAJE_FALTA_MIGRACION, tiendaAdmin } from '@/lib/tienda/db'
import { avisarCliente } from '@/lib/tienda/emails'
import { detalleError } from '@/lib/tienda/respuestas'
import type { EstadoVenta, TiendaVentaRow } from '@/lib/tienda/tipos'
import { esUuid } from '@/lib/tienda/validar'
import { moverStockVenta } from '@/lib/tienda/fudo-stock'
import { aVentaStaff, cargarVenta, COLUMNAS_VENTA, nombresDePerfiles, pesos } from '@/lib/tienda/ventas'

// ---------------------------------------------------------------------------
// PATCH /api/tienda/ventas/[id]   body: { estado, motivo? }
// ---------------------------------------------------------------------------
// Mueve una venta web de estado:
//   pendiente_pago → pagado      (llegó el comprobante por el monto exacto)
//   pendiente_pago → cancelado
//   pagado         → listo       (SOLO retiro: está armado, se avisa al cliente)
//   pagado         → retirado    (el cliente se la llevó)
//   listo          → retirado | cancelado
//   pagado         → en_camino   (SOLO con envío: salió el Uber; link de seguimiento opcional)
//   pagado         → cancelado   (con motivo: hay que devolver la plata)
//   en_camino      → retirado    (llegó a destino)
//   en_camino      → cancelado   (con motivo: no se pudo entregar)
//   cancelado      → pagado      (SOLO si se canceló por vencida: el cliente
//                                 pagó a tiempo pero el comprobante se vio tarde)
// 'pagado' y 'cancelado': socio o encargado. 'listo', 'en_camino' y 'retirado': también barista.
// GET devuelve una venta (para la etiqueta imprimible).
// Al pasar una vencida a 'pagado' se limpian cancelado_at/_por y el motivo,
// para que el ticket y /tienda la vean como una pagada más; lo que tenía queda
// en la auditoría (metadata.vencida y metadata.cancelado_at).
// El update va condicionado al estado anterior: si otro lo movió en el medio,
// responde 409 y no pisa nada.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

type Destino = Exclude<EstadoVenta, 'pendiente_pago'>

const TRANSICIONES: Record<EstadoVenta, readonly Destino[]> = {
  pendiente_pago: ['pagado', 'cancelado'],
  pagado: ['listo', 'retirado', 'en_camino', 'cancelado'],
  listo: ['retirado', 'cancelado'],
  en_camino: ['retirado', 'cancelado'],
  retirado: [],
  cancelado: ['pagado'], // solo las vencidas: ver abajo
}

const ETIQUETA: Record<EstadoVenta, string> = {
  pendiente_pago: 'por cobrar',
  pagado: 'pagada',
  listo: 'lista para retirar',
  en_camino: 'en camino',
  retirado: 'entregada',
  cancelado: 'cancelada',
}

function esDestino(v: unknown): v is Destino {
  return v === 'pagado' || v === 'listo' || v === 'en_camino' || v === 'retirado' || v === 'cancelado'
}

/** Link de seguimiento: solo https y hasta 500 caracteres. */
function linkSeguimiento(v: unknown): { ok: true; valor: string | null } | { ok: false } {
  if (v === undefined || v === null) return { ok: true, valor: null }
  if (typeof v !== 'string') return { ok: false }
  const t = v.trim()
  if (t === '') return { ok: true, valor: null }
  if (t.length > 500) return { ok: false }
  try {
    const u = new URL(t)
    return u.protocol === 'https:' ? { ok: true, valor: u.toString() } : { ok: false }
  } catch {
    return { ok: false }
  }
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireRolActivo(['socio', 'encargado', 'barista'])
  if (auth.response) return auth.response
  const { id } = await context.params
  if (!esUuid(id)) return NextResponse.json({ error: 'Venta inválida' }, { status: 400 })
  try {
    const admin = tiendaAdmin()
    const cargada = await cargarVenta(admin, { id })
    if (!cargada) return NextResponse.json({ error: 'Venta no encontrada' }, { status: 404 })
    const v = cargada.venta
    const nombres = await nombresDePerfiles(admin, [v.pagado_por, v.retirado_por, v.cancelado_por, v.enviado_por ?? null, v.listo_por ?? null])
    return NextResponse.json({ venta: aVentaStaff(v, cargada.items, nombres) })
  } catch (err) {
    console.error('[tienda] GET /api/tienda/ventas/[id]:', detalleError(err))
    return NextResponse.json({ error: 'No se pudo leer la venta' }, { status: 500 })
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireRolActivo(['socio', 'encargado', 'barista'])
  if (auth.response) return auth.response
  const { user } = auth

  const { id } = await context.params
  if (!esUuid(id)) return NextResponse.json({ error: 'Venta inválida' }, { status: 400 })

  const body = (await request.json().catch(() => null)) as
    | { estado?: unknown; motivo?: unknown; seguimiento_url?: unknown }
    | null
  if (!body || !esDestino(body.estado)) {
    return NextResponse.json({ error: 'Estado inválido' }, { status: 400 })
  }
  const destino = body.estado

  if (destino !== 'retirado' && destino !== 'en_camino' && destino !== 'listo' && !isManagerOrAbove(user.role)) {
    return NextResponse.json(
      { error: 'Solo un encargado o un socio puede marcar ventas como pagadas o cancelarlas' },
      { status: 403 },
    )
  }

  let motivo: string | null = null
  if (body.motivo !== undefined && body.motivo !== null) {
    if (typeof body.motivo !== 'string') return NextResponse.json({ error: 'Motivo inválido' }, { status: 400 })
    motivo = body.motivo.trim().slice(0, 200) || null
  }

  const seguimiento = linkSeguimiento(body.seguimiento_url)
  if (!seguimiento.ok) {
    return NextResponse.json(
      { error: 'El link de seguimiento tiene que ser una dirección https:// (la que comparte Uber).' },
      { status: 400 },
    )
  }

  try {
    const admin = tiendaAdmin()

    const { data: actualData, error: actualErr } = await admin
      .from('tienda_ventas')
      .select(COLUMNAS_VENTA)
      .eq('id', id)
      .maybeSingle()
    if (actualErr) throw actualErr
    if (!actualData) return NextResponse.json({ error: 'Venta no encontrada' }, { status: 404 })
    const actual = actualData as unknown as TiendaVentaRow

    const vencida = actual.estado === 'cancelado' && actual.motivo_cancelacion === 'vencido'
    if (!TRANSICIONES[actual.estado].includes(destino) || (actual.estado === 'cancelado' && !vencida)) {
      return NextResponse.json(
        { error: `La venta ${actual.codigo} ya está ${ETIQUETA[actual.estado]}: no se puede marcar como ${ETIQUETA[destino]}.` },
        { status: 409 },
      )
    }
    if (destino === 'listo' && actual.entrega_tipo === 'envio') {
      return NextResponse.json(
        { error: `La venta ${actual.codigo} va con envío: marcala "En camino" cuando salga.` },
        { status: 409 },
      )
    }
    if (destino === 'en_camino' && actual.entrega_tipo !== 'envio') {
      return NextResponse.json(
        { error: `La venta ${actual.codigo} es para retirar en el local: no lleva envío.` },
        { status: 409 },
      )
    }
    if (destino === 'cancelado' && actual.estado !== 'pendiente_pago' && !motivo) {
      return NextResponse.json(
        { error: 'Contá por qué se cancela una venta ya pagada (y acordate de devolver la transferencia).' },
        { status: 400 },
      )
    }

    const ahora = new Date().toISOString()
    const cambios: Record<string, unknown> = { estado: destino }
    if (destino === 'pagado') Object.assign(cambios, { pagado_at: ahora, pagado_por: user.id, ...(actual.pago_metodo !== undefined ? { pago_metodo: 'transferencia' } : {}) })
    if (vencida) Object.assign(cambios, { cancelado_at: null, cancelado_por: null, motivo_cancelacion: null })
    if (destino === 'en_camino') {
      Object.assign(cambios, { enviado_at: ahora, enviado_por: user.id, seguimiento_url: seguimiento.valor })
    }
    if (destino === 'listo') Object.assign(cambios, { listo_at: ahora, listo_por: user.id })
    if (destino === 'retirado') Object.assign(cambios, { retirado_at: ahora, retirado_por: user.id })
    if (destino === 'cancelado') {
      Object.assign(cambios, { cancelado_at: ahora, cancelado_por: user.id, motivo_cancelacion: motivo })
    }

    let upd = admin
      .from('tienda_ventas')
      .update(cambios)
      .eq('id', id)
      .eq('estado', actual.estado) // nadie la movió mientras tanto
    if (vencida) upd = upd.eq('motivo_cancelacion', 'vencido')
    const { data: movida, error: updErr } = await upd.select('id').maybeSingle()
    if (updErr) throw updErr
    if (!movida) {
      return NextResponse.json(
        { error: `Alguien más cambió la venta ${actual.codigo} recién. Actualizá la lista.` },
        { status: 409 },
      )
    }

    // Stock de Fudo: sale al cobrarse y vuelve si se cancela una venta ya cobrada.
    if (destino === 'pagado') await moverStockVenta(admin, id, 'descontar')
    else if (destino === 'cancelado' && actual.estado !== 'pendiente_pago') await moverStockVenta(admin, id, 'devolver')

    const [cargada, perfil] = await Promise.all([
      cargarVenta(admin, { id }),
      admin.from('profiles').select('first_name, last_name').eq('id', user.id).maybeSingle(),
    ])
    const p = perfil.data as { first_name: string | null; last_name: string | null } | null
    const userName = `${p?.first_name ?? ''} ${p?.last_name ?? ''}`.trim() || null
    const total = Number(actual.total)

    void logAudit(admin, {
      userId: user.id,
      userName,
      action: `tienda_venta_${destino}`,
      module: 'tienda',
      entityType: 'tienda_venta',
      entityId: id,
      description: `Venta web ${actual.codigo} (${pesos(total)}) marcada como ${ETIQUETA[destino]}${vencida ? ' (había vencido sin pago; llegó el comprobante)' : ''}${motivo ? `: ${motivo}` : ''}`,
      metadata: {
        codigo: actual.codigo, de: actual.estado, a: destino, total, motivo,
        ...(destino === 'en_camino' ? { seguimiento_url: seguimiento.valor } : {}),
        ...(vencida ? { vencida: true, cancelado_at: actual.cancelado_at, vence_at: actual.vence_at } : {}),
      },
    })

    if (destino === 'pagado' || destino === 'listo' || destino === 'en_camino' || destino === 'cancelado') {
      after(() => avisarCliente(admin, id, destino).catch(() => {}))
    }

    if (!cargada) return NextResponse.json({ ok: true })
    const v = cargada.venta
    const nombres = await nombresDePerfiles(admin, [
      v.pagado_por,
      v.retirado_por,
      v.cancelado_por,
      v.enviado_por ?? null,
      v.listo_por ?? null,
    ])
    return NextResponse.json({ ok: true, venta: aVentaStaff(v, cargada.items, nombres) })
  } catch (err) {
    if (faltaMigracion(err)) {
      return NextResponse.json({ error: MENSAJE_FALTA_MIGRACION, migracion_pendiente: true }, { status: 503 })
    }
    console.error('[tienda] PATCH /api/tienda/ventas/[id]:', detalleError(err))
    return NextResponse.json({ error: 'No se pudo actualizar la venta' }, { status: 500 })
  }
}
