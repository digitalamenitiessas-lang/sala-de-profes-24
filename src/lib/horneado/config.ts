// ---------------------------------------------------------------------------
// Control de horneado — qué se controla y cómo se cuenta en Fudo
// ---------------------------------------------------------------------------
// Traído de Santa Fe (Marco, a39e324, 24/11/2026) con los productos del Fudo
// de la 24 (verificado 25/11 con las ventas de 28 días):
//   · venta: el producto suelto y el de PedidosYa (la medialuna de jamón y
//     queso lleva una)
//   · opcion: elegido dentro del Clásico (trae 2 a elegir: en 28 días salieron
//     317 medialunas, 255 tortillas y 126 bollitos así)
//   · personal: lo que consume el equipo. La 24 no tiene productos "personal"
//     de panadería: va vacío.
// Se usa igual en el servidor y en el navegador.
// ---------------------------------------------------------------------------

export type Pieza = 'medialuna' | 'bollito' | 'tortilla'
export type TipoRegistro = 'tanda' | 'sobrante' | 'budin' | 'tirado'

// insumo: el ingrediente de Fudo de la 24 (las cajas congeladas que se compran):
// Medialuna 4, Bollito 9, Tortilla Fina 10. Lo que se tira o va al budín se
// descuenta de ahí como merma (en Santa Fe: 377, 376 y 505).
export const PIEZAS: { pieza: Pieza; nombre: string; singular: string; venta: string[]; opcion: string[]; personal: string[]; insumo: string; umbral: number }[] = [
  // Medialuna (60), Medialuna J&Q (75), Medialuna PEYA (251), Medialuna J&Q PEYA (265) · en el Clásico
  { pieza: 'medialuna', nombre: 'Medialunas', singular: 'medialuna', venta: ['60', '75', '251', '265'], opcion: ['60'], personal: [], insumo: '4', umbral: 4 },
  // Bollito (73), Bollito PEYA (264) · en el Clásico
  { pieza: 'bollito', nombre: 'Bollitos', singular: 'bollito', venta: ['73', '264'], opcion: ['73'], personal: [], insumo: '9', umbral: 2 },
  // Tortilla fina (72), Tortilla Fina PEYA (263) · en el Clásico. No la tortilla de papa (77, 274)
  { pieza: 'tortilla', nombre: 'Tortillas', singular: 'tortilla', venta: ['72', '263'], opcion: ['72'], personal: [], insumo: '10', umbral: 2 },
]

/** Budín de pan (100): suelto y como postre de los menús, para ver si las sobrantes de verdad salen */
export const BUDIN_DE_PAN = '100'

/** Lo que sale del stock sin venderse: se descuenta en Fudo como merma */
export const MERMA_EN_FUDO: ReadonlySet<TipoRegistro> = new Set(['tirado', 'budin'])

export const ETIQUETA_TIPO: Record<TipoRegistro, string> = {
  tanda: 'Tanda horneada',
  sobrante: 'Sobraron al cierre',
  budin: 'Al budín de pan',
  tirado: 'Se tiraron',
}

/**
 * Hasta qué hora (AR) es «la mañana»: de 06:00 a esta hora, lo que sobró se
 * carga como lo que quedó del cierre de AYER (a la mañana nadie cierra).
 * Santa Fe, 27/11/2026: a las 07:29 cargaron 9 medialunas como «Sobraron al
 * cierre» de ese mismo día. En la 24 pasó igual el 28/11 a las 08:51.
 */
export const HASTA_HORA_MANANA = 12

/**
 * Primer día que se controla. En la 24 se empezó a cargar el 25/11 a las
 * 12:10 (lo de la mañana no estaba): el primer día completo es el 26/11. Lo
 * que sobró el 25 igual entra en el balance del 26. (Santa Fe: 25/11.)
 */
export const INICIO_HORNEADO = '2026-11-26'

/** Parte de lo del día que conviene hornear a la mañana (el resto, a la tarde si hace falta) */
export const PARTE_MANANA = 0.6

export type Registro = {
  id: string
  fecha: string
  pieza: Pieza
  tipo: TipoRegistro
  cantidad: number
  nota: string | null
  created_by: string | null
  created_at: string
  /** Se descontó del insumo en Fudo (sin la migración 20261126 no viene) */
  descontado_en_fudo?: boolean
}

/** Cuántas hornear: promedio de lo que salió ese día de la semana, redondeado para arriba */
export type Recomendado = { total: number; manana: number; tarde: number; semanas: number }

/** Balance de un día: lo que entró contra lo que salió */
export type BalanceDia = {
  fecha: string
  horneadas: number
  /** Lo que quedó al cierre del día anterior */
  sobranteAyer: number | null
  vendidas: number
  personal: number
  budin: number
  tirado: number
  /** Lo que quedó al cierre (null = no se contó) */
  sobrante: number | null
  /** horneadas + sobró ayer − (vendidas + personal + budín + tiradas + sobró hoy). Positivo: faltan. Negativo: salieron más de las cargadas. */
  diferencia: number
  sinTandas: boolean
  sinConteo: boolean
  /** Antes del primer día completo con tandas (INICIO_HORNEADO): no se controla */
  antesDelControl: boolean
}

export type ControlHorneado = {
  desde: string
  hasta: string
  /** Primer día que se controla (INICIO_HORNEADO) */
  inicio: string | null
  piezas: { pieza: Pieza; nombre: string; singular: string; umbral: number; dias: BalanceDia[]; recomendadoSemana: Record<number, Recomendado> }[]
  /** Porciones de budín de pan vendidas por día (suelto y en menús) */
  budinVendido: Record<string, number>
  falta_migracion: boolean
}

export type Alerta = { nivel: 'rojo' | 'ambar'; texto: string }

/** Alertas del día anterior (como en el control interno de Santa Fe) */
export function alertasHorneado(c: ControlHorneado | null | undefined): Alerta[] {
  if (!c || c.falta_migracion) return []
  const A: Alerta[] = []
  for (const p of c.piezas) {
    const d = p.dias[p.dias.length - 1]
    if (!d || d.antesDelControl) continue
    const nombre = p.nombre.toLowerCase()
    const salieron = d.vendidas + d.personal
    if (d.sinTandas) A.push({ nivel: 'ambar', texto: `Ayer no se cargaron las tandas de ${nombre} (salieron ${salieron})` })
    else if (d.diferencia > p.umbral) A.push({ nivel: 'rojo', texto: `Ayer faltan ${d.diferencia} ${nombre} sin explicar` })
    else if (d.diferencia < -p.umbral) A.push({ nivel: 'ambar', texto: `Ayer salieron ${-d.diferencia} ${nombre} más de las cargadas` })
    if (d.horneadas > 0 && d.sinConteo) A.push({ nivel: 'ambar', texto: `Ayer no se contaron las ${nombre} que sobraron` })
  }
  return A.sort((a, b) => (a.nivel === b.nivel ? 0 : a.nivel === 'rojo' ? -1 : 1))
}
