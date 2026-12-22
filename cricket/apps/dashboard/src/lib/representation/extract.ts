import { load } from 'cheerio'

export const MAX_CHARS = 6_000
export const MAX_FILE_BYTES = 10 * 1024 * 1024
export const ALLOWED_FILE_TYPES = [
  'application/pdf',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]

export function truncate(text: string): string {
  const clean = text.trim()
  if (clean.length <= MAX_CHARS) return clean
  return `${clean.slice(0, MAX_CHARS)}\n[…contenido truncado]`
}

export async function extractFromUrl(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Cricket-Bot/1.0' },
    signal: AbortSignal.timeout(8_000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)

  const html = await response.text()
  const $ = load(html)
  $('script, style, nav, footer, header, aside, [role="navigation"]').remove()
  return $('body').text().replace(/\s+/g, ' ').trim()
}

export async function extractFromFile(file: File): Promise<string> {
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
