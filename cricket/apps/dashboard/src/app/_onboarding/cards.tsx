'use client'

import { useState } from 'react'
import { getItemMeta, getSubmodule } from '@/lib/representation/catalog'
import type { KnowledgeItem, RepMenu } from '@/lib/representation/types'
import { GhostButton, PrimaryButton, QuestionCard } from './ui'

/** Tarjeta de revisión (ready_review): lista en bloque todo lo que ZEREZ
 * dedujo (status `inferred`) para que el usuario lo valide de un vistazo en
 * vez de uno por uno dentro de la conversación. */
export function ReviewCard({
  items,
  busy,
  onConfirmItem,
  onUpdateItem,
  onConfirmAll,
}: {
  items: KnowledgeItem[]
  busy: boolean
  onConfirmItem: (itemId: string) => void
  onUpdateItem: (itemId: string, value: string) => void
  onConfirmAll: () => void
}) {
  const bySubmodule = new Map<string, KnowledgeItem[]>()
  for (const item of items) {
    const list = bySubmodule.get(item.submodule_id) ?? []
    list.push(item)
    bySubmodule.set(item.submodule_id, list)
  }

  if (items.length === 0) {
    return (
      <QuestionCard title="Ya revisamos todo" help="No quedó nada deducido por confirmar.">
        <PrimaryButton onClick={onConfirmAll} disabled={busy}>
          Continuar
        </PrimaryButton>
      </QuestionCard>
    )
  }

  return (
    <QuestionCard
      title="Revisemos lo que entendí"
      help="Esto es lo que deduje de lo que me contaste. Ajusta lo que no cuadre y confirma el resto."
    >
      <div className="space-y-5">
        {[...bySubmodule.entries()].map(([submoduleId, subItems]) => (
          <div key={submoduleId} className="space-y-2">
            <p className="text-label uppercase text-ink-subtle">{getSubmodule(submoduleId)?.titulo ?? submoduleId}</p>
            <ul className="space-y-2">
              {subItems.map((item) => (
                <ReviewItemRow key={item.item_id} item={item} busy={busy} onConfirm={onConfirmItem} onUpdate={onUpdateItem} />
              ))}
            </ul>
          </div>
        ))}
        <PrimaryButton onClick={onConfirmAll} disabled={busy}>
          Confirmar todo
        </PrimaryButton>
      </div>
    </QuestionCard>
  )
}

function ReviewItemRow({
  item,
  busy,
  onConfirm,
  onUpdate,
}: {
  item: KnowledgeItem
  busy: boolean
  onConfirm: (itemId: string) => void
  onUpdate: (itemId: string, value: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(item.value ?? '')
  const label = getItemMeta(item.item_id)?.etiqueta ?? item.item_id

  if (editing) {
    return (
      <li className="rounded-md bg-surface-200 p-3">
        <p className="mb-1 text-caption text-ink-subtle">{label}</p>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={2}
          className="w-full rounded-md bg-surface-000 p-2 text-body text-ink outline-none"
        />
        <div className="mt-2 flex items-center gap-2">
          <GhostButton
            onClick={() => {
              if (draft.trim()) onUpdate(item.item_id, draft.trim())
              setEditing(false)
            }}
          >
            Guardar y confirmar
          </GhostButton>
          <GhostButton onClick={() => { setDraft(item.value ?? ''); setEditing(false) }}>Cancelar</GhostButton>
        </div>
      </li>
    )
  }

  return (
    <li className="flex items-start justify-between gap-3 rounded-md bg-surface-200 p-3">
      <div className="min-w-0">
        <p className="text-caption text-ink-subtle">{label}</p>
        <p className="text-body text-ink">{item.value}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => setEditing(true)}
          disabled={busy}
          className="text-caption text-ink-subtle underline-offset-2 hover:text-ink hover:underline disabled:opacity-50"
        >
          Editar
        </button>
        <button
          type="button"
          onClick={() => onConfirm(item.item_id)}
          disabled={busy}
          className="rounded-full bg-primary-tint px-3 py-1 text-caption font-semibold text-primary disabled:opacity-50"
        >
          Confirmar
        </button>
      </div>
    </li>
  )
}

/** Tarjeta de menús (status 'menus'): las ofertas/intenciones principales que
 * ZEREZ propuso, para habilitar/editar/confirmar antes de cerrar el ciclo de
 * Crea. "Menús" acá es el portafolio del negocio, no navegación de interfaz. */
export function MenusCard({
  menus,
  busy,
  onConfirm,
}: {
  menus: RepMenu[]
  busy: boolean
  onConfirm: (edits: { menu_key: string; enabled: boolean; title: string; description?: string }[]) => void
}) {
  const [drafts, setDrafts] = useState(() => menus.map((m) => ({ ...m })))

  if (drafts.length === 0) {
    return <QuestionCard title="Preparando tus menús" help="Esto debería aparecer en un momento." />
  }

  const update = (menuKey: string, patch: Partial<RepMenu>) =>
    setDrafts((prev) => prev.map((m) => (m.menu_key === menuKey ? { ...m, ...patch } : m)))

  return (
    <QuestionCard
      title="Los menús de tu representación"
      help="Son las preguntas o intenciones principales por las que tus clientes te van a escribir. Ajusta lo que no cuadre y desactiva lo que no aplique."
    >
      <div className="space-y-3">
        {drafts.map((menu) => (
          <div key={menu.menu_key} className="rounded-md bg-surface-200 p-3">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                checked={menu.enabled}
                onChange={(e) => update(menu.menu_key, { enabled: e.target.checked })}
                className="mt-1 h-4 w-4 accent-primary"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <input
                  value={menu.title}
                  onChange={(e) => update(menu.menu_key, { title: e.target.value })}
                  disabled={!menu.enabled}
                  className="w-full bg-transparent text-body font-semibold text-ink outline-none disabled:text-ink-subtle"
                />
                {menu.description && (
                  <input
                    value={menu.description}
                    onChange={(e) => update(menu.menu_key, { description: e.target.value })}
                    disabled={!menu.enabled}
                    className="w-full bg-transparent text-caption text-ink-muted outline-none disabled:text-ink-subtle"
                  />
                )}
              </div>
            </label>
          </div>
        ))}
        <PrimaryButton
          onClick={() =>
            onConfirm(
              drafts.map((m) => ({ menu_key: m.menu_key, enabled: m.enabled, title: m.title, description: m.description })),
            )
          }
          disabled={busy}
        >
          Confirmar menús
        </PrimaryButton>
      </div>
    </QuestionCard>
  )
}
