import { NextRequest, NextResponse } from 'next/server'
import { appendMessage, findRepresentation, finalizeMenus, loadRepresentationState } from '@/lib/representation/db'
import { resolveTenantContext } from '@/lib/representation/tenant'

export const dynamic = 'force-dynamic'

const CLOSING_MESSAGE =
  'Listo, tu representación ya está completa. Más adelante la vamos a probar juntos antes de activarla.'

// POST /api/representation/menus/confirm
// body: { menus: { menu_key: string; enabled: boolean; title?: string; description?: string }[] }
// Botón "Confirmar menús" de la tarjeta de menús: persiste los ajustes
// finales del usuario y cierra el ciclo de Crea (status 'done'). El mensaje
// de cierre es estático — no hace falta un turno de Claude para esto.
export async function POST(req: NextRequest) {
  try {
    const ctx = await resolveTenantContext(req)
    if (!ctx) return NextResponse.json({ error: 'Tenant no resuelto' }, { status: 400 })

    const body = (await req.json().catch(() => ({}))) as { menus?: unknown }
    const rawMenus = Array.isArray(body.menus) ? (body.menus as Record<string, unknown>[]) : []
    const edits = rawMenus
      .map((m) => ({
        menu_key: String(m.menu_key ?? ''),
        enabled: Boolean(m.enabled),
        title: m.title != null ? String(m.title) : undefined,
        description: m.description != null ? String(m.description) : undefined,
      }))
      .filter((m) => m.menu_key)
    if (edits.length === 0) return NextResponse.json({ error: 'Falta menus' }, { status: 400 })

    const repId = await findRepresentation(ctx.tenantId, ctx.createdBy)
    if (!repId) return NextResponse.json({ error: 'No hay representación activa' }, { status: 404 })

    await finalizeMenus(repId, ctx.tenantId, edits)
    await appendMessage(repId, ctx.tenantId, { role: 'zerez', content: CLOSING_MESSAGE })

    const state = await loadRepresentationState(repId)
    return NextResponse.json({ state, message: { role: 'zerez', content: CLOSING_MESSAGE, card: null } })
  } catch (err) {
    console.error('[representation/menus/confirm] POST', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
