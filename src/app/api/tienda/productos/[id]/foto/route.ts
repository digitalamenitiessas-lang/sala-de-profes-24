import { NextResponse } from 'next/server'
import sharp from 'sharp'
import { requireRolActivo } from '@/lib/tienda/auth'
import { tiendaAdmin } from '@/lib/tienda/db'
import { auditar, errorStaff, ROLES_GESTION } from '@/lib/tienda/staff'
import { esUuid } from '@/lib/tienda/validar'

// ---------------------------------------------------------------------------
// POST   /api/tienda/productos/[id]/foto — sube la foto (form-data "foto")
// DELETE /api/tienda/productos/[id]/foto — la saca (la web vuelve al dibujo)
// Socio o encargado. Se achica en el servidor (1200 px, JPEG 78, ~100 KB) y
// va al bucket público 'tienda': la landing la muestra con su URL pública.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const MAX_FOTO = 8 * 1024 * 1024

function rutaDe(url: string | null): string | null {
  if (!url) return null
  const i = url.indexOf('/storage/v1/object/public/tienda/')
  return i >= 0 ? url.slice(i + '/storage/v1/object/public/tienda/'.length) : null
}

async function fotoActual(admin: ReturnType<typeof tiendaAdmin>, id: string) {
  const { data, error } = await admin.from('tienda_productos').select('nombre, imagen_url').eq('id', id).maybeSingle()
  if (error) throw error
  return data as { nombre: string; imagen_url: string | null } | null
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireRolActivo(ROLES_GESTION)
  if (auth.response) return auth.response
  const { id } = await context.params
  if (!esUuid(id)) return NextResponse.json({ error: 'Producto inválido' }, { status: 400 })

  const form = await request.formData().catch(() => null)
  const f = form?.get('foto')
  if (!(f instanceof File) || f.size === 0) return NextResponse.json({ error: 'Falta la foto' }, { status: 400 })
  if (!f.type.startsWith('image/')) return NextResponse.json({ error: 'Tiene que ser una foto' }, { status: 400 })
  if (f.size > MAX_FOTO) return NextResponse.json({ error: 'La foto es muy pesada (máx. 8 MB)' }, { status: 400 })

  try {
    const admin = tiendaAdmin()
    const prod = await fotoActual(admin, id)
    if (!prod) return NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 })

    let buffer: Buffer
    try {
      buffer = await sharp(Buffer.from(await f.arrayBuffer()))
        .rotate()
        .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 78, mozjpeg: true })
        .toBuffer()
    } catch {
      return NextResponse.json({ error: 'No se pudo leer la foto. Probá con otra (JPG o PNG).' }, { status: 400 })
    }

    const ruta = `productos/${id}-${Date.now()}.jpg`
    const { error: upErr } = await admin.storage.from('tienda').upload(ruta, buffer, { contentType: 'image/jpeg', upsert: true })
    if (upErr) throw upErr
    const url = admin.storage.from('tienda').getPublicUrl(ruta).data.publicUrl

    const { error } = await admin.from('tienda_productos').update({ imagen_url: url }).eq('id', id)
    if (error) throw error
    const vieja = rutaDe(prod.imagen_url)
    if (vieja) void admin.storage.from('tienda').remove([vieja])

    await auditar(admin, auth.user.id, 'tienda_producto_foto', 'tienda_producto', id, `Cambió la foto de "${prod.nombre}" en la tienda web`)
    return NextResponse.json({ imagen_url: url })
  } catch (err) {
    return errorStaff(err, 'POST /api/tienda/productos/[id]/foto', 'No se pudo guardar la foto')
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireRolActivo(ROLES_GESTION)
  if (auth.response) return auth.response
  const { id } = await context.params
  if (!esUuid(id)) return NextResponse.json({ error: 'Producto inválido' }, { status: 400 })
  try {
    const admin = tiendaAdmin()
    const prod = await fotoActual(admin, id)
    if (!prod) return NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 })
    const { error } = await admin.from('tienda_productos').update({ imagen_url: null }).eq('id', id)
    if (error) throw error
    const vieja = rutaDe(prod.imagen_url)
    if (vieja) void admin.storage.from('tienda').remove([vieja])
    return NextResponse.json({ imagen_url: null })
  } catch (err) {
    return errorStaff(err, 'DELETE /api/tienda/productos/[id]/foto', 'No se pudo sacar la foto')
  }
}
