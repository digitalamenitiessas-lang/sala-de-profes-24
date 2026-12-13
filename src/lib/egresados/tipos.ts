// ---------------------------------------------------------------------------
// Egresados LVE — tipos compartidos (servidor y pantallas).
// ---------------------------------------------------------------------------

export type TipoEgresado = 'abanderado' | 'egresado'
export type EstadoEgresado = 'invitado' | 'activo' | 'suspendido' | 'baja'
export type TipoCanje = 'carta' | 'menu' | 'cafe' | 'producto' | 'otro' | 'bienvenida' | 'cuarto' | 'box' | 'cumple' | 'regalo'
export type SucursalEgresados = 'santa-fe' | '24-de-septiembre'
export type EstadoContenido = 'pendiente' | 'enviado' | 'aprobado' | 'rechazado' | 'vencido' | 'perdonado'

export const NOMBRE_SUCURSAL: Record<SucursalEgresados, string> = {
  'santa-fe': 'Santa Fe',
  '24-de-septiembre': '24 de Septiembre',
}

/** Cafés que entran en el café gratis del Club: se elige cuál al registrar y el sistema descuenta su receta del stock. */
export const CAFES_CLUB = ['Espresso doble', 'Lungo', 'Americano', 'Cortado', 'Capuccino'] as const
export type CafeClub = (typeof CAFES_CLUB)[number]
/** Los que llevan leche (en Fudo va como opción aparte, "Leche … 100 ML"). */
export const CAFES_CON_LECHE: readonly CafeClub[] = ['Cortado', 'Capuccino']
export const LECHES_CLUB = ['Entera', 'Descremada', 'Deslactosada', 'Almendras'] as const
export type LecheClub = (typeof LECHES_CLUB)[number]

export const NOMBRE_CANJE: Record<TipoCanje, string> = {
  carta: 'Plato a la carta',
  menu: 'Menú del día',
  cafe: 'Café',
  producto: 'Producto',
  otro: 'Otro',
  bienvenida: 'Café de bienvenida',
  cuarto: '1/4 de café',
  box: 'Box dulce',
  cumple: 'Regalo de cumpleaños',
  regalo: 'Regalo del plan',
}

// --- Club LVE (egresados con plan mensual) -------------------------------------

export type PlanId = 'gratis' | 'premium' | 'gold'

export type PlanClub = {
  id: PlanId
  nombre: string
  lema: string
  precio: number
  cafes_mes: number
  /** Cafés por día (1 = un café gratis todos los días). Si es mayor a 0, manda sobre cafes_mes. */
  cafes_dia: number
  /** Qué cafés entran en el café gratis (ej. "Espresso doble, lungo, americano o cortado"). */
  cafe_detalle: string
  /** Lugares de socios fundadores (0 = sin tope) y cuántos quedan (null = sin tope). */
  cupo: number
  quedan?: number | null
  cuarto_mes: number
  cuarto_detalle: string
  box_mes: number
  descuento_cuarto: number
  descuento_salon: number
  /** El descuento del salón vale también para llevar. */
  descuento_llevar: boolean
  /** El descuento del salón vale solo pagando en efectivo. */
  descuento_efectivo: boolean
  /** El descuento en cuartos de café vale solo pagando en efectivo. */
  descuento_cuarto_efectivo: boolean
  extras: string[]
  /** Regalo de cumpleaños (ej. "Desayuno de cumpleaños"). */
  cumple: string
  /** Regalo por permanencia (ej. "Prensa francesa LVE") y desde qué cobro se entrega. */
  regalo: string
  regalo_mes: number
  orden: number
  activo: boolean
}

export type EventoClub = {
  id: string
  tipo: 'curso' | 'cata' | 'evento'
  titulo: string
  descripcion: string
  fecha: string
  duracion_min: number
  sucursal: SucursalEgresados
  cupo: number
  inscriptos: number
  /** Lo que paga esta persona según su plan (0 = sin cargo). */
  precio: number
  inscripto: boolean
}

/** Un beneficio que se cuenta por mes (o una sola vez, como la bienvenida). */
export type Cupo = { incluidos: number; usados: number; quedan: number }

export type SuscripcionClub = {
  id: string
  plan: PlanId
  monto: number
  estado: 'pendiente' | 'activa' | 'pausada' | 'cancelada'
  proximo_cobro: string | null
  ultimo_cobro: string | null
  /** El último cobro de Mercado Pago fue rechazado (hay que actualizar la tarjeta). */
  cobro_fallido?: boolean
}

export type BeneficiosClub = {
  plan: PlanClub
  /** Hasta cuándo está pago el plan (null en Gratis). */
  plan_hasta: string | null
  /** Mes calendario en curso, ej. "diciembre" (solo para textos). */
  mes: string
  /** Mes de socio: los cupos mensuales se renuevan el mismo día del mes en que entró al Club. */
  ciclo: { desde: string; renueva: string; renueva_texto: string }
  bienvenida: boolean
  cafes: Cupo
  /** Si el cupo de cafés es por día (se renueva cada mañana) o por mes. */
  cafes_por?: 'dia' | 'mes'
  /** Cafés canjeados en lo que va del mes de socio. */
  cafes_del_mes?: number
  cuarto: Cupo
  box: Cupo
  descuentos: string[]
  extras: string[]
  suscripcion: SuscripcionClub | null
  cobro_disponible: boolean
  /** Si ya cargó el DNI (obligatorio para pagar un plan). */
  dni_cargado?: boolean
  /** Cumpleaños: regalo, fecha cargada (DD/MM) y si se puede usar ahora (del día -3 al +7). */
  cumple: { regalo: string; fecha: string | null; disponible: boolean; usado: boolean }
  /** Regalo por permanencia (Gold: prensa francesa desde el 3er mes). */
  regalo: { texto: string; desde_cobro: number; cobros: number; disponible: boolean; entregado: boolean } | null
}

export const NOMBRE_TIPO: Record<TipoEgresado, string> = {
  abanderado: 'Abanderado',
  egresado: 'Egresado',
}

export type Disponibilidad = { disponible: boolean; motivo: string | null }

export type CanjeResumen = {
  id: string
  tipo: TipoCanje
  detalle: string | null
  monto: number
  sucursal: SucursalEgresados
  acompanante: boolean
  registrado_por: string
  anulado: boolean
  created_at: string
  /** Plan del Club que tenía al canjear (null: abanderado o canje viejo). */
  plan?: PlanId | null
}

/** Lo que ve el equipo al escanear el QR. */
export type Ficha = {
  id: string
  nombre: string
  tipo: TipoEgresado
  estado: EstadoEgresado
  motivo_estado: string | null
  instagram: string | null
  foto_url: string | null
  vence_el: string | null
  puede_consumir: boolean
  /** Por qué no puede consumir nada (suspendido, vencido, sin reglamento). */
  bloqueo: string | null
  hoy: { carta: Disponibilidad; menu: Disponibilidad }
  /** Solo egresados: plan del Club y lo que le queda este mes. */
  club: BeneficiosClub | null
  permiso: { id: string; acompanante: string | null } | null
  contenidos_pendientes: number
  ultimos: CanjeResumen[]
  /** Pase firmado (5 minutos) que exige el registro del canje. */
  pase: string
}

export type ContenidoLibreta = {
  id: string
  estado: EstadoContenido
  vence_at: string
  link: string | null
  nota: string | null
  canje: { tipo: TipoCanje; sucursal: SucursalEgresados; fecha: string } | null
}

/** Lo que ve el abanderado en "Mi libreta". */
export type Libreta = {
  perfil: {
    /** Número de libreta (orden de alta en el padrón). */
    numero: number
    desde: string
    nombre: string
    tipo: TipoEgresado
    estado: EstadoEgresado
    motivo_estado: string | null
    instagram: string | null
    foto_url: string | null
    vence_el: string | null
  }
  reglamento_pendiente: { version: number; titulo: string; texto: string; hash: string } | null
  sin_reglamento: boolean
  aceptacion: { version: number; titulo: string; texto: string; hash: string; aceptado_at: string; nombre_firmado: string } | null
  hoy: { carta: Disponibilidad; menu: Disponibilidad }
  permiso_hoy: { acompanante: string | null } | null
  contenidos: ContenidoLibreta[]
  historial: CanjeResumen[]
  horas_contenido: number
  vencidas_para_suspender: number
  /** Solo egresados: plan del Club, cupos del mes y suscripción. */
  club: BeneficiosClub | null
}

export type EgresadoStaff = {
  id: string
  nombre: string
  email: string
  telefono: string | null
  instagram: string | null
  foto_url: string | null
  tipo: TipoEgresado
  estado: EstadoEgresado
  motivo_estado: string | null
  vence_el: string | null
  notas: string | null
  created_at: string
  reglamento_version: number | null
  /** Club LVE (egresados): plan actual, hasta cuándo está pago y si se sumó desde la web. */
  plan?: PlanId
  plan_hasta?: string | null
  origen?: string
  canjes_mes: number
  monto_mes: number
  contenidos_pendientes: number
  ultimo_canje: string | null
}

export type ContenidoStaff = {
  id: string
  egresado_id: string
  egresado: string
  instagram: string | null
  estado: EstadoContenido
  vence_at: string
  link: string | null
  enviado_at: string | null
  nota: string | null
  canje: { tipo: TipoCanje; sucursal: SucursalEgresados; fecha: string } | null
}

export type CanjeStaff = CanjeResumen & { egresado_id: string; egresado: string }

export type ConfigEgresados = { cupo: number; horas_contenido: number; vencidas_para_suspender: number }

export type ReglamentoStaff = {
  version: number
  titulo: string
  texto: string
  hash: string
  creado_por: string | null
  created_at: string
}

export type PanelEgresados =
  | {
      modo: 'central'
      lista: EgresadoStaff[]
      contenidos: ContenidoStaff[]
      canjes: CanjeStaff[]
      config: ConfigEgresados
      reglamento: ReglamentoStaff | null
      permisos: { id: string; egresado_id: string; egresado: string; fecha: string; acompanante: string | null; usado: boolean }[]
      sitio: string
    }
  | { modo: 'sucursal'; canjes: CanjeStaff[]; sitio: string }
