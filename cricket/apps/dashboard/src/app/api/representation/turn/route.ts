import { NextRequest, NextResponse } from 'next/server'
import { appendMessage, getOrCreateRepresentation } from '@/lib/representation/db'
import { resolveTenantContext } from '@/lib/representation/tenant'
import { runAndRespond } from '@/lib/representation/turn-runner'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// POST /api/representation/turn
// body: { inputs?: string[] }  — mensajes encolados del usuario (vacío = arranque)
// Persiste los mensajes del usuario, corre el bucle con tool use, persiste la
// respuesta de ZEREZ, recalcula el entendimiento y devuelve el estado nuevo.
export async function POST(req: NextRequest) {
  try {
    const ctx = await resolveTenantContext(req)
    if (!ctx) return NextResponse.json({ error: 'Tenant no resuelto' }, { status: 400 })

    const body = (await req.json().catch(() => ({}))) as { inputs?: unknown }
    const inputs = Array.isArray(body.inputs)
      ? body.inputs.map((x) => String(x)).map((s) => s.trim()).filter(Boolean)
      : []

    const repId = await getOrCreateRepresentation(ctx.tenantId, ctx.createdBy)

    // 1. Persistir los mensajes del usuario (si los hay) ANTES de llamar al modelo.
    for (const content of inputs) {
      await appendMessage(repId, ctx.tenantId, { role: 'user', content })
    }

    // 2-4. Correr el turno (lee el hilo ya persistido), persistir la respuesta
    // de ZEREZ con costo/tokens, recalcular entendimiento y devolver el estado.
    const response = await runAndRespond(repId, ctx.tenantId, ctx.claudeModel ?? 'claude-sonnet-5-5')

    return NextResponse.json(response)
  } catch (err) {
    console.error('[representation/turn] POST', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
