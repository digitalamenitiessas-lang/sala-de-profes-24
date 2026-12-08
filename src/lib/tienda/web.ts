import { dentroDeHorario, prefijoCodigo, textoHorario } from './config'
import type { EstadoWeb, TiendaConfig } from './tipos'

// ---------------------------------------------------------------------------
// Tienda web — links a la landing y estado de la tienda tal como la ve el
// cliente (abierta, pausada o fuera de horario).
// ---------------------------------------------------------------------------

export const SITIO_WEB = (process.env.TIENDA_LANDING_URL ?? 'https://laviejaescuelabar.com.ar').replace(/\/$/, '')

/** Id de la sucursal en la landing según el prefijo de los códigos. */
export function sucursalLanding(): string {
  const env = process.env.TIENDA_SUCURSAL_LANDING?.trim()
  if (env) return env
  return prefijoCodigo() === 'WEB-24' ? '24-de-septiembre' : 'santa-fe'
}

/** Tienda de la sucursal en la landing. */
export function urlTiendaWeb(): string {
  return `${SITIO_WEB}/?sucursal=${encodeURIComponent(sucursalLanding())}#cafe`
}

export function estadoWeb(config: TiendaConfig): EstadoWeb {
  const estado = !config.venta_habilitada
    ? 'pausada'
    : dentroDeHorario(config.horario)
      ? 'abierta'
      : 'fuera_de_horario'
  return {
    url: urlTiendaWeb(),
    sitio: SITIO_WEB,
    sucursal: sucursalLanding(),
    estado,
    horario: config.horario.activo ? textoHorario(config.horario) : null,
  }
}
