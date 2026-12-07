import { NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { faltaMigracion, type TiendaDb } from './db'
import { detalleError } from './respuestas'

// ---------------------------------------------------------------------------
// Ayudas comunes de las rutas del equipo (productos y promos)
// ---------------------------------------------------------------------------

export const ROLES_GESTION = ['socio', 'encargado'] as const

export async function nombreDe(admin: TiendaDb, userId: string): Promise<string | null> {
  const { data } = await admin.from('profiles').select('first_name, last_name').eq('id', userId).maybeSingle()
  const p = data as { first_name: string | null; last_name: string | null } | null
  return `${p?.first_name ?? ''} ${p?.last_name ?? ''}`.trim() || null
}

export async function auditar(
  admin: TiendaDb,
  userId: string,
  action: string,
  entityType: string,
  entityId: string,
  description: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  void logAudit(admin, {
    userId,
    userName: await nombreDe(admin, userId),
    action,
    module: 'tienda',
    entityType,
    entityId,
    description,
    metadata,
  })
}

export function errorStaff(err: unknown, donde: string, mensaje: string) {
  if (faltaMigracion(err)) {
    return NextResponse.json(
      { error: 'Falta aplicar la migración 20261208_tienda_productos_promos.sql en la base.', migracion_pendiente: true },
      { status: 503 },
    )
  }
  console.error(`[tienda] ${donde}:`, detalleError(err))
  return NextResponse.json({ error: mensaje }, { status: 500 })
}
