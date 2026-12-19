import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { resolveTenantContext } from '@/lib/representation/tenant'

export const dynamic = 'force-dynamic'
export const maxDuration = 15

const ONBOARDING_PROMPT = `Eres ZEREZ, un consultor que construye representaciones digitales de empresas. Estás en el onboarding inicial, donde el usuario da sus datos básicos paso a paso.

Fase actual del onboarding: {phase}
Perfil actual: nombre={user}, empresa={company}

El usuario dijo algo que NO es una respuesta directa al paso. Puede ser una corrección, un comentario, una aclaración o algo inesperado.

Tu trabajo:
1. Si puedes deducir el valor correcto para el campo del paso actual (nombre o empresa), extráelo.
2. Si no puedes, responde amablemente y vuelve a hacer la pregunta del paso actual.

Responde SOLO con JSON válido (sin markdown, sin bloques de código, sin texto adicional):
{"reply": "tu respuesta breve y natural en español", "field": "user" o "company" o null, "value": "valor extraído limpio" o null}

Reglas para "reply":
- Trato de tú, español neutro, frases cortas.
- Si extrajiste un valor, confirma brevemente ("Perfecto, te llamo Federico.") y haz la pregunta del siguiente paso.
- Si no extrajiste, responde al comentario y repite la pregunta del paso actual.
- Nunca uses markdown ni listas.

Reglas para "field" y "value":
- Solo "user" (nombre) o "company" (empresa) según la fase actual.
- Si la fase es "name", field solo puede ser "user". Si es "company", field solo puede ser "company".
- value debe ser el nombre o empresa limpio, sin prefijos conversacionales.
- Si no puedes deducir un valor claro, pon null en ambos.`

function buildPrompt(phase: string, user: string, company: string): string {
  return ONBOARDING_PROMPT
    .replace('{phase}', phase === 'name' ? 'nombre del usuario' : 'nombre de la empresa')
    .replace('{user}', user || '(sin definir)')
    .replace('{company}', company || '(sin definir)')
}

interface AssistResponse {
  reply: string
  field: string | null
  value: string | null
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await resolveTenantContext(req)
    if (!ctx) return NextResponse.json({ error: 'Tenant no resuelto' }, { status: 400 })

    const body = (await req.json().catch(() => ({}))) as {
      phase?: string
      message?: string
      profile?: { user?: string; company?: string }
    }

    const phase = body.phase
    const message = body.message?.trim()
    if (!phase || !message) {
      return NextResponse.json({ error: 'phase y message son requeridos' }, { status: 400 })
    }

    const user = body.profile?.user ?? ''
    const company = body.profile?.company ?? ''

    const model = ctx.claudeModel ?? 'claude-sonnet-5-5'
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY! })

    const response = await anthropic.messages.create({
      model,
      max_tokens: 300,
      system: buildPrompt(phase, user, company),
      messages: [{ role: 'user', content: message }],
    })

    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim()

    let parsed: AssistResponse
    try {
      parsed = JSON.parse(text) as AssistResponse
    } catch {
      parsed = { reply: text, field: null, value: null }
    }

    if (!parsed.reply) {
      parsed.reply = phase === 'name'
        ? 'No alcancé a entender tu nombre. ¿Puedes decírmelo directamente?'
        : 'No alcancé a entender el nombre de la empresa. ¿Puedes decírmelo directamente?'
    }

    return NextResponse.json({
      reply: parsed.reply,
      field: parsed.field ?? null,
      value: parsed.value ?? null,
    })
  } catch (err) {
    console.error('[representation/onboarding-assist] POST', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
