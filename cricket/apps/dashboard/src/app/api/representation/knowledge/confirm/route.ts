import { NextRequest, NextResponse } from 'next/server'
import { confirmKnowledge, findRepresentation, loadRepresentationState, recomputeUnderstanding } from '@/lib/representation/db'
import { resolveTenantContext } from '@/lib/representation/tenant'

export const dynamic = 'force-dynamic'

// POST /api/representation/knowledge/confirm
// body: { itemIds: string[] }
// Confirma uno o varios ítems deducidos (de la tarjeta de revisión) sin pasar
// por un turno de Claude: es una acción mecánica, no una respuesta nueva.
export async function POST(req: NextRequest) {
  try {
    const ctx = await resolveTenantContext(req)
    if (!ctx) return NextResponse.json({ error: 'Tenant no resuelto' }, { status: 400 })

    const body = (await req.json().catch(() => ({}))) as { itemIds?: unknown }
    const itemIds = Array.isArray(body.itemIds) ? body.itemIds.map((x) => String(x)) : []
    if (itemIds.length === 0) return NextResponse.json({ error: 'Falta itemIds' }, { status: 400 })

    const repId = await findRepresentation(ctx.tenantId, ctx.createdBy)
    if (!repId) return NextResponse.json({ error: 'No hay representación activa' }, { status: 404 })

    await confirmKnowledge(repId, ctx.tenantId, itemIds)
    await recomputeUnderstanding(repId)
    const state = await loadRepresentationState(repId)
    return NextResponse.json({ state })
  } catch (err) {
    console.error('[representation/knowledge/confirm] POST', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
