import { NextResponse } from 'next/server'
import { modoEgresados, respuestaError, secretoSucursalValido } from '@/lib/egresados/central'
import { canjesDeSucursal, ErrorEgresados, registrarCanje, verificarCodigo, type DatosCanje } from '@/lib/egresados/nucleo'
import type { SucursalEgresados } from '@/lib/egresados/tipos'

// ---------------------------------------------------------------------------
// /api/egresados/sucursal — SOLO para el servidor de la 24.
// Authorization: Bearer <EGRESADOS_API_SECRET>. Sin secreto configurado: 503.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const SUCURSALES: SucursalEgresados[] = ['santa-fe', '24-de-septiembre']

export async function POST(request: Request) {
  if (modoEgresados() !== 'central' || !secretoSucursalValido(request)) {
    return NextResponse.json({ error: 'No autorizado.', codigo: 'no_autorizado' }, { status: 401 })
  }
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const sucursal = b.sucursal as SucursalEgresados
  try {
    if (!SUCURSALES.includes(sucursal)) throw new ErrorEgresados('Sucursal inválida.')
    if (b.accion === 'verificar') return NextResponse.json({ ficha: await verificarCodigo(String(b.codigo ?? '')) })
    if (b.accion === 'canje') {
      const datos: DatosCanje = {
        pase: String(b.pase ?? ''),
        tipo: b.tipo as DatosCanje['tipo'],
        detalle: typeof b.detalle === 'string' ? b.detalle : null,
        monto: Number(b.monto ?? 0),
        acompanante: b.acompanante === true,
      }
      const quien = typeof b.registrado_por === 'string' && b.registrado_por.trim() ? b.registrado_por.trim() : 'Equipo 24'
      return NextResponse.json(await registrarCanje(datos, sucursal, quien))
    }
    if (b.accion === 'historial') return NextResponse.json({ canjes: await canjesDeSucursal(sucursal, 100) })
    throw new ErrorEgresados('Acción desconocida.')
  } catch (e) {
    return respuestaError(e)
  }
}
