import { NextRequest, NextResponse } from 'next/server'
import { appendMessage, getOrCreateRepresentation, logEvent } from '@/lib/representation/db'
import { resolveTenantContext } from '@/lib/representation/tenant'
import {
  ALLOWED_FILE_TYPES,
  MAX_FILE_BYTES,
  extractFromFile,
  extractFromUrl,
  truncate,
} from '@/lib/representation/extract'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: NextRequest) {
  try {
    const ctx = await resolveTenantContext(req)
    if (!ctx) return NextResponse.json({ error: 'Tenant no resuelto' }, { status: 400 })

    const formData = await req.formData()
    const url = (formData.get('url') as string | null)?.trim() || null
    const file = formData.get('file') as File | null

    let extracted: string
    let label: string

    if (url) {
      let parsed: URL
      try {
        parsed = new URL(url)
      } catch {
        return NextResponse.json({ error: 'URL no válida' }, { status: 400 })
      }
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        return NextResponse.json({ error: 'Solo se permiten URLs http/https' }, { status: 400 })
      }
      try {
        extracted = await extractFromUrl(url)
      } catch (err) {
        return NextResponse.json({ error: `No pude leer esa URL: ${String(err)}` }, { status: 422 })
      }
      label = `sitio web: ${url}`
    } else if (file) {
      if (!ALLOWED_FILE_TYPES.includes(file.type)) {
        return NextResponse.json({ error: 'Tipo de archivo no soportado. Usa PDF, DOCX o TXT.' }, { status: 400 })
      }
      if (file.size > MAX_FILE_BYTES) {
        return NextResponse.json({ error: 'El archivo supera el tamaño máximo (10MB).' }, { status: 400 })
      }
      try {
        extracted = await extractFromFile(file)
      } catch (err) {
        return NextResponse.json({ error: `No pude leer ese documento: ${String(err)}` }, { status: 422 })
      }
      label = `documento: ${file.name}`
    } else {
      return NextResponse.json({ error: 'Falta url o file' }, { status: 400 })
    }

    if (!extracted.trim()) {
      return NextResponse.json({ error: 'No encontré texto para leer en esa fuente.' }, { status: 422 })
    }

    const repId = await getOrCreateRepresentation(ctx.tenantId, ctx.createdBy)
    const content = `[Fuente añadida — ${label}]\n\n${truncate(extracted)}`
    await appendMessage(repId, ctx.tenantId, { role: 'user', content })
    await logEvent(repId, ctx.tenantId, 'source_added', { label }, 'source_extraction')

    return NextResponse.json({ ok: true, label })
  } catch (err) {
    console.error('[representation/source] POST', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
