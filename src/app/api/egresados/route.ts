import { NextResponse } from 'next/server'
import { requireRolActivo } from '@/lib/tienda/auth'
import { auditar, nombreDe } from '@/lib/tienda/staff'
import { SITIO_WEB } from '@/lib/tienda/web'
import { faltaMigracion } from '@/lib/tienda/db'
import { llamarCentral, modoEgresados, respuestaError, sucursalActual } from '@/lib/egresados/central'
import { devolverCafeClub } from '@/lib/egresados/stock-club'
import {
  canjesDeSucursal,
  db,
  ErrorEgresados,
  fotoUrl,
  hashReglamento,
  hoyAr,
  leerConfigEgresados,
  mantenimiento,
  reglamentoVigente,
} from '@/lib/egresados/nucleo'
import { mandarInvitacion } from '@/lib/egresados/emails'
import { avisar, avisarATodos } from '@/lib/egresados/push'
import type { CanjeStaff, ContenidoStaff, EgresadoStaff, PanelEgresados, TipoCanje, SucursalEgresados } from '@/lib/egresados/tipos'

// ---------------------------------------------------------------------------
// /api/egresados — panel del equipo.
// GET: en Santa Fe todo el padrón; en la 24 solo los canjes de la sucursal.
// POST { accion }: alta, editar, estado, reinvitar, contenido, permiso,
// reglamento, config, anular_canje, nuevo_qr. Solo en Santa Fe.
// Gestión: socio y encargado. Reglamento y config: solo socio.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const ROLES_VER = ['socio', 'encargado', 'barista', 'runner'] as const
const ROLES_GESTION = ['socio', 'encargado'] as const

export async function GET() {
  const auth = await requireRolActivo(ROLES_VER)
  if (auth.response) return auth.response
  try {
    if (modoEgresados() === 'sucursal') {
      const r = await llamarCentral<{ canjes: CanjeStaff[] }>('historial', {})
      const body: PanelEgresados = { modo: 'sucursal', canjes: r.canjes, sitio: SITIO_WEB }
      return NextResponse.json(body)
    }
    const admin = db()
    await mantenimiento(admin)
    const inicioMes = `${hoyAr().slice(0, 8)}01T03:00:00.000Z`
    const [lista, conts, canjes, config, regl, acepts, permisos, mes] = await Promise.all([
      admin.from('egresados').select('id, nombre, email, telefono, instagram, foto_path, tipo, estado, motivo_estado, vence_el, notas, created_at, plan, plan_hasta, origen').order('nombre'),
      admin
        .from('egresados_contenidos')
        .select('id, egresado_id, estado, vence_at, link, enviado_at, nota, egresados(nombre, instagram), egresados_canjes(tipo, sucursal, created_at)')
        .in('estado', ['pendiente', 'enviado', 'vencido', 'rechazado'])
        .order('vence_at', { ascending: true })
        .limit(200),
      canjesDeSucursal(null, 150),
      leerConfigEgresados(admin),
      reglamentoVigente(admin),
      admin.from('egresados_aceptaciones').select('egresado_id, version').order('aceptado_at', { ascending: false }),
      admin
        .from('egresados_permisos')
        .select('id, egresado_id, fecha, acompanante, usado, egresados(nombre)')
        .gte('fecha', hoyAr())
        .order('fecha'),
      admin.from('egresados_canjes').select('egresado_id, monto, created_at').eq('anulado', false).gte('created_at', inicioMes),
    ])
    if (lista.error) throw lista.error

    const version = new Map<string, number>()
    for (const a of (acepts.data ?? []) as { egresado_id: string; version: number }[]) {
      if (!version.has(a.egresado_id)) version.set(a.egresado_id, a.version)
    }
    const pendientes = new Map<string, number>()
    for (const c of (conts.data ?? []) as { egresado_id: string; estado: string }[]) {
      if (c.estado === 'pendiente' || c.estado === 'vencido') pendientes.set(c.egresado_id, (pendientes.get(c.egresado_id) ?? 0) + 1)
    }
    const porMes = new Map<string, { n: number; monto: number }>()
    for (const c of (mes.data ?? []) as { egresado_id: string; monto: number }[]) {
      const x = porMes.get(c.egresado_id) ?? { n: 0, monto: 0 }
      x.n++
      x.monto += Number(c.monto ?? 0)
      porMes.set(c.egresado_id, x)
    }
    const ultimo = new Map<string, string>()
    for (const c of canjes) if (!c.anulado && !ultimo.has(c.egresado_id)) ultimo.set(c.egresado_id, c.created_at)

    const filas = (lista.data ?? []) as (Omit<EgresadoStaff, 'foto_url' | 'reglamento_version' | 'canjes_mes' | 'monto_mes' | 'contenidos_pendientes' | 'ultimo_canje'> & { foto_path: string | null })[]
    const egresados: EgresadoStaff[] = await Promise.all(
      filas.map(async ({ foto_path, ...e }) => ({
        ...e,
        foto_url: await fotoUrl(foto_path, admin),
        reglamento_version: version.get(e.id) ?? null,
        canjes_mes: porMes.get(e.id)?.n ?? 0,
        monto_mes: porMes.get(e.id)?.monto ?? 0,
        contenidos_pendientes: pendientes.get(e.id) ?? 0,
        ultimo_canje: ultimo.get(e.id) ?? null,
      })),
    )

    const contenidos: ContenidoStaff[] = ((conts.data ?? []) as Record<string, unknown>[]).map((r) => {
      const e = r.egresados as { nombre: string; instagram: string | null } | null
      const c = r.egresados_canjes as { tipo: TipoCanje; sucursal: SucursalEgresados; created_at: string } | null
      return {
        id: r.id as string,
        egresado_id: r.egresado_id as string,
        egresado: e?.nombre ?? '',
        instagram: e?.instagram ?? null,
        estado: r.estado as ContenidoStaff['estado'],
        vence_at: r.vence_at as string,
        link: (r.link as string | null) ?? null,
        enviado_at: (r.enviado_at as string | null) ?? null,
        nota: (r.nota as string | null) ?? null,
        canje: c ? { tipo: c.tipo, sucursal: c.sucursal, fecha: c.created_at } : null,
      }
    })

    const body: PanelEgresados = {
      modo: 'central',
      lista: egresados,
      contenidos,
      canjes,
      config,
      reglamento: regl,
      permisos: ((permisos.data ?? []) as Record<string, unknown>[]).map((p) => ({
        id: p.id as string,
        egresado_id: p.egresado_id as string,
        egresado: (p.egresados as { nombre: string } | null)?.nombre ?? '',
        fecha: p.fecha as string,
        acompanante: (p.acompanante as string | null) ?? null,
        usado: Boolean(p.usado),
      })),
      sitio: SITIO_WEB,
    }
    return NextResponse.json(body)
  } catch (e) {
    if (faltaMigracion(e)) {
      return NextResponse.json({ error: 'Falta aplicar la migración 20261213_egresados.sql en la base de Santa Fe.' }, { status: 503 })
    }
    return respuestaError(e)
  }
}

type Body = Record<string, unknown> & { accion?: string }

function texto(v: unknown, max = 200): string | null {
  const t = typeof v === 'string' ? v.trim() : ''
  return t ? t.slice(0, max) : null
}

function fecha(v: unknown): string | null {
  const t = texto(v, 10)
  return t && /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null
}

export async function POST(request: Request) {
  const auth = await requireRolActivo(ROLES_GESTION)
  if (auth.response) return auth.response
  if (modoEgresados() === 'sucursal') {
    return NextResponse.json({ error: 'El padrón se maneja desde la Sala de Profes de Santa Fe.' }, { status: 400 })
  }
  const b = ((await request.json().catch(() => null)) ?? {}) as Body
  const admin = db()
  const quien = (await nombreDe(admin, auth.user.id)) ?? 'Equipo'
  const esSocio = auth.user.role === 'socio'

  try {
    switch (b.accion) {
      case 'alta': {
        const nombre = texto(b.nombre, 120)
        const email = texto(b.email, 160)?.toLowerCase() ?? null
        const tipo = b.tipo === 'egresado' ? 'egresado' : 'abanderado'
        if (!nombre || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ErrorEgresados('Completá nombre y un email válido.')
        if (tipo === 'abanderado') {
          const { cupo } = await leerConfigEgresados(admin)
          const { count } = await admin.from('egresados').select('id', { count: 'exact', head: true }).eq('tipo', 'abanderado').in('estado', ['invitado', 'activo', 'suspendido'])
          if ((count ?? 0) >= cupo) throw new ErrorEgresados(`Ya están los ${cupo} abanderados del cupo. Dá de baja a alguien o subí el cupo.`, 409)
        }
        const { data, error } = await admin
          .from('egresados')
          .insert({
            nombre,
            email,
            telefono: texto(b.telefono, 40),
            instagram: texto(b.instagram, 60)?.replace(/^@/, '') ?? null,
            tipo,
            vence_el: fecha(b.vence_el),
            notas: texto(b.notas, 500),
            creado_por: auth.user.id,
          })
          .select('id')
          .single()
        if (error) {
          if ((error as { code?: string }).code === '23505') throw new ErrorEgresados('Ya hay alguien con ese email.', 409)
          throw error
        }
        const id = (data as { id: string }).id
        const enviado = await mandarInvitacion({ email, nombre, tipo })
        await auditar(admin, auth.user.id, 'egresado_alta', 'egresado', id, `Sumó a ${nombre} como ${tipo}`)
        return NextResponse.json({ ok: true, id, invitacion: enviado })
      }

      case 'editar': {
        const id = texto(b.id, 40)
        if (!id) throw new ErrorEgresados('Falta la persona.')
        const cambios: Record<string, unknown> = { updated_at: new Date().toISOString() }
        if ('nombre' in b) cambios.nombre = texto(b.nombre, 120) ?? undefined
        if ('email' in b) cambios.email = texto(b.email, 160)?.toLowerCase() ?? undefined
        if ('telefono' in b) cambios.telefono = texto(b.telefono, 40)
        if ('instagram' in b) cambios.instagram = texto(b.instagram, 60)?.replace(/^@/, '') ?? null
        if ('vence_el' in b) cambios.vence_el = fecha(b.vence_el)
        if ('notas' in b) cambios.notas = texto(b.notas, 500)
        if ('tipo' in b) cambios.tipo = b.tipo === 'egresado' ? 'egresado' : 'abanderado'
        const { error } = await admin.from('egresados').update(cambios).eq('id', id)
        if (error) {
          if ((error as { code?: string }).code === '23505') throw new ErrorEgresados('Ya hay alguien con ese email.', 409)
          throw error
        }
        return NextResponse.json({ ok: true })
      }

      case 'estado': {
        const id = texto(b.id, 40)
        const estado = b.estado
        if (!id || !['activo', 'suspendido', 'baja'].includes(String(estado))) throw new ErrorEgresados('Estado inválido.')
        const { data: actual } = await admin.from('egresados').select('nombre, estado').eq('id', id).maybeSingle()
        const a = actual as { nombre: string; estado: string } | null
        if (!a) throw new ErrorEgresados('No encontramos a esa persona.', 404)
        let nuevo = String(estado)
        const motivo = texto(b.motivo, 200)
        if ((nuevo === 'suspendido' || nuevo === 'baja') && (motivo ?? '').length < 5)
          throw new ErrorEgresados(nuevo === 'baja' ? 'Escribí el motivo de la baja.' : 'Escribí el motivo de la suspensión.')
        if (nuevo === 'activo') {
          // Al reactivar se perdonan los incumplimientos viejos (si no, se volvería a suspender sola).
          await admin.from('egresados_contenidos').update({ estado: 'perdonado', revisado_por: quien, revisado_at: new Date().toISOString() }).eq('egresado_id', id).in('estado', ['vencido', 'rechazado'])
          const { count } = await admin.from('egresados_aceptaciones').select('id', { count: 'exact', head: true }).eq('egresado_id', id)
          if (!count) nuevo = 'invitado'
        }
        const { error } = await admin
          .from('egresados')
          .update({ estado: nuevo, motivo_estado: nuevo === 'suspendido' || nuevo === 'baja' ? motivo : null, updated_at: new Date().toISOString() })
          .eq('id', id)
        if (error) throw error
        if (nuevo === 'baja') await admin.from('egresados_sesiones').delete().eq('egresado_id', id)
        if (nuevo === 'activo' && a.estado !== 'activo') {
          void avisar(id, { titulo: 'Tu libreta está activa de nuevo ✓', cuerpo: 'Ya podés volver a usar tus beneficios. ¡Te esperamos!' }, admin)
        }
        await auditar(admin, auth.user.id, 'egresado_estado', 'egresado', id, `${a.nombre}: ${a.estado} → ${nuevo}`)
        return NextResponse.json({ ok: true, estado: nuevo })
      }

      case 'reinvitar': {
        const id = texto(b.id, 40)
        const { data } = await admin.from('egresados').select('nombre, email, tipo').eq('id', id ?? '').maybeSingle()
        const e = data as { nombre: string; email: string; tipo: 'abanderado' | 'egresado' } | null
        if (!e) throw new ErrorEgresados('No encontramos a esa persona.', 404)
        const enviado = await mandarInvitacion(e)
        if (!enviado) throw new ErrorEgresados('No se pudo mandar el mail. Revisá el email.', 502)
        return NextResponse.json({ ok: true })
      }

      case 'nuevo_qr': {
        const id = texto(b.id, 40)
        const nuevo = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')
        const { error } = await admin.from('egresados').update({ qr_secreto: nuevo }).eq('id', id ?? '')
        if (error) throw error
        await admin.from('egresados_sesiones').delete().eq('egresado_id', id ?? '')
        return NextResponse.json({ ok: true })
      }

      case 'contenido': {
        const id = texto(b.id, 40)
        const decision = String(b.decision)
        if (!id || !['aprobado', 'rechazado', 'perdonado'].includes(decision)) throw new ErrorEgresados('Decisión inválida.')
        const { error } = await admin
          .from('egresados_contenidos')
          .update({ estado: decision, nota: texto(b.nota, 300), revisado_por: quien, revisado_at: new Date().toISOString() })
          .eq('id', id)
        if (error) throw error
        await mantenimiento(admin)
        const { data: dueño } = await admin.from('egresados_contenidos').select('egresado_id').eq('id', id).maybeSingle()
        const eid = (dueño as { egresado_id: string } | null)?.egresado_id
        if (eid && decision === 'aprobado') void avisar(eid, { titulo: '¡Publicación aprobada! 🙌', cuerpo: 'Gracias por contar tu experiencia en La Vieja Escuela.' }, admin)
        if (eid && decision === 'rechazado') {
          void avisar(eid, { titulo: 'Hay que corregir una publicación', cuerpo: `${texto(b.nota, 160) ?? 'Mirá el detalle en tu libreta.'} Podés mandar otro link.` }, admin)
        }
        return NextResponse.json({ ok: true })
      }

      case 'permiso': {
        const egresado_id = texto(b.egresado_id, 40)
        const f = fecha(b.fecha)
        if (!egresado_id || !f) throw new ErrorEgresados('Elegí la persona y la fecha.')
        if (f < hoyAr()) throw new ErrorEgresados('La fecha ya pasó.')
        const { error } = await admin.from('egresados_permisos').insert({
          egresado_id,
          fecha: f,
          acompanante: texto(b.acompanante, 120),
          nota: texto(b.nota, 300),
          autorizado_por: quien,
        })
        if (error) throw error
        await auditar(admin, auth.user.id, 'egresado_permiso', 'egresado', egresado_id, `Permiso del Director para el ${f}`)
        void avisar(egresado_id, {
          titulo: 'Tenés permiso del Director 🎓',
          cuerpo: `Podés venir con ${texto(b.acompanante, 60) ?? 'un acompañante'} el ${f.split('-').reverse().join('/')}.`,
        }, admin)
        return NextResponse.json({ ok: true })
      }

      case 'borrar_permiso': {
        const { error } = await admin.from('egresados_permisos').delete().eq('id', texto(b.id, 40) ?? '').eq('usado', false)
        if (error) throw error
        return NextResponse.json({ ok: true })
      }

      case 'reglamento': {
        if (!esSocio) throw new ErrorEgresados('El reglamento lo publica un socio.', 403)
        const titulo = texto(b.titulo, 160)
        const cuerpo = typeof b.texto === 'string' ? b.texto.trim().slice(0, 30_000) : ''
        if (!titulo || cuerpo.length < 50) throw new ErrorEgresados('Completá el título y el texto del reglamento.')
        const vigente = await reglamentoVigente(admin)
        const hash = hashReglamento(titulo, cuerpo)
        if (vigente?.hash === hash) throw new ErrorEgresados('El texto es igual al vigente: no hay nada que publicar.')
        const version = (vigente?.version ?? 0) + 1
        const { error } = await admin.from('egresados_reglamentos').insert({ version, titulo, texto: cuerpo, hash, creado_por: quien })
        if (error) throw error
        await auditar(admin, auth.user.id, 'egresados_reglamento', 'egresados_reglamento', String(version), `Publicó la versión ${version} del reglamento`)
        void avisarATodos({ titulo: 'Hay un reglamento nuevo', cuerpo: 'Abrí tu libreta para leerlo y aceptarlo. Sin eso no se pueden usar los beneficios.' }, admin)
        return NextResponse.json({ ok: true, version })
      }

      case 'config': {
        if (!esSocio) throw new ErrorEgresados('Los ajustes los cambia un socio.', 403)
        const n = (v: unknown, min: number, max: number) => {
          const x = Math.round(Number(v))
          return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : undefined
        }
        const { error } = await admin
          .from('egresados_config')
          .update({
            cupo: n(b.cupo, 1, 500),
            horas_contenido: n(b.horas_contenido, 1, 24 * 14),
            vencidas_para_suspender: n(b.vencidas_para_suspender, 0, 20),
            updated_at: new Date().toISOString(),
          })
          .eq('id', 1)
        if (error) throw error
        return NextResponse.json({ ok: true })
      }

      case 'anular_canje': {
        const id = texto(b.id, 40)
        const { data, error } = await admin.from('egresados_canjes').update({ anulado: true, anulado_por: quien }).eq('id', id ?? '').select('id, permiso_id, tipo, sucursal').maybeSingle()
        if (error) throw error
        const c = data as { id: string; permiso_id: string | null; tipo: string; sucursal: string } | null
        if (!c) throw new ErrorEgresados('No encontramos ese canje.', 404)
        await admin.from('egresados_contenidos').delete().eq('canje_id', c.id).in('estado', ['pendiente', 'vencido'])
        if (c.permiso_id) await admin.from('egresados_permisos').update({ usado: false }).eq('id', c.permiso_id)
        // Café del Club: lo descontado del stock vuelve (solo el de este local; el de la otra sucursal está en su Fudo)
        let stock: string | null = null
        if (c.tipo === 'cafe') {
          if (c.sucursal === sucursalActual()) stock = (await devolverCafeClub(admin, c.id, auth.user.id)).mensaje || null
          else stock = 'El café se había descontado del stock de la otra sucursal: si hace falta, que lo corrijan allá con un conteo.'
        }
        return NextResponse.json({ ok: true, stock })
      }

      default:
        throw new ErrorEgresados('Acción desconocida.')
    }
  } catch (e) {
    return respuestaError(e)
  }
}

