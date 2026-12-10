import type { EstadoEgresado } from '@/lib/egresados/tipos'

export async function postJson<T = { ok: true }>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const json = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(json.error ?? `Error ${res.status}`)
  return json
}

const TZ = 'America/Argentina/Buenos_Aires'

export function fmtFechaHora(iso: string): string {
  return new Date(iso).toLocaleString('es-AR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export function fmtFecha(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${a}`
}

/** "en 5 h" / "hace 2 h" */
export function relativo(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now()
  const h = Math.round(Math.abs(ms) / 3_600_000)
  const t = h < 1 ? 'menos de 1 h' : h < 48 ? `${h} h` : `${Math.round(h / 24)} días`
  return ms >= 0 ? `en ${t}` : `hace ${t}`
}

export const ESTADO_UI: Record<EstadoEgresado, { texto: string; clase: string }> = {
  invitado: { texto: 'Falta aceptar el reglamento', clase: 'bg-[#fdf6ec] text-[#a8691c]' },
  activo: { texto: 'Activo', clase: 'bg-[#e8f5f1] text-[#006d5a]' },
  suspendido: { texto: 'Suspendido', clase: 'bg-[#fef2f2] text-[#c2413d]' },
  baja: { texto: 'De baja', clase: 'bg-[#f2efeb] text-[#7d6c64]' },
}

export function iniciales(nombre: string): string {
  return nombre.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('')
}
