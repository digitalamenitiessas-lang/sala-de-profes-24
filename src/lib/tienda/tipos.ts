// ---------------------------------------------------------------------------
// Tienda web — tipos
// ---------------------------------------------------------------------------
// 1) Contrato v1 con la landing de La Vieja Escuela (copia en TypeScript puro
//    de src/lib/tienda/contrato.ts de la landing, que es la fuente de verdad;
//    si cambia allá, cambia acá). Ver integracion-sucursales/CONTRATO.md.
// 2) Filas de las tablas tienda_* (supabase/migrations/20261004_tienda_web.sql).
//    No están en src/types/database.ts a propósito: ese archivo se regenera y
//    difiere entre sucursales. Las consultas castean a estos tipos.
// 3) Formas de la API interna del staff (/api/tienda/ventas y /api/tienda/config).
// ---------------------------------------------------------------------------

export const CONTRATO_VERSION = 1

/* ------------------------------------------------------------------ */
/* Estados                                                             */
/* ------------------------------------------------------------------ */

// 'en_camino' solo existe en ventas con envío (migración 20261207_tienda_envios.sql).
// 'retirado' significa entregado: lo retiró en el local o le llegó el envío.
export const ESTADOS_VENTA = ['pendiente_pago', 'pagado', 'listo', 'en_camino', 'retirado', 'cancelado'] as const
export type EstadoVenta = (typeof ESTADOS_VENTA)[number]

export function esEstadoVenta(v: unknown): v is EstadoVenta {
  return typeof v === 'string' && (ESTADOS_VENTA as readonly string[]).includes(v)
}

/* ------------------------------------------------------------------ */
/* Catálogo (contrato)                                                 */
/* ------------------------------------------------------------------ */

export type OpcionValor = { id: string; nombre: string }

export type Opcion = {
  /** p. ej. "molienda" */
  id: string
  /** p. ej. "Molienda" */
  nombre: string
  requerida: boolean
  valores: OpcionValor[]
}

export type Producto = {
  id: string
  slug: string
  nombre: string
  descripcion: string | null
  /** p. ej. "250 g" */
  presentacion: string | null
  /** Pesos argentinos, IVA incluido. */
  precio: number
  disponible: boolean
  opciones: Opcion[]
  max_por_pedido: number
  /** Foto del producto (bucket público 'tienda'). null: la web usa su dibujo. */
  imagen_url: string | null
}

export const TIPOS_PROMO = ['porcentaje', 'monto', 'envio_gratis', 'lleva_paga'] as const
export type TipoPromo = (typeof TIPOS_PROMO)[number]

/** Promo automática que la web muestra (las de código no se publican). */
export type PromoPublica = {
  id: string
  nombre: string
  descripcion: string | null
  tipo: TipoPromo
  /** % (porcentaje) o pesos (monto). */
  valor: number
  lleva: number | null
  paga: number | null
  /** null = vale para todo el pedido. */
  producto_id: string | null
  min_unidades: number
  hasta: string | null
}

export type DatosPago = {
  alias: string | null
  cbu: string | null
  titular: string | null
  banco: string | null
  cuit: string | null
}

export type DatosRetiro = {
  direccion: string | null
  horario: string | null
  indicaciones: string | null
  /** Franjas para elegir cuándo retirar ("Mañana (9 a 13)"). Vacío = no se pregunta. */
  franjas: string[]
  /** Hasta cuántos días adelante se puede elegir (0 = solo hoy). */
  dias_franja: number
}

/** Envío a domicilio (Uber Envíos u otro). Si no está habilitado, solo retiro. */
export type DatosEnvio = {
  habilitado: boolean
  /** Pesos que se suman al total del pedido. 0 = sin cargo. */
  costo: number
  /** Hasta dónde llegan, en palabras: "San Miguel de Tucumán y Yerba Buena". */
  zona: string | null
  indicaciones: string | null
  /** 'fijo': siempre `costo`. 'distancia': `costo` + `costo_km` por km, hasta `radio_km`. */
  modo: 'fijo' | 'distancia'
  costo_km: number
  radio_km: number
}

/** Horario en que la web toma pedidos (hora argentina). Fuera de horario la venta se pausa sola. */
export type HorarioVenta = {
  activo: boolean
  /** 0 = domingo … 6 = sábado */
  dias: number[]
  desde: string // "09:00"
  hasta: string // "21:00"
}

/** Cotización de envío por distancia. */
export type CotizacionEnvio =
  | { ok: true; costo: number; distancia_km: number }
  | { ok: false; motivo: 'no_encontrada' | 'fuera_de_zona' | 'sin_origen'; error: string }

export type TipoEntrega = 'retiro' | 'envio'

export type Catalogo = {
  version: typeof CONTRATO_VERSION
  /** Interruptor general de la sucursal: si es false no se aceptan ventas. */
  venta_habilitada: boolean
  /** Aviso opcional para mostrar arriba del formulario. */
  mensaje: string | null
  /** La venta está activa pero ahora está fuera del horario de la web (mensaje = horario). */
  fuera_de_horario: boolean
  productos: Producto[]
  pago: DatosPago
  /** Formato internacional, solo dígitos (10 a 15): 549381XXXXXXX */
  whatsapp: string | null
  retiro: DatosRetiro
  envio: DatosEnvio
  /** Horas que se reserva un pedido sin pagar antes de cancelarse. */
  vencimiento_horas: number
  /** Promos automáticas vigentes. Se aplica una por pedido: la que más descuenta. */
  promos: PromoPublica[]
  /** Si hay códigos de descuento vigentes (la web muestra el campo). */
  acepta_codigos: boolean
  /** Medios de pago online de la sucursal (además de la transferencia). */
  pago_online: { mercadopago: boolean }
  /** Porcentaje de descuento por pagar con transferencia, sobre los productos (0 = sin descuento). */
  descuento_transferencia: number
  /** Días que se pueden elegir para retirar (vacío si la sucursal no ofrece franjas). */
  dias_retiro: Array<{ dia: string; etiqueta: string }>
}

/* ------------------------------------------------------------------ */
/* Ventas (contrato)                                                   */
/* ------------------------------------------------------------------ */

export type ItemVenta = {
  /** Para "Repetir pedido" (el id del producto es público, está en el catálogo). */
  producto_id: string | null
  /** { [opcion.id]: valor.id } tal como se eligió. */
  opciones: Record<string, string>
  nombre: string
  /** Opciones elegidas en texto: "Molido para espresso" */
  detalle: string | null
  cantidad: number
  precio_unitario: number
  subtotal: number
}

/** Lo que se devuelve a la landing. Nunca incluye el teléfono ni el email. */
export type VentaPublica = {
  /** Código humano, p. ej. "WEB-SF-0042" */
  codigo: string
  estado: EstadoVenta
  total: number
  items: ItemVenta[]
  /** Solo el nombre de pila. */
  cliente_nombre: string
  creado_at: string
  pagado_at: string | null
  retirado_at: string | null
  cancelado_at: string | null
  vence_at: string
  pago: DatosPago
  whatsapp: string | null
  retiro: DatosRetiro
  /** Cómo se entrega. Sin la dirección: el ticket no lleva datos personales. */
  entrega: {
    tipo: TipoEntrega
    costo_envio: number
    seguimiento_url: string | null
    enviado_at: string | null
  }
  /** Descuento aplicado (ya restado del total). null si no hubo. */
  descuento: { monto: number; promo: string | null } | null
  /** Medios de pago online de la sucursal (el ticket muestra "Pagar con Mercado Pago"). */
  pago_online: { mercadopago: boolean }
  /**
   * Descuento por pagar con transferencia (ya restado de `total`). null si no hubo.
   * Con Mercado Pago se paga `total_mercadopago` (sin este descuento).
   */
  descuento_transferencia: { porcentaje: number; monto: number } | null
  /** Lo que cobra Mercado Pago: el total sin el descuento por transferencia. */
  total_mercadopago: number
  /** Cómo se pagó (null mientras está pendiente). */
  pago_metodo: PagoMetodo | null
  /** Cuándo dijo que pasa a retirar ("Mié 10/12 · Tarde (16 a 20)"). */
  retiro_franja: string | null
  /** Cuándo quedó listo para retirar. */
  listo_at: string | null
}

export type PagoMetodo = 'transferencia' | 'mercadopago'

/** Respuesta 200 de POST /api/tienda/publico/ventas/{codigo}/pago */
export type LinkPagoRespuesta = { url: string }

/** Teléfono argentino tal como lo escribe la gente: "381 555-1234", "+54 9 381 5551234". */
export const TELEFONO_REGEX = /^[+]?[\d\s()-]{8,20}$/

export type ItemPedido = {
  producto_id: string
  cantidad: number
  /** { [opcion.id]: valor.id }, p. ej. { molienda: "espresso" } */
  opciones: Record<string, string>
}

export type Entrega = {
  tipo: TipoEntrega
  direccion: string | null
  referencias: string | null
}

export type Cliente = {
  nombre: string
  telefono: string
  email: string | null
}

/** Body de POST /api/tienda/publico/ventas */
export type CrearVentaBody = {
  /** UUID generado por la landing; repetir la llamada con la misma clave no duplica la venta. */
  idempotency_key: string
  items: ItemPedido[]
  cliente: Cliente
  nota: string | null
  origen: 'landing'
  /** Opcional: sin entrega es retiro en el local. */
  entrega?: Entrega
  /** Código de descuento que escribió el cliente (opcional). */
  codigo_promo?: string | null
  /** Cuándo pasa a retirar (si la sucursal ofrece franjas). */
  retiro_franja?: { dia: string; franja: string }
}

/** Respuesta 201 (o 200 si es una repetición idempotente) */
export type CrearVentaRespuesta = {
  venta: VentaPublica
  /** Secreto para consultar el estado. Acá se guarda solo su hash. */
  token: string
}

/** Respuesta 200 de GET /api/tienda/publico/ventas/{codigo} */
export type ConsultarVentaRespuesta = { venta: VentaPublica }

/* ------------------------------------------------------------------ */
/* Errores (contrato)                                                  */
/* ------------------------------------------------------------------ */

export const CODIGOS_ERROR = [
  'no_autorizado', // 401: falta o no coincide el secreto
  'datos_invalidos', // 400: body mal formado; `campo` indica cuál
  'opcion_invalida', // 400: una opción requerida falta o no existe
  'venta_deshabilitada', // 409: la sucursal apagó la venta web
  'producto_no_disponible', // 409: producto inexistente, sin stock o sin precio
  'demasiados_pedidos', // 429: límite de pedidos pendientes por teléfono
  'no_encontrada', // 404: código inexistente o token incorrecto (misma respuesta a propósito)
  'pago_no_disponible', // 409: la sucursal no cobra online o la venta ya no se puede pagar
  'error_interno', // 500
] as const
export type CodigoError = (typeof CODIGOS_ERROR)[number]

export function esCodigoError(v: unknown): v is CodigoError {
  return typeof v === 'string' && (CODIGOS_ERROR as readonly string[]).includes(v)
}

export type ErrorRespuesta = {
  error: string
  codigo: CodigoError
  /** Ruta del dato con problema ("cliente.telefono", "items.0.cantidad"). Se omite si no aplica. */
  campo?: string
}

/** Status HTTP que corresponde a cada código de error. */
export const STATUS_POR_ERROR: Record<CodigoError, number> = {
  no_autorizado: 401,
  datos_invalidos: 400,
  opcion_invalida: 400,
  venta_deshabilitada: 409,
  producto_no_disponible: 409,
  demasiados_pedidos: 429,
  no_encontrada: 404,
  pago_no_disponible: 409,
  error_interno: 500,
}

/* ------------------------------------------------------------------ */
/* Configuración guardada en app_settings (key = 'tienda')             */
/* ------------------------------------------------------------------ */

export type TiendaConfig = {
  venta_habilitada: boolean
  mensaje: string | null
  pago: DatosPago
  whatsapp: string | null
  retiro: DatosRetiro
  envio: DatosEnvio
  vencimiento_horas: number
  horario: HorarioVenta
  /** Porcentaje de descuento por pagar con transferencia (0 = sin descuento). Solo lo cambia un socio. */
  descuento_transferencia: number
}

/* ------------------------------------------------------------------ */
/* Filas de las tablas                                                 */
/* ------------------------------------------------------------------ */

/** numeric de Postgres: PostgREST lo manda como number, pero por las dudas aceptamos string. */
type Numerico = number | string

export type TiendaProductoRow = {
  id: string
  slug: string
  nombre: string
  descripcion: string | null
  presentacion: string | null
  precio: Numerico
  disponible: boolean
  opciones: unknown
  max_por_pedido: number
  orden: number
  created_at: string
  updated_at: string
  // 20261208_tienda_productos_promos.sql
  imagen_url?: string | null
  activo?: boolean
  // 20261212_tienda_stock_fudo.sql: producto de Fudo del que salen precio y stock
  fudo_product_id?: string | null
}

export type TiendaPromoRow = {
  id: string
  nombre: string
  descripcion: string | null
  tipo: TipoPromo
  valor: Numerico
  lleva: number | null
  paga: number | null
  producto_id: string | null
  codigo: string | null
  min_unidades: number
  desde: string | null
  hasta: string | null
  activa: boolean
  usos_max: number | null
  usos: number
  created_at: string
  updated_at: string
}

export type TiendaVentaRow = {
  id: string
  numero: number
  codigo: string
  token_hash: string
  idempotency_key: string
  estado: EstadoVenta
  cliente_nombre: string
  cliente_telefono: string
  cliente_email: string | null
  nota: string | null
  total: Numerico
  origen: string
  vence_at: string
  pagado_at: string | null
  pagado_por: string | null
  retirado_at: string | null
  retirado_por: string | null
  cancelado_at: string | null
  cancelado_por: string | null
  motivo_cancelacion: string | null
  created_at: string
  updated_at: string
  // Envíos (20261207_tienda_envios.sql): pueden faltar si la migración no corrió
  entrega_tipo?: TipoEntrega
  entrega_direccion?: string | null
  entrega_referencias?: string | null
  costo_envio?: Numerico
  seguimiento_url?: string | null
  enviado_at?: string | null
  enviado_por?: string | null
  // Promos (20261208_tienda_productos_promos.sql)
  descuento?: Numerico
  promo_nombre?: string | null
  codigo_promo?: string | null
  // Mercado Pago (20261209_tienda_mercadopago.sql)
  pago_metodo?: PagoMetodo | null
  mp_preference_id?: string | null
  mp_payment_id?: string | null
  // 20261211_tienda_descuento_transferencia.sql
  descuento_transferencia?: Numerico
  descuento_transferencia_pct?: number | null
  // 20261210_tienda_listo_franjas_envio.sql
  listo_at?: string | null
  listo_por?: string | null
  retiro_franja?: string | null
  entrega_distancia_km?: Numerico | null
}

export type TiendaVentaItemRow = {
  id: string
  venta_id: string
  producto_id: string | null
  nombre: string
  detalle: string | null
  opciones: unknown
  cantidad: number
  precio_unitario: Numerico
  subtotal: Numerico
  created_at: string
}

/** Respuesta de public.tienda_crear_venta() */
export type ResultadoCrearVenta =
  | { ok: true; repetida: boolean; venta_id: string; codigo: string }
  | { ok: false; codigo: string; error: string; campo: string | null }

/* ------------------------------------------------------------------ */
/* API interna del staff                                               */
/* ------------------------------------------------------------------ */

/** Venta como la ve el equipo: con teléfono, email y quién la movió. */
export type VentaStaff = {
  id: string
  codigo: string
  estado: EstadoVenta
  cliente_nombre: string
  cliente_telefono: string
  cliente_email: string | null
  nota: string | null
  total: number
  items: ItemVenta[]
  creado_at: string
  vence_at: string
  pagado_at: string | null
  pagado_por_nombre: string | null
  retirado_at: string | null
  retirado_por_nombre: string | null
  cancelado_at: string | null
  cancelado_por_nombre: string | null
  motivo_cancelacion: string | null
  entrega_tipo: TipoEntrega
  entrega_direccion: string | null
  entrega_referencias: string | null
  costo_envio: number
  seguimiento_url: string | null
  enviado_at: string | null
  enviado_por_nombre: string | null
  descuento: number
  promo_nombre: string | null
  codigo_promo: string | null
  /** Descuento por transferencia (ya restado del total) y su porcentaje. */
  descuento_transferencia: number
  descuento_transferencia_pct: number
  pago_metodo: PagoMetodo | null
  mp_payment_id: string | null
  retiro_franja: string | null
  listo_at: string | null
  listo_por_nombre: string | null
  entrega_distancia_km: number | null
}

/** GET /api/tienda/ventas */
export type RespuestaVentasStaff = {
  ventas: VentaStaff[]
  conteos: Record<EstadoVenta, number>
  /** Resumen del día (hora argentina): pedidos hechos hoy y lo cobrado hoy. */
  hoy: { pedidos: number; cobrado: number; cobrado_mp: number }
}

/** PATCH /api/tienda/ventas/[id] */
export type CambioEstadoBody = {
  estado: Exclude<EstadoVenta, 'pendiente_pago'>
  motivo?: string | null
  /** Al pasar a 'en_camino': link de seguimiento del envío (opcional). */
  seguimiento_url?: string | null
}

export type ProductoStaff = {
  id: string
  slug: string
  nombre: string
  descripcion: string | null
  presentacion: string | null
  precio: number
  disponible: boolean
  max_por_pedido: number
  orden: number
  imagen_url: string | null
  activo: boolean
  /** Tiene opciones (como la molienda del café). */
  con_opciones: boolean
  /** Producto de Fudo del que salen precio y stock (null = precio y stock a mano). */
  fudo_product_id: string | null
  /** Lo que dice Fudo ahora (null si no está vinculado o Fudo no respondió). */
  fudo: { nombre: string; precio: number; stock: number | null } | null
}

/** Promo como la ve el equipo (incluye las de código y las vencidas). */
export type PromoStaff = Omit<TiendaPromoRow, 'valor'> & { valor: number; producto_nombre: string | null }

/** Body de POST /api/tienda/promos y PATCH /api/tienda/promos/[id] */
export type PromoBody = {
  nombre?: string
  descripcion?: string | null
  tipo?: TipoPromo
  valor?: number
  lleva?: number | null
  paga?: number | null
  producto_id?: string | null
  codigo?: string | null
  min_unidades?: number
  desde?: string | null
  hasta?: string | null
  activa?: boolean
  usos_max?: number | null
}

/** Body de POST /api/tienda/productos */
export type NuevoProductoBody = {
  nombre: string
  descripcion?: string | null
  presentacion?: string | null
  precio: number
  max_por_pedido?: number
}

/** GET y PATCH /api/tienda/config */
/** La tienda como la ve el cliente ahora. */
export type EstadoWeb = {
  /** Tienda de la sucursal en la landing. */
  url: string
  /** Raíz de la landing (para armar links a un producto). */
  sitio: string
  /** Id de la sucursal en la landing. */
  sucursal: string
  estado: 'abierta' | 'pausada' | 'fuera_de_horario'
  /** "Tomamos pedidos …" si hay horario activo. */
  horario: string | null
}

export type RespuestaConfigStaff = {
  config: TiendaConfig
  web: EstadoWeb
  productos: ProductoStaff[]
  /** Prefijo de los códigos de esta sucursal (env TIENDA_PREFIJO_CODIGO). */
  prefijo: string
  /** Si TIENDA_API_SECRET está cargado (nunca se devuelve el valor). */
  secreto_configurado: boolean
  /** Mercado Pago: si hay Access Token, si es de prueba y si se validan las firmas del webhook. */
  mercadopago: { configurado: boolean; prueba: boolean; firma: boolean }
  /** Si quien pide puede cambiar los datos de cobro (pago y whatsapp): solo un socio. */
  puede_editar_cobro: boolean
}

export type ConfigPatchBody = {
  config?: Partial<Omit<TiendaConfig, 'pago' | 'retiro' | 'envio' | 'horario'>> & {
    horario?: Partial<HorarioVenta>
    pago?: Partial<DatosPago>
    retiro?: Partial<DatosRetiro>
    envio?: Partial<DatosEnvio>
  }
  productos?: Array<{
    id: string
    precio?: number
    disponible?: boolean
    nombre?: string
    descripcion?: string | null
    presentacion?: string | null
    max_por_pedido?: number
    activo?: boolean
  }>
}
