import { NextRequest, NextResponse, after } from 'next/server'
import { appendMessage, getOrCreateRepresentation, logEvent } from '@/lib/representation/db'
import { resolveTenantContext } from '@/lib/representation/tenant'
import { runAndRespond } from '@/lib/representation/turn-runner'
import {
  ALLOWED_FILE_TYPES,
  MAX_FILE_BYTES,
  extractFromFile,
  extractFromUrl,
  truncate,
} from '@/lib/representation/extract'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

interface SourceResult {
  label: string
  status: 'ok' | 'error'
  error?: string
}

async function processUrl(url: string): Promise<{ label: string; text: string }> {
  const parsed = new URL(url)
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Solo se permiten URLs http/https')
  }
  const text = await extractFromUrl(url)
  if (!text.trim()) throw new Error('No encontré texto para leer en esa URL.')
  return { label: `sitio web: ${url}`, text: truncate(text) }
}

async function processFile(file: File): Promise<{ label: string; text: string }> {
  if (!ALLOWED_FILE_TYPES.includes(file.type)) {
    throw new Error('Tipo de archivo no soportado. Usa PDF, DOCX o TXT.')
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error('El archivo supera el tamaño máximo (10MB).')
  }
  const text = await extractFromFile(file)
  if (!text.trim()) throw new Error('No encontré texto para leer en ese documento.')
  return { label: `documento: ${file.name}`, text: truncate(text) }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await resolveTenantContext(req)
    if (!ctx) return NextResponse.json({ error: 'Tenant no resuelto' }, { status: 400 })

    const formData = await req.formData()

    const urlsRaw = formData.get('urls') as string | null
    const urls: string[] = urlsRaw ? JSON.parse(urlsRaw) : []

    const files: File[] = []
    for (const [key, value] of formData.entries()) {
      if (key.startsWith('file_') && value instanceof File) {
        files.push(value)
      }
    }

    if (urls.length === 0 && files.length === 0) {
      return NextResponse.json({ error: 'No se enviaron fuentes' }, { status: 400 })
    }

    const tasks: Promise<{ label: string; text: string }>[] = [
      ...urls.map((u) => processUrl(u)),
      ...files.map((f) => processFile(f)),
    ]

    const settled = await Promise.allSettled(tasks)

    const repId = await getOrCreateRepresentation(ctx.tenantId, ctx.createdBy)

    const results: SourceResult[] = []
    let successCount = 0

    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        const { label, text } = outcome.value
        const content = `[Fuente añadida — ${label}]\n\n${text}`
        await appendMessage(repId, ctx.tenantId, { role: 'user', content })
        await logEvent(repId, ctx.tenantId, 'source_added', { label }, 'source_extraction')
        results.push({ label, status: 'ok' })
        successCount++
      } else {
        const errorMsg = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)
        const label = 'fuente desconocida'
        results.push({ label, status: 'error', error: errorMsg })
      }
    }

    if (successCount > 0) {
      const model = ctx.claudeModel ?? 'claude-sonnet-5-5'
      after(async () => {
        try {
          await runAndRespond(repId, ctx.tenantId, model)
        } catch (err) {
          console.error('[representation/sources] after()', err)
          await appendMessage(repId, ctx.tenantId, {
            role: 'zerez',
            content: 'Tuve un problema procesando las fuentes. ¿Lo intentamos de nuevo?',
          })
        }
      })
    }

    return NextResponse.json({ ok: true, results })
  } catch (err) {
    console.error('[representation/sources] POST', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
