import { NextRequest, NextResponse } from 'next/server'
import { isValidItemId } from '@/lib/representation/catalog'
import { findRepresentation, loadRepresentationState, recomputeUnderstanding, upsertKnowledge } from '@/lib/representation/db'
import { resolveTenantContext } from '@/lib/representation/tenant'

export const dynamic = 'force-dynamic'

// POST /api/representation/knowledge/update
// body: { itemId: string, value: string }
// Edición manual de un ítem desde la tarjeta de revisión: el usuario lo
// corrigió y lo confirma en el mismo paso, así que queda con calidad/confianza
// máximas (viene directo de él, no deducido). Tampoco pasa por Claude.
export async function POST(req: NextRequest) {
  try {
    const ctx = await resolveTenantContext(req)
    if (!ctx) return NextResponse.json({ error: 'Tenant no resuelto' }, { status: 400 })

    const body = (await req.json().catch(() => ({}))) as { itemId?: unknown; value?: unknown }
    const itemId = String(body.itemId ?? '')
    const value = String(body.value ?? '').trim()
    if (!isValidItemId(itemId)) return NextResponse.json({ error: 'itemId desconocido' }, { status: 400 })
    if (!value) return NextResponse.json({ error: 'Falta value' }, { status: 400 })

    const repId = await findRepresentation(ctx.tenantId, ctx.createdBy)
    if (!repId) return NextResponse.json({ error: 'No hay representación activa' }, { status: 404 })

    await upsertKnowledge(repId, ctx.tenantId, [{ itemId, value, status: 'confirmed', confidence: 1, quality: 1 }])
    await recomputeUnderstanding(repId)
    const state = await loadRepresentationState(repId)
    return NextResponse.json({ state })
  } catch (err) {
    console.error('[representation/knowledge/update] POST', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
