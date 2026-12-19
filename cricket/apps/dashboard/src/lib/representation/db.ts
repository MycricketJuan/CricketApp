// Acceso a datos del flujo "Crear representación".
// Las tablas representation_* no están en los tipos generados hasta correr
// `pnpm db:types`; este helper devuelve el cliente admin sin tipos (como getKBAdmin).

import type { SupabaseClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@cricket/core/supabase/admin'
import { ALL_ITEMS, CATALOG_VERSION, GOAL, getItemMeta } from './catalog'
import { computeFromKnowledge } from './understanding'
import type {
  Evidence,
  ItemStatus,
  KnowledgeItem,
  RepCard,
  RepMenu,
  RepMessage,
  RepProfile,
  RepresentationState,
  RepStatus,
} from './types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getRepAdmin(): SupabaseClient<any> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return getSupabaseAdmin() as unknown as SupabaseClient<any>
}

interface KnowledgeRow {
  item_id: string
  submodule_id: string
  module_id: string
  status: ItemStatus
  value: string | null
  confidence: number
  quality: number
  evidence: Evidence[]
}

function toKnowledgeItem(r: KnowledgeRow): KnowledgeItem {
  return {
    item_id: r.item_id,
    submodule_id: r.submodule_id,
    module_id: r.module_id,
    status: r.status,
    value: r.value,
    confidence: Number(r.confidence),
    quality: Number(r.quality),
    evidence: Array.isArray(r.evidence) ? r.evidence : [],
  }
}

/** Devuelve el id de la representación activa (no `archived`) del tenant+usuario, o null. */
export async function findRepresentation(
  tenantId: string,
  createdBy: string | null,
): Promise<string | null> {
  const db = getRepAdmin()
  let query = db
    .from('representations')
    .select('id')
    .eq('tenant_id', tenantId)
    .neq('status', 'archived')
    .order('created_at', { ascending: false })
    .limit(1)
  if (createdBy) query = query.eq('created_by', createdBy)
  const { data } = await query
  return data && data.length > 0 ? (data[0].id as string) : null
}

/** Devuelve la representación activa (no `archived`) del tenant+usuario, o crea una nueva ya sembrada. */
export async function getOrCreateRepresentation(
  tenantId: string,
  createdBy: string | null,
): Promise<string> {
  const db = getRepAdmin()

  const existingId = await findRepresentation(tenantId, createdBy)
  if (existingId) return existingId

  const { data: created, error } = await db
    .from('representations')
    .insert({ tenant_id: tenantId, created_by: createdBy, catalog_version: CATALOG_VERSION })
    .select('id')
    .single()

  if (error || !created) throw new Error(`No se pudo crear la representación: ${error?.message}`)

  await seedKnowledge(created.id as string, tenantId)
  return created.id as string
}

/** Siembra las 123 filas de conocimiento en estado `todo`. */
export async function seedKnowledge(representationId: string, tenantId: string): Promise<void> {
  const db = getRepAdmin()
  const rows = ALL_ITEMS.map((item) => {
    const meta = getItemMeta(item.id)!
    return {
      representation_id: representationId,
      tenant_id: tenantId,
      item_id: item.id,
      submodule_id: meta.submodule_id,
      module_id: meta.module_id,
      status: 'todo' as ItemStatus,
    }
  })
  // Insert en lotes para no exceder límites de payload.
  const BATCH = 200
  for (let i = 0; i < rows.length; i += BATCH) {
    await db.from('representation_knowledge').insert(rows.slice(i, i + BATCH))
  }
}

export async function loadKnowledge(representationId: string): Promise<KnowledgeItem[]> {
  const db = getRepAdmin()
  const { data } = await db
    .from('representation_knowledge')
    .select('item_id, submodule_id, module_id, status, value, confidence, quality, evidence')
    .eq('representation_id', representationId)
  return ((data ?? []) as KnowledgeRow[]).map(toKnowledgeItem)
}

export async function loadProfile(representationId: string): Promise<{
  profile: RepProfile
  status: RepStatus
  pending: RepresentationState['pending']
  cost: RepresentationState['cost']
}> {
  const db = getRepAdmin()
  const { data } = await db
    .from('representations')
    .select('profile, status, pending, total_input_tokens, total_output_tokens, est_cost_usd')
    .eq('id', representationId)
    .single()

  return {
    profile: (data?.profile ?? {}) as RepProfile,
    status: (data?.status ?? 'draft') as RepStatus,
    pending: (data?.pending ?? {}) as RepresentationState['pending'],
    cost: {
      total_input_tokens: Number(data?.total_input_tokens ?? 0),
      total_output_tokens: Number(data?.total_output_tokens ?? 0),
      est_cost_usd: Number(data?.est_cost_usd ?? 0),
    },
  }
}

export async function loadMenus(representationId: string): Promise<RepMenu[]> {
  const db = getRepAdmin()
  const { data } = await db
    .from('representation_menus')
    .select('menu_key, title, description, icon, intent, rationale, position, enabled')
    .eq('representation_id', representationId)
    .order('position')
  return (data ?? []) as RepMenu[]
}

export async function loadThread(representationId: string): Promise<RepMessage[]> {
  const db = getRepAdmin()
  const { data } = await db
    .from('representation_messages')
    .select('role, content, card')
    .eq('representation_id', representationId)
    .order('created_at')
  return ((data ?? []) as { role: RepMessage['role']; content: string; card: RepCard | null }[])
    .map((m) => ({ role: m.role, content: m.content, card: m.card }))
}

/** Ensambla el estado completo que pinta el cliente (números calculados aquí). */
export async function loadRepresentationState(representationId: string): Promise<RepresentationState> {
  const [knowledge, meta, menus] = await Promise.all([
    loadKnowledge(representationId),
    loadProfile(representationId),
    loadMenus(representationId),
  ])
  const { understanding, submoduleCoverage, moduleCoverage } = computeFromKnowledge(knowledge)
  return {
    id: representationId,
    status: meta.status,
    profile: meta.profile,
    understanding,
    goal: GOAL,
    pending: meta.pending,
    moduleCoverage,
    submoduleCoverage,
    knowledge,
    menus,
    cost: meta.cost,
  }
}

// ── Mutaciones ────────────────────────────────────────────────

export async function applyProfileUpdate(
  representationId: string,
  tenantId: string,
  field: keyof RepProfile,
  value: unknown,
): Promise<void> {
  const db = getRepAdmin()
  const { data } = await db
    .from('representations')
    .select('profile')
    .eq('id', representationId)
    .single()
  const before = (data?.profile ?? {}) as RepProfile
  const after = { ...before, [field]: value }
  await db.from('representations').update({ profile: after }).eq('id', representationId)
  await logEvent(representationId, tenantId, 'profile_update', { field, before: before[field], after: value })
}

export interface UpsertItem {
  itemId: string
  value?: string
  status?: ItemStatus
  confidence?: number
  quality?: number
  evidence?: Evidence[]
}

/** Upsert de uno o varios ítems. Devuelve los itemIds que realmente cambiaron (anti-inflación). */
export async function upsertKnowledge(
  representationId: string,
  tenantId: string,
  items: UpsertItem[],
): Promise<string[]> {
  const db = getRepAdmin()
  const valid = items.filter((it) => getItemMeta(it.itemId))
  if (valid.length === 0) return []

  // Un solo select con el estado previo de TODOS los ítems (antes era 1 select
  // + 1 update por ítem, serial — con varios ítems por turno eso sumaba
  // segundos de latencia).
  const itemIds = valid.map((it) => it.itemId)
  const { data: prevRows } = await db
    .from('representation_knowledge')
    .select('item_id, value, status, confidence, quality, evidence')
    .eq('representation_id', representationId)
    .in('item_id', itemIds)

  type PrevRow = {
    item_id: string
    value: string | null
    status: ItemStatus
    confidence: number
    quality: number
    evidence: Evidence[]
  }
  const prevByItem = new Map<string, PrevRow>(((prevRows ?? []) as PrevRow[]).map((r) => [r.item_id, r]))

  const changed: string[] = []
  const rows: Record<string, unknown>[] = []

  for (const it of valid) {
    const meta = getItemMeta(it.itemId)!
    const prev = prevByItem.get(it.itemId) ?? null

    const value = it.value ?? prev?.value ?? null
    const status = it.status ?? prev?.status ?? 'inferred'
    const confidence = clamp01(it.confidence ?? prev?.confidence ?? 0)
    const quality = clamp01(it.quality ?? prev?.quality ?? 0)

    const didChange =
      !prev ||
      prev.value !== value ||
      prev.status !== status ||
      Number(prev.confidence) !== confidence ||
      Number(prev.quality) !== quality

    if (didChange) changed.push(it.itemId)

    // Todas las filas del lote llevan las MISMAS columnas (incluida evidence,
    // preservando la anterior si no llegó una nueva): un upsert por lote con
    // formas heterogéneas por fila es ambiguo en PostgREST y podría pisar
    // columnas no incluidas con su valor por defecto.
    rows.push({
      representation_id: representationId,
      tenant_id: tenantId,
      item_id: it.itemId,
      submodule_id: meta.submodule_id,
      module_id: meta.module_id,
      value,
      status,
      confidence,
      quality,
      evidence: it.evidence ?? prev?.evidence ?? [],
    })
  }

  // Un solo upsert en lote (conflicto por representation_id+item_id, igual al
  // UNIQUE de la tabla) en vez de N updates seriales.
  await db
    .from('representation_knowledge')
    .upsert(rows, { onConflict: 'representation_id,item_id' })

  if (changed.length > 0) {
    await logEvent(representationId, tenantId, 'knowledge_upsert', { items: changed })
  }
  return changed
}

/** Validación en bloque: inferred -> confirmed para todos los itemIds dados, en una acción. */
export async function confirmKnowledge(
  representationId: string,
  tenantId: string,
  itemIds: string[],
): Promise<string[]> {
  const db = getRepAdmin()
  const valid = itemIds.filter((id) => getItemMeta(id))
  if (valid.length === 0) return []
  await db
    .from('representation_knowledge')
    .update({ status: 'confirmed' })
    .eq('representation_id', representationId)
    .in('item_id', valid)
  await logEvent(representationId, tenantId, 'knowledge_confirm', { items: valid })
  return valid
}

export async function setPending(
  representationId: string,
  pending: { waiting_for?: string; targets?: string[] },
): Promise<void> {
  const db = getRepAdmin()
  await db.from('representations').update({ pending }).eq('id', representationId)
}

/** Archiva TODAS las representaciones activas del tenant+usuario para que
 * la próxima carga cree una nueva desde cero. Archiva por tenant+createdBy
 * (no solo por id) para limpiar representaciones acumuladas de pruebas anteriores. */
export async function archiveAllRepresentations(tenantId: string, createdBy: string | null): Promise<void> {
  const db = getRepAdmin()
  let query = db
    .from('representations')
    .update({ status: 'archived' })
    .eq('tenant_id', tenantId)
    .neq('status', 'archived')
  if (createdBy) query = query.eq('created_by', createdBy)
  await query
}

/** Recalcula el entendimiento desde las filas de conocimiento y lo cachea. */
export async function recomputeUnderstanding(representationId: string): Promise<number> {
  const knowledge = await loadKnowledge(representationId)
  const { understanding } = computeFromKnowledge(knowledge)
  const db = getRepAdmin()
  await db.from('representations').update({ understanding }).eq('id', representationId)
  return understanding
}

/** Avanza el status automáticamente en dos puntos — determinístico, no
 * depende de que el modelo lo note ni de que cuente ítems él mismo:
 * - `draft` -> `ready_review` en cuanto el entendimiento alcanza la meta.
 * - `ready_review` -> `menus` si ya no queda ningún ítem `inferred` (cubre
 *   tanto "Confirmar todo" de la tarjeta como confirmar uno por uno hablando
 *   con ZEREZ, que también puede dejar la revisión completa sin pasar por
 *   el botón). */
export async function maybeAdvanceStatus(representationId: string): Promise<void> {
  const db = getRepAdmin()
  const { data } = await db
    .from('representations')
    .select('status, understanding')
    .eq('id', representationId)
    .single()
  if (!data) return

  if (data.status === 'draft' && Number(data.understanding) >= GOAL) {
    await db.from('representations').update({ status: 'ready_review' }).eq('id', representationId)
    return
  }

  if (data.status === 'ready_review') {
    const { count } = await db
      .from('representation_knowledge')
      .select('id', { count: 'exact', head: true })
      .eq('representation_id', representationId)
      .eq('status', 'inferred')
    if ((count ?? 0) === 0) {
      await db.from('representations').update({ status: 'menus' }).eq('id', representationId)
    }
  }
}

/** Pasa `ready_review` -> `menus` tras confirmar la revisión en bloque. */
export async function advanceToMenus(representationId: string): Promise<void> {
  const db = getRepAdmin()
  await db.from('representations').update({ status: 'menus' }).eq('id', representationId)
}

export interface MenuProposal {
  menu_key: string
  title: string
  description?: string
  icon?: string
  intent?: string
  rationale?: string
}

/** Propone (upsert) los menús iniciales de la representación. Si ZEREZ vuelve
 * a proponer un menú que el usuario ya habilitó/deshabilitó, preserva ese
 * `enabled` en vez de pisarlo con el valor por defecto. */
export async function upsertMenus(
  representationId: string,
  tenantId: string,
  menus: MenuProposal[],
): Promise<void> {
  const db = getRepAdmin()
  const { data: existing } = await db
    .from('representation_menus')
    .select('menu_key, enabled')
    .eq('representation_id', representationId)
  const enabledByKey = new Map<string, boolean>(
    ((existing ?? []) as { menu_key: string; enabled: boolean }[]).map((m) => [m.menu_key, m.enabled]),
  )
  const rows = menus.map((m, i) => ({
    representation_id: representationId,
    tenant_id: tenantId,
    menu_key: m.menu_key,
    title: m.title,
    description: m.description ?? null,
    icon: m.icon ?? null,
    intent: m.intent ?? null,
    rationale: m.rationale ?? null,
    position: i,
    enabled: enabledByKey.get(m.menu_key) ?? true,
  }))
  await db.from('representation_menus').upsert(rows, { onConflict: 'representation_id,menu_key' })
  await logEvent(representationId, tenantId, 'menus_proposed', { keys: rows.map((r) => r.menu_key) }, 'zerez_proposal')
}

/** Persiste los ajustes finales del usuario sobre los menús propuestos
 * (habilitar/deshabilitar, editar título/descripción) y cierra el ciclo de
 * Crea. Son a lo sumo 3–6 filas (no 123 como el conocimiento): un update por
 * fila es simple y suficiente, sin necesitar el batching de upsertKnowledge. */
export async function finalizeMenus(
  representationId: string,
  tenantId: string,
  edits: { menu_key: string; enabled: boolean; title?: string; description?: string }[],
): Promise<void> {
  const db = getRepAdmin()
  for (const edit of edits) {
    const patch: Record<string, unknown> = { enabled: edit.enabled }
    if (edit.title !== undefined) patch.title = edit.title
    if (edit.description !== undefined) patch.description = edit.description
    await db
      .from('representation_menus')
      .update(patch)
      .eq('representation_id', representationId)
      .eq('menu_key', edit.menu_key)
  }
  await db.from('representations').update({ status: 'done' }).eq('id', representationId)
  await logEvent(representationId, tenantId, 'menus_confirmed', { count: edits.length })
}

export async function appendMessage(
  representationId: string,
  tenantId: string,
  msg: {
    role: RepMessage['role']
    content: string
    card?: RepCard | null
    inputTokens?: number
    outputTokens?: number
    costUsd?: number
    toolsUsed?: string[]
  },
): Promise<void> {
  const db = getRepAdmin()
  await db.from('representation_messages').insert({
    representation_id: representationId,
    tenant_id: tenantId,
    role: msg.role,
    content: msg.content,
    card: msg.card ?? null,
    input_tokens: msg.inputTokens ?? 0,
    output_tokens: msg.outputTokens ?? 0,
    est_cost_usd: msg.costUsd ?? 0,
    tools_used: msg.toolsUsed ?? [],
  })
}

/** Acumula tokens/costo del turno en la representación. */
export async function addTurnCost(
  representationId: string,
  inputTokens: number,
  outputTokens: number,
  costUsd: number,
): Promise<void> {
  const db = getRepAdmin()
  const { data } = await db
    .from('representations')
    .select('total_input_tokens, total_output_tokens, est_cost_usd')
    .eq('id', representationId)
    .single()
  await db
    .from('representations')
    .update({
      total_input_tokens: Number(data?.total_input_tokens ?? 0) + inputTokens,
      total_output_tokens: Number(data?.total_output_tokens ?? 0) + outputTokens,
      est_cost_usd: Number(data?.est_cost_usd ?? 0) + costUsd,
    })
    .eq('id', representationId)
}

export async function logEvent(
  representationId: string,
  tenantId: string,
  type: string,
  payload: Record<string, unknown>,
  source: 'user_message' | 'source_extraction' | 'zerez_proposal' = 'user_message',
): Promise<void> {
  const db = getRepAdmin()
  await db.from('representation_events').insert({
    representation_id: representationId,
    tenant_id: tenantId,
    type,
    payload,
    source,
  })
}

function clamp01(n: number): number {
  if (Number.isNaN(n)) return 0
  return Math.max(0, Math.min(1, n))
}
