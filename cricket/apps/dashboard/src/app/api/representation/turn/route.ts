import { NextRequest, NextResponse, after } from 'next/server'
import { appendMessage, getOrCreateRepresentation } from '@/lib/representation/db'
import { resolveTenantContext } from '@/lib/representation/tenant'
import { runAndRespond } from '@/lib/representation/turn-runner'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// POST /api/representation/turn
// body: { inputs?: string[] }  — mensajes encolados del usuario (vacío = arranque)
// Persiste los mensajes del usuario de forma síncrona y retorna inmediato.
// Claude corre en background vía after() — el cliente poll GET /representation
// hasta que la respuesta de ZEREZ aparece en el thread.
export async function POST(req: NextRequest) {
  try {
    const ctx = await resolveTenantContext(req)
    if (!ctx) return NextResponse.json({ error: 'Tenant no resuelto' }, { status: 400 })

    const body = (await req.json().catch(() => ({}))) as { inputs?: unknown }
    const inputs = Array.isArray(body.inputs)
      ? body.inputs.map((x) => String(x)).map((s) => s.trim()).filter(Boolean)
      : []

    const repId = await getOrCreateRepresentation(ctx.tenantId, ctx.createdBy)

    for (const content of inputs) {
      await appendMessage(repId, ctx.tenantId, { role: 'user', content })
    }

    const model = ctx.claudeModel ?? 'claude-sonnet-5-5'
    after(async () => {
      try {
        await runAndRespond(repId, ctx.tenantId, model)
      } catch (err) {
        console.error('[representation/turn] after()', err)
        const detail = err instanceof Error ? err.message : String(err)
        await appendMessage(repId, ctx.tenantId, {
          role: 'zerez',
          content: `Tuve un problema procesando eso (${detail}). ¿Lo intentamos de nuevo?`,
        })
      }
    })

    return NextResponse.json({ processing: true })
  } catch (err) {
    console.error('[representation/turn] POST', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
