import { NextResponse } from 'next/server'
import { tiendaAdmin } from '@/lib/tienda/db'
import { aplicarPago, firmaWebhookValida, leerPago, mpConfigurado } from '@/lib/tienda/mercadopago'
import { detalleError } from '@/lib/tienda/respuestas'

// ---------------------------------------------------------------------------
// POST /api/tienda/mercadopago/webhook — avisos de Mercado Pago
// ---------------------------------------------------------------------------
// MP manda { type: 'payment', data: { id } } (y también ?data.id=&type= en la URL).
// Del aviso solo se usa el id: el pago se lee de la API de MP con nuestro token,
// así un aviso falso no puede marcar nada como pagado. Si MP_WEBHOOK_SECRET está
// cargado, además se valida la firma x-signature.
// Responde 200 enseguida para todo lo que no es un pago (MP reintenta si no).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const url = new URL(request.url)
  const body = (await request.json().catch(() => null)) as
    | { type?: unknown; topic?: unknown; action?: unknown; data?: { id?: unknown } }
    | null

  const tipo = String(body?.type ?? body?.topic ?? url.searchParams.get('type') ?? url.searchParams.get('topic') ?? '')
  const dataId = String(body?.data?.id ?? url.searchParams.get('data.id') ?? url.searchParams.get('id') ?? '')

  if (tipo !== 'payment' || !/^\d{1,30}$/.test(dataId)) return NextResponse.json({ ok: true })

  // La firma se calcula con el data.id de la URL (así lo documenta MP).
  const firma = firmaWebhookValida(request, url.searchParams.get('data.id') ?? dataId)
  if (firma === false) {
    console.error('[tienda] webhook MP con firma inválida: descartado')
    return NextResponse.json({ ok: false }, { status: 401 })
  }

  if (!mpConfigurado()) {
    console.error('[tienda] webhook MP recibido pero falta MP_ACCESS_TOKEN')
    return NextResponse.json({ ok: true })
  }

  try {
    const pago = await leerPago(dataId)
    const resultado = await aplicarPago(tiendaAdmin(), pago)
    if (resultado !== 'no_aprobado' && resultado !== 'ya_aplicado') {
      console.log(`[tienda] webhook MP pago ${dataId}: ${resultado}`)
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    // 500: MP reintenta más tarde.
    console.error(`[tienda] webhook MP pago ${dataId}: ${detalleError(err)}`)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
