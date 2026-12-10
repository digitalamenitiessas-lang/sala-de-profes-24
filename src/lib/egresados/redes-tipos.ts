// Tipos de redes y menciones, compartidos entre el servidor y las pantallas.

export type Red = 'instagram' | 'tiktok'

export type Verificacion = {
  estado: 'ok' | 'revisar' | 'sin_verificar'
  motivo: string
  red: Red | 'otra'
  tipo?: 'historia' | 'publicacion' | 'reel' | 'video'
  me_gusta?: number | null
  comentarios?: number | null
  publicado_at?: string | null
  miniatura?: string | null
  revisado_at: string
}

export type TarjetaRed = {
  red: Red
  usuario: string
  url: string
  nombre: string | null
  foto_url: string | null
  seguidores: number | null
  seguidos: number | null
  publicaciones: number | null
  profesional: boolean | null
  error: string | null
  actualizado_at: string | null
}

export type PublicacionMes = { hecha: boolean; fecha: string | null; permalink: string | null }

export type Mencion = {
  id: string
  tipo: 'historia' | 'publicacion'
  usuario: string | null
  egresado_id: string | null
  media_url: string | null
  media_tipo: string | null
  permalink: string | null
  texto: string | null
  me_gusta: number | null
  comentarios: number | null
  fecha: string
}

export type PanelRedes = {
  conexion: { configurado: boolean; conectada: boolean; cuenta: string; estado: string | null; revisado_at: string | null; error: string | null }
  redes: Record<string, TarjetaRed[]>
  publicacion_mes: Record<string, PublicacionMes>
  verificaciones: Record<string, Verificacion & { media_url?: string | null }>
  menciones: Mencion[]
}

export type ExtrasLibreta = {
  redes: TarjetaRed[]
  tiktok: string | null
  verificaciones: Record<string, Pick<Verificacion, 'estado' | 'motivo'>>
  publicacion_mes: PublicacionMes
}
