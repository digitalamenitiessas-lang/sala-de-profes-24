import { NextResponse } from 'next/server'
import sharp from 'sharp'
import { requireRolActivo } from '@/lib/tienda/auth'
import { modoEgresados, respuestaError } from '@/lib/egresados/central'
import { db, egresadoPorId, ErrorEgresados, fotoUrl } from '@/lib/egresados/nucleo'

// POST /api/egresados/foto?id=<egresado>  (form-data "foto") — socio y encargado, solo Santa Fe.

export const dynamic = 'force-dynamic'

const MAX_FOTO = 8 * 1024 * 1024

export async function POST(request: Request) {
  const auth = await requireRolActivo(['socio', 'encargado'])
  if (auth.response) return auth.response
  try {
    if (modoEgresados() !== 'central') throw new ErrorEgresados('Las fotos se cargan desde Santa Fe.')
    const id = new URL(request.url).searchParams.get('id') ?? ''
    const admin = db()
    const e = /^[0-9a-f-]{36}$/i.test(id) ? await egresadoPorId(id, admin) : null
    if (!e) throw new ErrorEgresados('No encontramos a esa persona.', 404)
    const form = await request.formData().catch(() => null)
    const f = form?.get('foto')
    if (!(f instanceof File) || f.size === 0) throw new ErrorEgresados('Falta la foto.')
    if (!f.type.startsWith('image/')) throw new ErrorEgresados('Tiene que ser una foto.')
    if (f.size > MAX_FOTO) throw new ErrorEgresados('La foto es muy pesada (máx. 8 MB).')
    let buffer: Buffer
    try {
      buffer = await sharp(Buffer.from(await f.arrayBuffer()))
        .rotate()
        .resize({ width: 600, height: 600, fit: 'cover' })
        .jpeg({ quality: 80, mozjpeg: true })
        .toBuffer()
    } catch {
      throw new ErrorEgresados('No se pudo leer la foto. Probá con otra (JPG o PNG).')
    }
    const ruta = `fotos/${id}-${Date.now()}.jpg`
    const { error: upErr } = await admin.storage.from('egresados').upload(ruta, buffer, { contentType: 'image/jpeg', upsert: true })
    if (upErr) throw upErr
    const { error } = await admin.from('egresados').update({ foto_path: ruta }).eq('id', id)
    if (error) throw error
    if (e.foto_path) void admin.storage.from('egresados').remove([e.foto_path])
    return NextResponse.json({ foto_url: await fotoUrl(ruta, admin) })
  } catch (err) {
    return respuestaError(err)
  }
}
