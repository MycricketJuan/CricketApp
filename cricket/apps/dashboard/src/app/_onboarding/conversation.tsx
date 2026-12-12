'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react'
import { getItemMeta, getModuleOfSubmodule, getSubmodule, MODULES } from '@/lib/representation/catalog'
import type { Coverage, RepCard, RepProfile, RepresentationState } from '@/lib/representation/types'
import { MenusCard, ReviewCard } from './cards'
import { Header } from './header'
import { GhostButton, InlineScrapingIndicator, Orb, ScrapingProgress, StepCard, TypingIndicator, UnderstandingMeter, type OrbState, type SourcePhase } from './ui'

const COLOR_SWATCHES = [
  '#059669', '#10cba7', '#2563eb', '#7c3aed', '#a855f7',
  '#ef4444', '#ec4899', '#f59e0b', '#1e293b', '#065f46',
  '#6ee7b7', '#3b82f6', '#8b5cf6', '#f43f5e', '#fbbf24',
] as const

// Pasos futuros: no existen en el catálogo todavía (son features nuevas —
// simulador y flujo comercial —, no módulos de preguntas). Se muestran solo
// como contexto de roadmap, igual que los caminos inactivos de Inicio.
const FUTURE_STEPS = [
  { title: 'Pruebas', tagline: 'Evalúa y mejora' },
  { title: 'Activación', tagline: 'Ponla en línea' },
] as const

const STEP_TAGLINES: Record<string, string> = {
  representacion: 'Define quién eres',
  venta: 'Configura tu propuesta',
  feedback: 'Escucha y aprende',
}

interface ChatMessage {
  role: 'zerez' | 'user'
  content: string
  card?: RepCard | null
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

// El mensaje real de una fuente (persistido para que el modelo lo lea cada
// turno) empieza con esta marca y puede traer varios miles de caracteres —
// en la burbuja del usuario se muestra solo un resumen corto, nunca el texto
// crudo extraído del sitio/documento.
const SOURCE_PREFIX = /^\[Fuente añadida — ([^\]]+)\]/
// Igual que SOURCE_PREFIX: el mensaje sintético que dispara "Confirmar todo"
// en la tarjeta de revisión no se muestra literal en la burbuja del usuario.
const REVIEW_CONFIRM_PREFIX = /^\[Revisión confirmada — (\d+) ítem\(s\) validados\]/

function toDisplayContent(content: string): string {
  const source = content.match(SOURCE_PREFIX)
  if (source) return `📎 Compartí ${source[1]}.`
  const review = content.match(REVIEW_CONFIRM_PREFIX)
  if (review) return '✅ Confirmé toda la revisión.'
  return content
}

const STEP_CARD_TYPES = new Set(['question', 'color', 'sources', 'logo'])

function computeStep(thread: ChatMessage[]): number {
  return thread.filter((m) => m.role === 'zerez' && m.card && STEP_CARD_TYPES.has(m.card.type)).length
}

function stepHeading(card: RepCard, state: RepresentationState | null): string {
  if (card.type === 'question') return state?.pending.waiting_for ?? ''
  if (card.type === 'color') return '¿Cuál es el color principal de tu marca?'
  if (card.type === 'sources') return `Comparte todo lo que me ayude a entender ${state?.profile.company ?? 'tu empresa'}`
  if (card.type === 'logo') return '¿Tienes tu logo a mano?'
  return ''
}

function stepHelp(card: RepCard): string | undefined {
  if (card.type === 'color') return 'Elige el que más se acerque. Podrás cambiarlo después en cualquier momento. También puedes escribir el código hex abajo.'
  if (card.type === 'sources') return 'Pega la URL de tu sitio o sube un catálogo, propuesta o brochure. Es opcional.'
  if (card.type === 'logo') return 'PNG o SVG, de preferencia con fondo transparente.'
  return undefined
}

/**
 * Pantalla de la conversación "Crear", servida en /crear. Llegar a esta ruta
 * YA significa "quiero crear o seguir con mi representación": si existe una
 * representación en curso la retoma; si no, arranca sola el primer turno.
 */
export function Conversation() {
  const [hydrated, setHydrated] = useState(false)
  const [state, setState] = useState<RepresentationState | null>(null)
  const [thread, setThread] = useState<ChatMessage[]>([])
  const [orb, setOrb] = useState<OrbState>('idle')
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState('')
  const [sourceUrl, setSourceUrl] = useState('')
  // Acciones mecánicas de las tarjetas de revisión/menús (confirmar o editar
  // un ítem, togglear un menú): no pasan por el turno de Claude ni por la
  // cola de la conversación, así que tienen su propio flag de "ocupado".
  const [cardBusy, setCardBusy] = useState(false)
  const [sourcePhase, setSourcePhase] = useState<SourcePhase>(null)

  const queueRef = useRef<string[]>([])
  const processingRef = useRef(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const company = state?.profile.company || 'tu empresa'

  useEffect(() => {
    // Doble rAF: espera a que el DOM nuevo (burbuja propia o respuesta de
    // ZEREZ) ya esté pintado con su altura final antes de desplazar, para que
    // dos turnos seguidos no compitan por una posición calculada a medias.
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        bottomRef.current?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'end' })
      })
    })
    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
    }
  }, [thread, state])

  const applyTurnResult = useCallback(
    (data: { state: RepresentationState; message: { role: 'zerez'; content: string; card: RepCard | null } }) => {
      if (data.state) setState(data.state)
      if (data.message?.content || data.message?.card) {
        setThread((t) => [...t, { role: 'zerez', content: data.message.content, card: data.message.card }])
      }
    },
    [],
  )

  const pollForResponse = useCallback(async (): Promise<boolean> => {
    const maxAttempts = 36
    for (let i = 0; i < maxAttempts; i++) {
      await new Promise((r) => setTimeout(r, 2500))
      try {
        const res = await fetch('/api/representation')
        if (!res.ok) continue
        const data = (await res.json()) as { state: RepresentationState | null; thread: ChatMessage[] }
        if (!data.state || !data.thread?.length) continue
        const last = data.thread[data.thread.length - 1]
        if (last.role === 'zerez') {
          setState(data.state)
          setThread(data.thread.map((m) => ({ role: m.role, content: toDisplayContent(m.content), card: m.card })))
          return true
        }
      } catch {
        // network error on poll — keep trying
      }
    }
    return false
  }, [])

  const fireTurn = useCallback(
    async (inputs: string[]) => {
      try {
        const res = await fetch('/api/representation/turn', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ inputs }),
        })
        if (!res.ok) {
          setThread((t) => [...t, { role: 'zerez', content: 'Tuve un problema procesando eso. ¿Lo intentamos de nuevo?' }])
          return
        }
        const json = await res.json()
        if (json.processing) {
          const ok = await pollForResponse()
          if (!ok) {
            setThread((t) => [...t, { role: 'zerez', content: 'La respuesta está tardando demasiado. Recarga la página e inténtalo de nuevo.' }])
          }
        } else {
          applyTurnResult(json)
        }
      } catch {
        setThread((t) => [...t, { role: 'zerez', content: 'Tuve un problema procesando eso. ¿Lo intentamos de nuevo?' }])
      }
    },
    [applyTurnResult, pollForResponse],
  )

  const submitSource = useCallback(
    async (form: FormData, label: string) => {
      if (processingRef.current) return
      processingRef.current = true
      setBusy(true)
      setOrb('scraping')
      setSourcePhase('fetching')
      setThread((t) => [...t, { role: 'user', content: `📎 Compartí ${label}.` }])
      try {
        const res = await fetch('/api/representation/source', { method: 'POST', body: form })
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string }
          setThread((t) => [...t, { role: 'zerez', content: err.error || 'No pude procesar esa fuente. ¿Lo intentamos de nuevo?' }])
          return
        }
        setSourcePhase('analyzing')
        setOrb('thinking')
        await fireTurn([])
      } catch {
        setThread((t) => [...t, { role: 'zerez', content: 'No pude procesar esa fuente. ¿Lo intentamos de nuevo?' }])
      } finally {
        processingRef.current = false
        setBusy(false)
        setOrb('idle')
        setSourcePhase('done')
        setTimeout(() => setSourcePhase(null), 1500)
      }
    },
    [fireTurn],
  )

  const submitSourceUrl = useCallback(() => {
    const url = sourceUrl.trim()
    if (!url) return
    setSourceUrl('')
    const form = new FormData()
    form.append('url', url)
    void submitSource(form, `sitio web: ${url}`)
  }, [sourceUrl, submitSource])

  const submitSourceFile = useCallback(
    (file: File) => {
      const form = new FormData()
      form.append('file', file)
      void submitSource(form, `documento: ${file.name}`)
    },
    [submitSource],
  )

  // Confirmar o editar un ítem individual de la tarjeta de revisión: mutan el
  // conocimiento directo en la base sin pasar por Claude, así que solo
  // refrescan `state` — la tarjeta sigue montada y se achica sola a medida
  // que los ítems dejan de ser `inferred`.
  const handleConfirmItem = useCallback(async (itemId: string) => {
    setCardBusy(true)
    try {
      const res = await fetch('/api/representation/knowledge/confirm', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ itemIds: [itemId] }),
      })
      if (res.ok) {
        const data = (await res.json()) as { state: RepresentationState }
        setState(data.state)
      }
    } finally {
      setCardBusy(false)
    }
  }, [])

  const handleUpdateItem = useCallback(async (itemId: string, value: string) => {
    setCardBusy(true)
    try {
      const res = await fetch('/api/representation/knowledge/update', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ itemId, value }),
      })
      if (res.ok) {
        const data = (await res.json()) as { state: RepresentationState }
        setState(data.state)
      }
    } finally {
      setCardBusy(false)
    }
  }, [])

  // "Confirmar todo" sí es un turno (ZEREZ sigue con los menús después), así
  // que usa el mismo busy/orb/cola que el resto de la conversación.
  const handleConfirmAllReview = useCallback(async () => {
    if (processingRef.current) return
    processingRef.current = true
    setBusy(true)
    setOrb('thinking')
    setThread((t) => [...t, { role: 'user', content: '✅ Confirmé toda la revisión.' }])
    try {
      const res = await fetch('/api/representation/review/confirm-all', { method: 'POST' })
      if (!res.ok) {
        setThread((t) => [...t, { role: 'zerez', content: 'Tuve un problema confirmando la revisión. ¿Lo intentamos de nuevo?' }])
        return
      }
      const json = await res.json()
      if (json.processing) {
        const ok = await pollForResponse()
        if (!ok) {
          setThread((t) => [...t, { role: 'zerez', content: 'La respuesta está tardando demasiado. Recarga la página e inténtalo de nuevo.' }])
        }
      } else {
        applyTurnResult(json)
      }
    } catch {
      setThread((t) => [...t, { role: 'zerez', content: 'Tuve un problema confirmando la revisión. ¿Lo intentamos de nuevo?' }])
    } finally {
      processingRef.current = false
      setBusy(false)
      setOrb('idle')
    }
  }, [applyTurnResult, pollForResponse])

  const handleConfirmMenus = useCallback(
    async (edits: { menu_key: string; enabled: boolean; title: string; description?: string }[]) => {
      setCardBusy(true)
      try {
        const res = await fetch('/api/representation/menus/confirm', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ menus: edits }),
        })
        if (!res.ok) {
          setThread((t) => [...t, { role: 'zerez', content: 'Tuve un problema confirmando los menús. ¿Lo intentamos de nuevo?' }])
          return
        }
        applyTurnResult(await res.json())
      } catch {
        setThread((t) => [...t, { role: 'zerez', content: 'Tuve un problema confirmando los menús. ¿Lo intentamos de nuevo?' }])
      } finally {
        setCardBusy(false)
      }
    },
    [applyTurnResult],
  )

  const processQueue = useCallback(async () => {
    if (processingRef.current) return
    processingRef.current = true
    setBusy(true)
    setOrb('thinking')
    try {
      while (queueRef.current.length > 0) {
        const batch = queueRef.current.splice(0, queueRef.current.length)
        await fireTurn(batch)
      }
    } finally {
      processingRef.current = false
      setBusy(false)
      setOrb('idle')
    }
  }, [fireTurn])

  // Hidratar al cargar: recupera el hilo y el estado si ya existe una
  // representación; si no existe ninguna, arranca el turno inicial sola
  // (llegar a /crear ya es la intención de "Crear").
  useEffect(() => {
    let alive = true
    fetch('/api/representation')
      .then((r) => r.json())
      .then(async (data: { state: RepresentationState | null; thread: ChatMessage[] }) => {
        if (!alive) return
        setHydrated(true)
        if (data.state) {
          setState(data.state)
          const rawThread = data.thread ?? []
          setThread(rawThread.map((m) => ({ role: m.role, content: toDisplayContent(m.content), card: m.card })))

          const lastRaw = rawThread.length > 0 ? rawThread[rawThread.length - 1] : null
          if (lastRaw && lastRaw.role === 'user' && !processingRef.current) {
            processingRef.current = true
            setBusy(true)
            setOrb('thinking')
            if (SOURCE_PREFIX.test(lastRaw.content)) setSourcePhase('analyzing')
            try {
              const ok = await pollForResponse()
              if (!ok && alive) await fireTurn([])
            } finally {
              if (alive) {
                processingRef.current = false
                setBusy(false)
                setOrb('idle')
                setSourcePhase('done')
                setTimeout(() => alive && setSourcePhase(null), 1500)
              }
            }
          }
          return
        }
        if (!processingRef.current) {
          processingRef.current = true
          setBusy(true)
          setOrb('thinking')
          try {
            await fireTurn([]) // arranque: ZEREZ se presenta y pregunta el nombre
          } finally {
            if (alive) {
              processingRef.current = false
              setBusy(false)
              setOrb('idle')
            }
          }
        }
      })
      .catch(() => alive && setHydrated(true))
    return () => {
      alive = false
    }
  }, [fireTurn, pollForResponse])

  // La barra NUNCA se bloquea: los mensajes se encolan y se procesan en orden.
  const enqueue = useCallback(
    (text: string) => {
      const clean = text.trim()
      if (!clean) return
      setThread((t) => [...t, { role: 'user', content: clean }])
      queueRef.current.push(clean)
      void processQueue()
    },
    [processQueue],
  )

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const text = draft
    setDraft('')
    enqueue(text)
  }

  const pickColor = (hex: string) => enqueue(`Mi color principal es ${hex.toUpperCase()}.`)

  // Archiva la representación activa (no borra nada) y recarga: la próxima
  // hidratación ya no la encuentra y arranca una nueva desde cero — mismo
  // camino que "sin ninguna representación todavía".
  const handleReset = useCallback(() => {
    if (!window.confirm('¿Reiniciar y empezar una representación nueva? Se perderá el progreso de esta.')) return
    void fetch('/api/representation/reset', { method: 'POST' }).finally(() => window.location.reload())
  }, [])

  const lastCard = thread.length > 0 ? thread[thread.length - 1].card : null
  const understanding = state?.understanding ?? 0
  const goal = state?.goal ?? 80

  // Módulo/submódulo que la conversación está indagando ahora: primero lo que
  // el turno más reciente dejó pendiente; si no hay nada pendiente, el
  // submódulo real con menor cobertura. Alimenta tanto el paso expandido de
  // la guía izquierda como el breadcrumb del panel derecho.
  const active = useMemo(() => {
    if (!state) return null
    const targetId = state.pending.targets?.[0]
    if (targetId) {
      const meta = getItemMeta(targetId)
      if (meta) return { moduleId: meta.module_id, submoduleId: meta.submodule_id }
    }
    if (state.submoduleCoverage.length === 0) return null
    const lowest = [...state.submoduleCoverage].sort((a, b) => a.pct - b.pct)[0]
    const mod = getModuleOfSubmodule(lowest.id)
    return mod ? { moduleId: mod.id, submoduleId: lowest.id } : null
  }, [state])

  const activeModuleTitle = active ? MODULES.find((m) => m.id === active.moduleId)?.titulo : undefined
  const activeSubmoduleTitle = active ? getSubmodule(active.submoduleId)?.titulo : undefined

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-surface-000 text-ink">
      <Header company={state?.profile.company ?? null} user={state?.profile.user ?? null} onReset={handleReset} />

      <div className="pointer-events-none fixed right-4 top-16 z-topbar hidden zz-panel:block">
        <Orb state={!hydrated ? 'thinking' : orb} size={48} />
      </div>

      <div className="flex min-h-0 flex-1 gap-6 px-8 zz-compact:px-4">
        <aside className="hidden w-rail shrink-0 space-y-6 overflow-hidden py-8 md:block zz-panel:hidden">
          <div className="space-y-4 rounded-lg bg-surface-100 p-5 shadow-card">
            <div className="flex items-center gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-md bg-primary-tint text-title text-primary">
                {(state?.profile.company || 'Z').charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="truncate text-title">{state?.profile.company || 'Tu empresa'}</p>
                <p className="text-caption text-ink-subtle">Representación digital</p>
              </div>
            </div>
            {understanding > 0 && (
              <UnderstandingMeter value={Math.round(understanding)} goal={goal} label={`Lo que sé de ${company}`} />
            )}
          </div>

          <StepGuide
            moduleCoverage={state?.moduleCoverage ?? []}
            submoduleCoverage={state?.submoduleCoverage ?? []}
            activeModuleId={active?.moduleId}
            activeSubmoduleId={active?.submoduleId}
          />
        </aside>

        <div className="flex flex-1 min-w-0 justify-center overflow-hidden">
        <main className="flex w-full max-w-conversation flex-col overflow-y-auto py-8">
          <div className="flex-1 space-y-4">

            {thread.map((m, i) =>
              m.role === 'zerez' ? (
                <p key={i} className="text-message text-ink whitespace-pre-wrap">
                  {m.content}
                </p>
              ) : (
                <div key={i} className="flex justify-end">
                  {/* Burbuja del usuario: relleno suave + tinta. Nunca el color de marca (ilegible). */}
                  <p className="max-w-[85%] rounded-lg bg-surface-200 px-4 py-2.5 text-body text-ink">{m.content}</p>
                </div>
              ),
            )}

            {/* Step cards: question, color, sources, logo */}
            {!busy && lastCard && STEP_CARD_TYPES.has(lastCard.type) && (
              <StepCard step={computeStep(thread)} heading={stepHeading(lastCard, state)} help={stepHelp(lastCard)}>
                {lastCard.type === 'color' && (
                  <div className="flex flex-wrap items-center gap-3">
                    {COLOR_SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={`Color ${c}`}
                        onClick={() => pickColor(c)}
                        className="h-9 w-9 rounded-full ring-offset-2 ring-offset-surface-100 transition-shadow duration-fast hover:ring-2 hover:ring-primary"
                        style={{ background: c }}
                      />
                    ))}
                  </div>
                )}
                {lastCard.type === 'sources' && (
                  <SourceInputs
                    url={sourceUrl}
                    onUrlChange={setSourceUrl}
                    onSubmitUrl={submitSourceUrl}
                    fileInputRef={fileInputRef}
                    onPickFile={(file) => submitSourceFile(file)}
                    onSkip={() => enqueue('No tengo una URL o documentos para compartir, sigamos con las preguntas.')}
                  />
                )}
                {lastCard.type === 'logo' && (
                  <div className="flex items-center gap-3">
                    <input ref={fileInputRef} type="file" accept=".png,.svg,.jpg,.jpeg" className="hidden" onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file) enqueue(`Te comparto el logo: ${file.name}`)
                    }} />
                    <button type="button" onClick={() => fileInputRef.current?.click()} className="rounded-full bg-primary px-5 py-2.5 text-body font-semibold text-on-primary">Subir logo</button>
                    <GhostButton onClick={() => enqueue('Lo subo después, sigamos.')}>Lo subo después</GhostButton>
                  </div>
                )}
              </StepCard>
            )}

            {!busy && lastCard?.type === 'review' && state && (
              <ReviewCard
                items={state.knowledge.filter((k) => k.status === 'inferred')}
                busy={cardBusy}
                onConfirmItem={handleConfirmItem}
                onUpdateItem={handleUpdateItem}
                onConfirmAll={handleConfirmAllReview}
              />
            )}

            {!busy && lastCard?.type === 'menus' && state && (
              <MenusCard menus={state.menus} busy={cardBusy} onConfirm={handleConfirmMenus} />
            )}

            {busy && !sourcePhase && <TypingIndicator />}

            {sourcePhase && sourcePhase !== 'done' && (
              <InlineScrapingIndicator phase={sourcePhase} />
            )}

            <div ref={bottomRef} />
          </div>

          {/* Composer de vidrio, SIEMPRE habilitado, anclado al fondo de esta
              columna (no una barra de ancho completo): mientras ZEREZ procesa,
              los mensajes se encolan. */}
          <form
            onSubmit={onSubmit}
            className="sticky bottom-0 z-dock mt-6 mb-6 flex items-center gap-2 rounded-full bg-surface-glass p-2 pl-5 shadow-float backdrop-blur-glass"
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={
                sourcePhase === 'fetching'
                  ? 'Leyendo el sitio web…'
                  : sourcePhase === 'analyzing'
                    ? 'Analizando lo que encontré…'
                    : busy
                      ? 'ZEREZ está escribiendo…'
                      : 'Escribe tu respuesta'
              }
              aria-label="Mensaje"
              className="min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-ink-subtle"
            />
            <button
              type="submit"
              disabled={!draft.trim()}
              className="rounded-full bg-primary px-5 py-2 text-body font-semibold text-on-primary disabled:opacity-40"
            >
              Enviar
            </button>
          </form>
        </main>
        </div>

        <aside className="hidden w-panel shrink-0 space-y-6 overflow-hidden py-8 md:block zz-panel:hidden">
          <div className="flex justify-center">
            <Orb state={!hydrated ? 'thinking' : orb} size={64} />
          </div>
          <ContextPanel
            profile={state?.profile ?? {}}
            activeModuleTitle={activeModuleTitle}
            activeSubmoduleTitle={activeSubmoduleTitle}
            sourcePhase={sourcePhase}
          />
        </aside>
      </div>
    </div>
  )
}

/** Guía izquierda: los 5 módulos como pasos numerados. Los 3 reales muestran
 * su % (calculado por el servidor) y el activo se expande en sus submódulos;
 * Pruebas/Activación son solo contexto de roadmap, deshabilitados. */
function StepGuide({
  moduleCoverage,
  submoduleCoverage,
  activeModuleId,
  activeSubmoduleId,
}: {
  moduleCoverage: Coverage[]
  submoduleCoverage: Coverage[]
  activeModuleId?: string
  activeSubmoduleId?: string
}) {
  const subPct = new Map(submoduleCoverage.map((c) => [c.id, c.pct]))
  const modPct = new Map(moduleCoverage.map((c) => [c.id, c.pct]))
  return (
    <div className="rounded-lg bg-surface-100 p-5 shadow-card">
      <p className="mb-4 text-label uppercase text-ink-subtle">Lo que sé</p>
      <ol className="relative space-y-5 border-l border-wash-strong pl-5">
        {MODULES.map((mod, i) => {
          const isActive = mod.id === activeModuleId
          return (
            <li key={mod.id} className="relative">
              <span className="absolute -left-[26px] top-0.5 grid h-5 w-5 place-items-center rounded-full bg-primary text-label text-on-primary">
                {i + 1}
              </span>
              <div className="flex items-baseline justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-title">{mod.titulo}</p>
                  <p className="truncate text-caption text-ink-subtle">{STEP_TAGLINES[mod.id]}</p>
                </div>
                <span className="shrink-0 text-numeral tabular-nums text-ink-muted">
                  {Math.round(modPct.get(mod.id) ?? 0)}%
                </span>
              </div>
              {isActive && (
                <ul className="mt-2 space-y-1">
                  {mod.submodulos.map((sub) => (
                    <li
                      key={sub.id}
                      className={`flex items-center justify-between gap-2 text-caption ${
                        sub.id === activeSubmoduleId ? 'font-semibold text-ink' : 'text-ink-muted'
                      }`}
                    >
                      <span className="truncate">{sub.titulo}</span>
                      <span className="shrink-0 text-numeral tabular-nums text-ink-subtle">
                        {Math.round(subPct.get(sub.id) ?? 0)}%
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
        {FUTURE_STEPS.map((f, i) => (
          <li key={f.title} className="relative opacity-50" aria-disabled>
            <span className="absolute -left-[26px] top-0.5 grid h-5 w-5 place-items-center rounded-full bg-wash text-label text-ink-subtle">
              {MODULES.length + i + 1}
            </span>
            <div className="flex items-baseline justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-title">{f.title}</p>
                <p className="truncate text-caption text-ink-subtle">{f.tagline}</p>
              </div>
              <span className="shrink-0 text-label uppercase text-ink-subtle">Próximamente</span>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

function SourceInputs({
  url,
  onUrlChange,
  onSubmitUrl,
  fileInputRef,
  onPickFile,
  onSkip,
}: {
  url: string
  onUrlChange: (v: string) => void
  onSubmitUrl: () => void
  fileInputRef: RefObject<HTMLInputElement>
  onPickFile: (file: File) => void
  onSkip: () => void
}) {
  return (
    <div className="space-y-3">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSubmitUrl()
        }}
        className="flex items-center gap-2"
      >
        <input
          value={url}
          onChange={(e) => onUrlChange(e.target.value)}
          placeholder="https://tuempresa.com"
          aria-label="URL del sitio web"
          className="min-w-0 flex-1 rounded-full bg-surface-200 px-4 py-2 text-body text-ink outline-none placeholder:text-ink-subtle"
        />
        <button
          type="submit"
          disabled={!url.trim()}
          className="shrink-0 rounded-full bg-primary px-4 py-2 text-body font-semibold text-on-primary disabled:opacity-40"
        >
          Analizar sitio
        </button>
      </form>

      <div className="flex items-center gap-3">
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.docx,.txt"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) onPickFile(file)
          }}
        />
        <GhostButton onClick={() => fileInputRef.current?.click()}>Subir documento</GhostButton>
        <GhostButton onClick={onSkip}>Prefiero continuar sin esto</GhostButton>
      </div>
    </div>
  )
}

/** Panel derecho: breadcrumb del módulo/submódulo activo + lo que ya se sabe
 * de la empresa (solo informativo por ahora, sin datos nuevos del servidor). */
function ContextPanel({
  profile,
  activeModuleTitle,
  activeSubmoduleTitle,
  sourcePhase,
}: {
  profile: RepProfile
  activeModuleTitle?: string
  activeSubmoduleTitle?: string
  sourcePhase?: SourcePhase
}) {
  const fields: { label: string; value: string }[] = []
  if (profile.user) fields.push({ label: 'Usuario', value: profile.user })
  if (profile.company) fields.push({ label: 'Empresa', value: profile.company })
  if (profile.color) fields.push({ label: 'Color principal', value: profile.color })

  return (
    <div className="space-y-4 rounded-lg bg-surface-100 p-5 shadow-card">
      {sourcePhase && sourcePhase !== 'done' ? (
        <ScrapingProgress phase={sourcePhase} />
      ) : (
        <>
          {activeModuleTitle && (
            <p className="truncate text-caption text-ink-subtle">
              {activeModuleTitle}
              {activeSubmoduleTitle && <span> &rsaquo; {activeSubmoduleTitle}</span>}
            </p>
          )}
          {fields.length > 0 ? (
            <ul className="space-y-3">
              {fields.map((f) => (
                <li key={f.label} className="flex items-center justify-between gap-3">
                  <span className="text-caption text-ink-subtle">{f.label}</span>
                  {f.label === 'Color principal' ? (
                    <span className="inline-flex items-center gap-2 text-body text-ink">
                      <span aria-hidden className="h-4 w-4 rounded-full" style={{ background: f.value }} />
                      {f.value}
                    </span>
                  ) : (
                    <span className="truncate text-body text-ink">{f.value}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-caption text-ink-subtle">Todavía no hay datos de la empresa.</p>
          )}
        </>
      )}
    </div>
  )
}
