import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requireRole } from '@/lib/supabase/require-role'
import { createAdminClient } from '@/lib/supabase/admin'
import { cruceTolva } from '@/lib/tolva/cruce'
import { mermaCafe } from '@/lib/tolva/merma'

// ---------------------------------------------------------------------------
// GET /api/tolva/control — Tolva → Control (solo socios)
// ---------------------------------------------------------------------------
// Últimos 14 días, turno por turno: lo que usó la tolva (inicio + agregado −
// final) contra lo que piden las ventas de Fudo según las recetas. Y la merma
// por día y semana de pesaje a pesaje, con el descarte (lib/tolva/merma,
// últimos 28 días).
// En Santa Fe es /api/operaciones/cafe, del control interno de Joaquín, que
// la 24 no tiene: acá es una pestaña de la pantalla Tolva.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET() {
  const auth = await requireRole(['socio'])
  if (auth.response) return auth.response
  const admin = createAdminClient() as unknown as SupabaseClient
  try {
    const [cruce, merma] = await Promise.all([
      cruceTolva(admin, 14),
      mermaCafe(admin, 28).catch((err) => { console.error('[tolva/control] merma de café', err); return null }),
    ])
    return NextResponse.json({ ...cruce, merma })
  } catch (err) {
    console.error('[tolva/control]', err)
    return NextResponse.json({ error: 'No se pudo cruzar la tolva con las ventas' }, { status: 500 })
  }
}
