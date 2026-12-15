import { NextRequest, NextResponse } from 'next/server'
import { applyProfileUpdate, getOrCreateRepresentation, loadProfile } from '@/lib/representation/db'
import { parseHexServer } from '@/lib/representation/color'
import { resolveTenantContext } from '@/lib/representation/tenant'
import type { RepProfile } from '@/lib/representation/types'

export const dynamic = 'force-dynamic'

const ALLOWED_FIELDS = ['user', 'company', 'color', 'color_secondary', 'tone'] as const
type ProfileField = (typeof ALLOWED_FIELDS)[number]

export async function POST(req: NextRequest) {
  try {
    const ctx = await resolveTenantContext(req)
    if (!ctx) return NextResponse.json({ error: 'Tenant no resuelto' }, { status: 400 })

    const body = (await req.json().catch(() => ({}))) as { field?: string; value?: string }
    const field = body.field as ProfileField | undefined
    const value = body.value?.trim()

    if (!field || !ALLOWED_FIELDS.includes(field)) {
      return NextResponse.json({ error: 'Campo inválido' }, { status: 400 })
    }
    if (!value) {
      return NextResponse.json({ error: 'Valor vacío' }, { status: 400 })
    }

    let finalValue: string = value
    if (field === 'color' || field === 'color_secondary') {
      const hex = parseHexServer(value)
      if (!hex) return NextResponse.json({ error: 'Color hex inválido' }, { status: 400 })
      finalValue = hex
    }
    if (field === 'tone' && value !== 'tu' && value !== 'usted') {
      return NextResponse.json({ error: 'Tone debe ser "tu" o "usted"' }, { status: 400 })
    }

    const repId = await getOrCreateRepresentation(ctx.tenantId, ctx.createdBy)
    await applyProfileUpdate(repId, ctx.tenantId, field as keyof RepProfile, finalValue)

    const { profile } = await loadProfile(repId)
    return NextResponse.json({ ok: true, profile })
  } catch (err) {
    console.error('[representation/profile] POST', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
