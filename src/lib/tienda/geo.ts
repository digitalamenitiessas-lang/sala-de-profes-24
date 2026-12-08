import type { CotizacionEnvio, DatosEnvio } from './tipos'

// ---------------------------------------------------------------------------
// Envío por distancia: geocodifica con Nominatim (OpenStreetMap) y estima la
// distancia por calle como la distancia en línea recta × 1,3. Solo se manda
// la dirección (sin nombre ni teléfono). Resultados en memoria por 12 horas.
// ---------------------------------------------------------------------------

const AGENTE = 'SalaDeProfes-Tienda/1.0 (envios)'
const FACTOR_CALLE = 1.3
const CACHE_MS = 12 * 3600_000

type Punto = { lat: number; lon: number }
const cache = new Map<string, { punto: Punto | null; at: number }>()
let ultimaConsulta = 0

function clave(direccion: string): string {
  return direccion.trim().toLowerCase().replace(/\s+/g, ' ')
}

/** Agrega la provincia si la persona no la escribió. */
function conProvincia(direccion: string): string {
  return /tucum[aá]n/i.test(direccion) ? `${direccion}, Argentina` : `${direccion}, Tucumán, Argentina`
}

export async function geocodificar(direccion: string): Promise<Punto | null> {
  const k = clave(direccion)
  const guardado = cache.get(k)
  if (guardado && Date.now() - guardado.at < CACHE_MS) return guardado.punto

  // Nominatim pide como máximo una consulta por segundo.
  const espera = ultimaConsulta + 1100 - Date.now()
  if (espera > 0) await new Promise((r) => setTimeout(r, espera))
  ultimaConsulta = Date.now()

  const url = new URL('https://nominatim.openstreetmap.org/search')
  url.searchParams.set('q', conProvincia(direccion))
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('limit', '1')
  url.searchParams.set('countrycodes', 'ar')
  const res = await fetch(url, {
    headers: { 'User-Agent': AGENTE, 'Accept-Language': 'es' },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw new Error(`Nominatim respondió ${res.status}`)
  const data = (await res.json()) as Array<{ lat: string; lon: string }>
  const p = data[0]
  const punto = p ? { lat: Number(p.lat), lon: Number(p.lon) } : null
  const ok = punto && Number.isFinite(punto.lat) && Number.isFinite(punto.lon) ? punto : null
  cache.set(k, { punto: ok, at: Date.now() })
  if (cache.size > 500) cache.delete(cache.keys().next().value as string)
  return ok
}

function haversineKm(a: Punto, b: Punto): number {
  const R = 6371
  const rad = (g: number) => (g * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLon = rad(b.lon - a.lon)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** Costo del envío para esa dirección según la config (modo 'distancia'). */
export async function cotizarEnvio(
  envio: DatosEnvio,
  origenDireccion: string | null,
  direccion: string,
): Promise<CotizacionEnvio> {
  if (!origenDireccion) {
    return { ok: false, motivo: 'sin_origen', error: 'La sucursal todavía no cargó su dirección.' }
  }
  const [origen, destino] = await Promise.all([geocodificar(origenDireccion), geocodificar(direccion)])
  if (!origen) return { ok: false, motivo: 'sin_origen', error: 'No pudimos ubicar la sucursal en el mapa.' }
  if (!destino) {
    return {
      ok: false,
      motivo: 'no_encontrada',
      error: 'No encontramos esa dirección. Probá con calle, número y barrio o ciudad.',
    }
  }
  const km = Math.round(haversineKm(origen, destino) * FACTOR_CALLE * 10) / 10
  if (envio.radio_km > 0 && km > envio.radio_km) {
    return {
      ok: false,
      motivo: 'fuera_de_zona',
      error: `Esa dirección queda a unos ${km.toLocaleString('es-AR')} km y llegamos hasta ${envio.radio_km} km.`,
    }
  }
  // Redondeo a $ 100 para arriba.
  const costo = Math.ceil((envio.costo + envio.costo_km * km) / 100) * 100
  return { ok: true, costo, distancia_km: km }
}
