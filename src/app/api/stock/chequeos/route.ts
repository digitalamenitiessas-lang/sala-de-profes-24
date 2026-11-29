import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isManagerOrAbove } from '@/lib/roles'
import { chequeosStock } from '@/lib/stock/chequeos'

// ---------------------------------------------------------------------------
// GET /api/stock/chequeos — chequeos automáticos para el Centro de control
// ---------------------------------------------------------------------------
// Recetas con unidades raras, stock imposible y diferencias de conteo de la
// última semana (lib/stock/chequeos). Solo lee. Encargados y socios.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
    const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
    if (!isManagerOrAbove(profile?.role)) return NextResponse.json({ error: 'Sin acceso' }, { status: 403 })
    return NextResponse.json(await chequeosStock(createAdminClient() as never))
  } catch (err) {
    console.error('[stock/chequeos]', err)
    return NextResponse.json({ error: 'No se pudieron hacer los chequeos' }, { status: 500 })
  }
}
