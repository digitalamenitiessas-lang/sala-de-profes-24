import { NextResponse } from 'next/server'
import { requireRolActivo } from '@/lib/tienda/auth'
import { nombreDe } from '@/lib/tienda/staff'
import { llamarCentral, modoEgresados, respuestaError, sucursalActual } from '@/lib/egresados/central'
import { db, ErrorEgresados, registrarCanje, verificarCodigo, type DatosCanje } from '@/lib/egresados/nucleo'
import type { CanjeResumen, Ficha } from '@/lib/egresados/tipos'

// ---------------------------------------------------------------------------
// /api/egresados/escanear — lo usa la caja en las dos sucursales.
// { accion: 'verificar', codigo }  → ficha (foto, nombre, qué le corresponde hoy)
// { accion: 'canje', pase, tipo, detalle?, monto?, acompanante? } → registra
// En la 24 se reenvía a Santa Fe (dueña del padrón).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const ROLES = ['socio', 'encargado', 'barista', 'runner'] as const

export async function POST(request: Request) {
  const auth = await requireRolActivo(ROLES)
  if (auth.response) return auth.response
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  try {
    const central = modoEgresados() === 'central'
    if (b.accion === 'verificar') {
      const codigo = String(b.codigo ?? '')
      const ficha = central ? await verificarCodigo(codigo) : (await llamarCentral<{ ficha: Ficha }>('verificar', { codigo })).ficha
      return NextResponse.json({ ficha })
    }
    if (b.accion === 'canje') {
      const quien = (await nombreDe(db(), auth.user.id)) ?? 'Equipo'
      const datos: DatosCanje = {
        pase: String(b.pase ?? ''),
        tipo: b.tipo as DatosCanje['tipo'],
        detalle: typeof b.detalle === 'string' ? b.detalle : null,
        monto: Number(b.monto ?? 0),
        acompanante: b.acompanante === true,
      }
      const r = central
        ? await registrarCanje(datos, sucursalActual(), quien)
        : await llamarCentral<{ ficha: Ficha; canje: CanjeResumen }>('canje', { ...datos, registrado_por: quien })
      return NextResponse.json(r)
    }
    throw new ErrorEgresados('Acción desconocida.')
  } catch (e) {
    return respuestaError(e)
  }
}
