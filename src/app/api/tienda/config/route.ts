import { NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { isSocio } from '@/lib/roles'
import { requireRolActivo, tiendaSecretoConfigurado } from '@/lib/tienda/auth'
import { mpConfigurado, mpModoPrueba } from '@/lib/tienda/mercadopago'
import {
  aplicarPatchConfig,
  aProductoStaff,
  auditoriaCambioCobro,
  cambiaAlgoMasQueCobro,
  camposCobroCambiados,
  configParaAuditoria,
  leerConfig,
  leerProductos,
  MENSAJE_SOLO_SOCIO_COBRO,
  prefijoCodigo,
  SETTINGS_KEY,
  validarPatchProductos,
} from '@/lib/tienda/config'
import { estadoWeb } from '@/lib/tienda/web'
import { aplicarFudo, leerProductoFudo } from '@/lib/tienda/fudo-stock'
import { faltaMigracion, MENSAJE_FALTA_MIGRACION, tiendaAdmin, type TiendaDb } from '@/lib/tienda/db'
import { detalleError } from '@/lib/tienda/respuestas'
import type { RespuestaConfigStaff } from '@/lib/tienda/tipos'

// ---------------------------------------------------------------------------
// GET   /api/tienda/config — ajustes de la tienda web + productos
// PATCH /api/tienda/config — body { config?: {...parcial}, productos?: [{ id, ...cambios }] }
// ---------------------------------------------------------------------------
// Solo socio y encargado. Los datos de cobro (pago.* y whatsapp) los cambia
// solo un socio: si un encargado los manda distintos, 403. La config vive en
// app_settings (key 'tienda'); los productos en tienda_productos. Nunca
// devuelve el valor de TIENDA_API_SECRET: solo si está configurado.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const ROLES = ['socio', 'encargado'] as const

async function armarRespuesta(admin: TiendaDb, role: string): Promise<RespuestaConfigStaff> {
  const [config, filas] = await Promise.all([leerConfig(admin), leerProductos(admin)])
  // Los vinculados a Fudo muestran el precio y el stock de Fudo (y el precio se copia).
  const conFudo = await aplicarFudo(admin, filas)
  const productos = await Promise.all(
    filas.map(async (fila, i) => {
      const base = aProductoStaff(fila)
      if (!fila.fudo_product_id) return base
      const p = await leerProductoFudo(fila.fudo_product_id)
      return {
        ...base,
        precio: Number(conFudo[i].precio) || base.precio,
        fudo: p ? { nombre: p.nombre, precio: p.precio, stock: p.stock } : null,
      }
    }),
  )
  return {
    config,
    web: estadoWeb(config),
    productos,
    prefijo: prefijoCodigo(),
    secreto_configurado: tiendaSecretoConfigurado(),
    mercadopago: {
      configurado: mpConfigurado(),
      prueba: mpModoPrueba(),
      firma: Boolean(process.env.MP_WEBHOOK_SECRET?.trim()),
    },
    puede_editar_cobro: isSocio(role),
  }
}

function errorServidor(err: unknown, donde: string) {
  if (faltaMigracion(err)) {
    return NextResponse.json({ error: MENSAJE_FALTA_MIGRACION, migracion_pendiente: true }, { status: 503 })
  }
  console.error(`[tienda] ${donde}:`, detalleError(err))
  return NextResponse.json({ error: 'No se pudieron leer o guardar los ajustes de la tienda' }, { status: 500 })
}

export async function GET() {
  const auth = await requireRolActivo(ROLES)
  if (auth.response) return auth.response
  try {
    return NextResponse.json(await armarRespuesta(tiendaAdmin(), auth.user.role), {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (err) {
    return errorServidor(err, 'GET /api/tienda/config')
  }
}

export async function PATCH(request: Request) {
  const auth = await requireRolActivo(ROLES)
  if (auth.response) return auth.response
  const { user } = auth

  const body = (await request.json().catch(() => null)) as { config?: unknown; productos?: unknown } | null
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Body inválido' }, { status: 400 })

  try {
    const admin = tiendaAdmin()
    const [actual, productosActuales] = await Promise.all([leerConfig(admin), leerProductos(admin)])

    const config = aplicarPatchConfig(actual, body.config)
    if (!config.ok) return NextResponse.json({ error: config.error, campo: config.campo }, { status: 400 })

    // Datos de cobro: solo un socio (requireRolActivo ya exigió perfil activo).
    // Un encargado que pusiera su propia cuenta se quedaría con las transferencias.
    const cambiosCobro = camposCobroCambiados(actual, config.data)
    if (cambiosCobro.length > 0 && !isSocio(user.role)) {
      return NextResponse.json(
        { error: MENSAJE_SOLO_SOCIO_COBRO, campo: `config.${cambiosCobro[0]}` },
        { status: 403 },
      )
    }

    const productos = validarPatchProductos(body.productos, productosActuales)
    if (!productos.ok) return NextResponse.json({ error: productos.error, campo: productos.campo }, { status: 400 })

    // Productos primero: así "activar la venta + poner precio" en un mismo
    // guardado no deja un instante la venta abierta con el café sin precio.
    for (const p of productos.data) {
      const { error } = await admin.from('tienda_productos').update(p.cambios).eq('id', p.id)
      if (error) throw error
    }

    const configCambio = JSON.stringify(config.data) !== JSON.stringify(actual)
    if (configCambio) {
      const { error } = await admin.from('app_settings').upsert({
        key: SETTINGS_KEY,
        value: config.data,
        updated_by: user.id,
        updated_at: new Date().toISOString(),
      })
      if (error) throw error
    }

    const otrosCambios = cambiaAlgoMasQueCobro(actual, config.data) || productos.data.length > 0
    if (cambiosCobro.length > 0 || otrosCambios) {
      const { data: perfil } = await admin.from('profiles').select('first_name, last_name').eq('id', user.id).maybeSingle()
      const p = perfil as { first_name: string | null; last_name: string | null } | null
      const userName = `${p?.first_name ?? ''} ${p?.last_name ?? ''}`.trim() || null
      const base = {
        userId: user.id,
        userName,
        module: 'tienda',
        entityType: 'app_settings',
        entityId: SETTINGS_KEY,
      } as const
      // Se esperan (no fire-and-forget): el cambio de datos de cobro tiene que
      // quedar registrado. En la auditoría el CBU va enmascarado.
      const auditorias: Promise<void>[] = []
      if (cambiosCobro.length > 0) {
        auditorias.push(
          logAudit(admin, { ...base, action: 'tienda_datos_cobro', ...auditoriaCambioCobro(actual, config.data, cambiosCobro) }),
        )
      }
      if (otrosCambios) {
        const abrio = !actual.venta_habilitada && config.data.venta_habilitada
        const cerro = actual.venta_habilitada && !config.data.venta_habilitada
        auditorias.push(
          logAudit(admin, {
            ...base,
            action: 'tienda_config',
            description: abrio
              ? 'Activó la venta web'
              : cerro
                ? 'Pausó la venta web'
                : 'Cambió los ajustes de la tienda web',
            metadata: {
              antes: configParaAuditoria(actual),
              despues: configParaAuditoria(config.data),
              productos: productos.data,
            },
          }),
        )
      }
      await Promise.all(auditorias)
    }

    return NextResponse.json(await armarRespuesta(admin, user.role))
  } catch (err) {
    return errorServidor(err, 'PATCH /api/tienda/config')
  }
}
