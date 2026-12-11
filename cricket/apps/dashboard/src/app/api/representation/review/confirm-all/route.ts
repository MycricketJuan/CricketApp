import { NextRequest, NextResponse } from 'next/server'
import { advanceToMenus, appendMessage, confirmKnowledge, findRepresentation, loadKnowledge } from '@/lib/representation/db'
import { resolveTenantContext } from '@/lib/representation/tenant'
import { runAndRespond } from '@/lib/representation/turn-runner'

export const dynamic = 'force-dynamic'

// POST /api/representation/review/confirm-all
// Botón "Confirmar todo" de la tarjeta de revisión: confirma de un golpe
// todos los ítems que quedaban `inferred`, pasa status a 'menus' y deja que
// ZEREZ continúe el turno de forma natural (mismo patrón que /source) para
// que proponga los menús a continuación.
export async function POST(req: NextRequest) {
  try {
    const ctx = await resolveTenantContext(req)
    if (!ctx) return NextResponse.json({ error: 'Tenant no resuelto' }, { status: 400 })

    const repId = await findRepresentation(ctx.tenantId, ctx.createdBy)
    if (!repId) return NextResponse.json({ error: 'No hay representación activa' }, { status: 404 })

    const knowledge = await loadKnowledge(repId)
    const inferredIds = knowledge.filter((k) => k.status === 'inferred').map((k) => k.item_id)
    if (inferredIds.length > 0) await confirmKnowledge(repId, ctx.tenantId, inferredIds)
    await advanceToMenus(repId)

    await appendMessage(repId, ctx.tenantId, {
      role: 'user',
      content: `[Revisión confirmada — ${inferredIds.length} ítem(s) validados]`,
    })

    const response = await runAndRespond(repId, ctx.tenantId, ctx.claudeModel ?? 'claude-sonnet-5-5')
    return NextResponse.json(response)
  } catch (err) {
    console.error('[representation/review/confirm-all] POST', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
