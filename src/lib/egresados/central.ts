import { NextResponse } from 'next/server'
import { igualesEnTiempoConstante, LARGO_MINIMO_SECRETO } from '@/lib/tienda/auth'
import { sucursalLanding } from '@/lib/tienda/web'
import { ErrorEgresados } from './nucleo'
import type { SucursalEgresados } from './tipos'

// ---------------------------------------------------------------------------
// Egresados LVE — el padrón está en Santa Fe ("central"). El mismo código
// corre en la 24: ahí EGRESADOS_CENTRAL_URL apunta a Santa Fe y cada escaneo
// o canje se reenvía a /api/egresados/sucursal con EGRESADOS_API_SECRET.
// ---------------------------------------------------------------------------

export function modoEgresados(): 'central' | 'sucursal' {
  return process.env.EGRESADOS_CENTRAL_URL?.trim() ? 'sucursal' : 'central'
}

export function sucursalActual(): SucursalEgresados {
  return sucursalLanding() === '24-de-septiembre' ? '24-de-septiembre' : 'santa-fe'
}

function secreto(): string | null {
  const s = process.env.EGRESADOS_API_SECRET?.trim()
  return s && s.length >= LARGO_MINIMO_SECRETO ? s : null
}

/** Para la ruta central: ¿el pedido viene de la otra sucursal con el secreto correcto? */
export function secretoSucursalValido(request: Request): boolean {
  const esperado = secreto()
  if (!esperado) return false
  const m = /^Bearer[ ]+(.+)$/i.exec((request.headers.get('authorization') ?? '').trim())
  const recibido = m?.[1]?.trim() ?? ''
  return igualesEnTiempoConstante(recibido, esperado) && !!recibido
}

/** Desde la 24: llama a Santa Fe. Tira ErrorEgresados con el mensaje de allá. */
export async function llamarCentral<T>(accion: string, body: Record<string, unknown>): Promise<T> {
  const base = process.env.EGRESADOS_CENTRAL_URL?.trim().replace(/\/+$/, '')
  const s = secreto()
  if (!base || !s) throw new ErrorEgresados('Falta conectar esta sucursal con el padrón de Santa Fe.', 503, 'sin_configurar')
  let res: Response
  try {
    res = await fetch(`${base}/api/egresados/sucursal`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${s}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ...body, accion, sucursal: sucursalActual() }),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw new ErrorEgresados('No pudimos hablar con el sistema de Santa Fe. Probá de nuevo.', 503, 'central_caido')
  }
  const json = (await res.json().catch(() => null)) as (T & { error?: string; codigo?: string }) | null
  if (!res.ok || !json) {
    throw new ErrorEgresados(json?.error ?? 'El sistema de Santa Fe respondió con un error.', res.status || 503, json?.codigo ?? 'central_error')
  }
  return json
}

/** Respuesta JSON uniforme para los errores de egresados. */
export function respuestaError(e: unknown): NextResponse {
  if (e instanceof ErrorEgresados) {
    return NextResponse.json({ error: e.message, codigo: e.codigo }, { status: e.status, headers: { 'Cache-Control': 'no-store' } })
  }
  console.error('[egresados]', e instanceof Error ? e.message : e)
  return NextResponse.json({ error: 'Tuvimos un problema. Probá de nuevo.', codigo: 'error_interno' }, { status: 500 })
}
