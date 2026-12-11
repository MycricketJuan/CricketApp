import { NextRequest, NextResponse } from 'next/server'
import { archiveRepresentation, findRepresentation } from '@/lib/representation/db'
import { resolveTenantContext } from '@/lib/representation/tenant'

export const dynamic = 'force-dynamic'

// POST /api/representation/reset
// Archiva (status: 'archived') la representación activa del tenant+usuario,
// si hay una — no borra nada. La siguiente carga de /crear ya no la encuentra y
// arranca una representación nueva desde cero (mismo camino que "sin ninguna
// representación todavía"). Idempotente: sin ninguna activa, no hace nada.
export async function POST(req: NextRequest) {
  try {
    const ctx = await resolveTenantContext(req)
    if (!ctx) return NextResponse.json({ error: 'Tenant no resuelto' }, { status: 400 })

    const repId = await findRepresentation(ctx.tenantId, ctx.createdBy)
    if (repId) await archiveRepresentation(repId)

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[representation/reset] POST', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
