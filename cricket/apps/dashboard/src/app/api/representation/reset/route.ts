import { NextRequest, NextResponse } from 'next/server'
import { archiveAllRepresentations } from '@/lib/representation/db'
import { resolveTenantContext } from '@/lib/representation/tenant'

export const dynamic = 'force-dynamic'

// POST /api/representation/reset
// Archiva TODAS las representaciones activas del tenant+usuario —
// limpia representaciones acumuladas de pruebas anteriores.
// La siguiente carga de /crear arranca una nueva desde cero.
export async function POST(req: NextRequest) {
  try {
    const ctx = await resolveTenantContext(req)
    if (!ctx) return NextResponse.json({ error: 'Tenant no resuelto' }, { status: 400 })

    await archiveAllRepresentations(ctx.tenantId, ctx.createdBy)

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[representation/reset] POST', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
