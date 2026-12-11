import { NextRequest, NextResponse } from 'next/server'
import { load } from 'cheerio'
import { appendMessage, getOrCreateRepresentation, logEvent } from '@/lib/representation/db'
import { resolveTenantContext } from '@/lib/representation/tenant'
import { runAndRespond } from '@/lib/representation/turn-runner'

export const dynamic = 'force-dynamic'
// Fetch de la URL + turno con el modelo, en el mismo request (a diferencia de
// /api/knowledge/url, que procesa en background con `after()`): aquí el texto
// se necesita de inmediato para que el modelo lo use en este turno. Se pide
// más tiempo de función para no toparse con el timeout por defecto.
export const maxDuration = 60

const MAX_CHARS = 10_000
const MAX_FILE_BYTES = 10 * 1024 * 1024
const ALLOWED_FILE_TYPES = [
  'application/pdf',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]

function truncate(text: string): string {
  const clean = text.trim()
  if (clean.length <= MAX_CHARS) return clean
  return `${clean.slice(0, MAX_CHARS)}\n[…contenido truncado]`
}

async function extractFromUrl(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Cricket-Bot/1.0' },
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)

  const html = await response.text()
  const $ = load(html)
  $('script, style, nav, footer, header, aside, [role="navigation"]').remove()
  return $('body').text().replace(/\s+/g, ' ').trim()
}

async function extractFromFile(file: File): Promise<string> {
  const buffer = Buffer.from(await file.arrayBuffer())
  if (file.type === 'text/plain') return buffer.toString('utf-8')
  if (file.type === 'application/pdf') {
    const pdfParse = (await import('pdf-parse')).default
    const parsed = await pdfParse(buffer)
    return parsed.text
  }
  const mammoth = await import('mammoth')
  const result = await mammoth.extractRawText({ buffer })
  return result.value
}

// POST /api/representation/source
// FormData: { url?: string } | { file: File }
// Extrae texto de una URL o un documento (PDF/DOCX/TXT), lo persiste como un
// mensaje de usuario enmarcado, y corre el turno igual que /turn — así ZEREZ
// puede deducir ítems del catálogo a partir de la fuente en el mismo turno.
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

    const response = await runAndRespond(repId, ctx.tenantId, ctx.claudeModel ?? 'claude-sonnet-5-5')
    return NextResponse.json(response)
  } catch (err) {
    console.error('[representation/source] POST', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
