import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requireRole } from '@/lib/supabase/require-role'
import { createAdminClient } from '@/lib/supabase/admin'
import { cruceLeche } from '@/lib/leche/cruce'

// ---------------------------------------------------------------------------
// GET /api/leche/control — leche contra cafés con leche (Tolva → Control)
// ---------------------------------------------------------------------------
// Últimos 14 días, de un conteo de leche al siguiente: lo que había + lo que
// entró − lo que quedó, contra lo que piden las ventas de Fudo según las
// recetas. Solo socios. En Santa Fe es /api/operaciones/leche (7b0195a).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET() {
  const auth = await requireRole(['socio'])
  if (auth.response) return auth.response
  try {
    return NextResponse.json(await cruceLeche(createAdminClient() as unknown as SupabaseClient, 14))
  } catch (err) {
    console.error('[leche/control]', err)
    return NextResponse.json({ error: 'No se pudo cruzar la leche con las ventas' }, { status: 500 })
  }
}
