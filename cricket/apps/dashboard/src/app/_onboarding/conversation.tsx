'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { getItemMeta, getModuleOfSubmodule, getSubmodule, MODULES } from '@/lib/representation/catalog'
import type { Coverage, RepCard, RepProfile, RepresentationState } from '@/lib/representation/types'
import { MenusCard, ReviewCard } from './cards'
import { Header } from './header'
import {
  BatchProgress,
  GhostButton,
  InlineScrapingIndicator,
  OnboardingPrompt,
  Orb,
  ScrapingProgress,
  SourceProgressList,
  SourcesAccumulator,
  StepCard,
  TypingIndicator,
  UnderstandingMeter,
  type OrbState,
  type OnboardingPhase,
  type PendingSource,
  type SourcePhase,
  type SourceStatus,
} from './ui'

const COLOR_SWATCHES = [
  '#059669', '#10cba7', '#2563eb', '#7c3aed', '#a855f7',
  '#ef4444', '#ec4899', '#f59e0b', '#1e293b', '#065f46',
  '#6ee7b7', '#3b82f6', '#8b5cf6', '#f43f5e', '#fbbf24',
] as const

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

const SOURCE_PREFIX = /^\[Fuente añadida — ([^\]]+)\]/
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

// ── Onboarding: static messages & detection ─────────────────────

const WELCOME_TEXT =
  'Hola, soy ZEREZ. Voy a construir la representación digital de tu empresa: un perfil conversacional que entiende tu negocio y habla con tus clientes 24/7.\n\nPara empezar necesito conocerte un poco. Después me puedes compartir información de tu empresa y la afinamos juntos.'

function onboardingZerezMessage(phase: OnboardingPhase, profile: RepProfile): string {
  switch (phase) {
    case 'name':
      return '¿Cómo te llamas?'
    case 'company':
      return `Mucho gusto, ${profile.user ?? 'bienvenido'}. ¿Cómo se llama tu empresa?`
    case 'logo':
      return `¿Tienes el logo de ${profile.company ?? 'tu empresa'} a mano?`
    case 'color':
      return `¿Cuál es el color principal de ${profile.company ?? 'tu empresa'}?`
    case 'sources':
      return `Ahora compárteme todo lo que me ayude a conocer ${profile.company ?? 'tu empresa'}: la URL de tu sitio web, catálogos, propuestas, brochures o cualquier documento que describa tu oferta, portafolio o equipo. Cuando tengas todo listo, le damos al botón para que yo lo analice.`
    default:
      return ''
  }
}

const HEX_PATTERN = /^#?[0-9a-f]{3,8}$/i
const URL_PATTERN = /^https?:\/\//i

function looksLikeUrl(text: string): boolean {
  return URL_PATTERN.test(text.trim())
}

function isHexColor(text: string): boolean {
  return HEX_PATTERN.test(text.trim().replace(/\s/g, ''))
}

function extractName(text: string): string {
  let t = text.trim()
  t = t.replace(/^(me llamo|soy|mi nombre es|hola,?\s*(me llamo|soy)?)\s*/i, '')
  const cut = t.search(/[,.\n]/)
  if (cut > 2) t = t.substring(0, cut).trim()
  if (t.length > 50) t = t.substring(0, 50).trim()
  return t || text.trim().substring(0, 50)
}

function extractCompanyName(text: string): string {
  let t = text.trim()
  t = t.replace(/^(somos|es|se llama|mi empresa es|la empresa se llama|la empresa es|nuestra empresa es|trabajamos en)\s*/i, '')
  const cut = t.search(/[,.\n]/)
  if (cut > 3) t = t.substring(0, cut).trim()
  if (t.length > 60) t = t.substring(0, 60).trim()
  return t || text.trim().substring(0, 60)
}

const QUESTION_PATTERN = /[?¿]/
const CORRECTION_PATTERN = /\b(corrijo|cambio|no es|en realidad|mejor dicho|perdón|disculpa|perdona|no,|prefiero|mejor)\b/i

function isDirectAnswer(phase: OnboardingPhase, text: string): boolean {
  const t = text.trim()
  if (QUESTION_PATTERN.test(t)) return false
  if (CORRECTION_PATTERN.test(t)) return false
  switch (phase) {
    case 'name':
      return t.length <= 60 && !looksLikeUrl(t)
    case 'company':
      return !looksLikeUrl(t)
    case 'color':
      return isHexColor(t)
    case 'sources':
      return looksLikeUrl(t)
    default:
      return false
  }
}

function onboardingHelp(phase: OnboardingPhase): string {
  switch (phase) {
    case 'name':
      return 'Tu nombre me permite personalizar tu representación digital. No lo comparto con nadie. ¿Cómo te llamas?'
    case 'company':
      return 'El nombre de tu empresa es la base de tu representación digital: será lo primero que vean tus clientes. ¿Cómo se llama?'
    case 'color':
      return 'El color define la identidad visual de tu representación. Elige uno de los círculos o escribe un código hex (ej. #2563eb).'
    case 'sources':
      return 'Las fuentes me ayudan a entender tu negocio antes de empezar. Puedes compartir URLs de tu sitio web o cualquier documento relevante. También puedes saltar este paso.'
    default:
      return '¿En qué puedo ayudarte?'
  }
}

function onboardingRetry(phase: OnboardingPhase): string {
  switch (phase) {
    case 'name':
      return 'No alcancé a entender tu nombre. ¿Puedes decírmelo directamente?'
    case 'company':
      return 'No alcancé a entender el nombre de la empresa. ¿Puedes decírmelo directamente?'
    default:
      return '¿Puedes repetirlo de otra forma?'
  }
}

function extractCorrectedValue(_phase: OnboardingPhase, text: string): { field: 'user' | 'company'; value: string } | null {
  const t = text.trim()

  const nameVerb = t.match(/(?:ll[aá]ma(?:me|r)|dime|soy|me llamo|mi nombre es)\s+(.+)/i)
  if (nameVerb?.[1]) {
    const name = extractName(nameVerb[1].replace(/[.,!]+$/, '').trim())
    if (name.length >= 2 && name.length <= 60) return { field: 'user', value: name }
  }

  const betterName = t.match(/(?:prefiero|mejor)\s+(?:que\s+)?(?:me\s+)?(?:ll[aá]m[ea](?:s|n|me|r)?|dig[aa](?:s|n)?)\s+(.+)/i)
  if (betterName?.[1]) {
    const name = extractName(betterName[1].replace(/[.,!]+$/, '').trim())
    if (name.length >= 2 && name.length <= 60) return { field: 'user', value: name }
  }

  const companyVerb = t.match(/(?:(?:la\s+)?empresa\s+(?:es|se llama)|se llama|somos|trabajamos?\s+en)\s+(.+)/i)
  if (companyVerb?.[1]) {
    const company = extractCompanyName(companyVerb[1].replace(/[.,!]+$/, '').trim())
    if (company.length >= 2) return { field: 'company', value: company }
  }

  return null
}

function computePhase(profile: RepProfile | undefined, threadLen: number): OnboardingPhase {
  if (!profile?.user) return 'name'
  if (!profile?.company) return 'company'
  if (!profile?.logo_url && !profile?.color) return 'logo'
  if (!profile?.color) return 'color'
  if (threadLen === 0) return 'sources'
  return 'conversation'
}

let sourceIdCounter = 0
function nextSourceId(): string {
  return `src-${++sourceIdCounter}-${Date.now()}`
}

// ── Main component ──────────────────────────────────────────────

export function Conversation() {
  const [hydrated, setHydrated] = useState(false)
  const [state, setState] = useState<RepresentationState | null>(null)
  const [thread, setThread] = useState<ChatMessage[]>([])
  const [orb, setOrb] = useState<OrbState>('idle')
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState('')
  const [cardBusy, setCardBusy] = useState(false)
  const [sourcePhase, setSourcePhase] = useState<SourcePhase>(null)

  // Onboarding state
  const [phase, setPhase] = useState<OnboardingPhase>('welcome')
  const [pendingSources, setPendingSources] = useState<PendingSource[]>([])
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number; label?: string } | null>(null)
  const [sourceStatusMap, setSourceStatusMap] = useState<Map<string, SourceStatus>>(new Map())
  const [showWelcome, setShowWelcome] = useState(false)
  const [completedSources, setCompletedSources] = useState<string[]>([])
  const [onboardingTrail, setOnboardingTrail] = useState<ChatMessage[]>([])

  const queueRef = useRef<string[]>([])
  const processingRef = useRef(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const logoInputRef = useRef<HTMLInputElement>(null)

  const profile = state?.profile ?? ({} as RepProfile)
  const company = profile.company || 'tu empresa'

  useEffect(() => {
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
  }, [thread, onboardingTrail, phase, batchProgress])

  // ── Conversation-phase helpers (unchanged from original) ──────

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
    const maxAttempts = 48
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

  // ── Profile save (direct, no Claude) ──────────────────────────

  const saveProfile = useCallback(
    async (field: string, value: string): Promise<RepProfile | null> => {
      try {
        const res = await fetch('/api/representation/profile', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ field, value }),
        })
        if (!res.ok) return null
        const data = (await res.json()) as { ok: boolean; profile: RepProfile }
        if (data.profile) {
          setState((prev) => (prev ? { ...prev, profile: data.profile } : prev))
        }
        return data.profile ?? null
      } catch {
        return null
      }
    },
    [],
  )

  // ── Onboarding: advance phase ─────────────────────────────────

  const advancePhase = useCallback((nextPhase: OnboardingPhase, zerezMsg?: string) => {
    if (zerezMsg) {
      setOnboardingTrail((t) => [...t, { role: 'zerez', content: zerezMsg }])
    }
    setPhase(nextPhase)
  }, [])

  // ── Onboarding submit handler ─────────────────────────────────

  const handleOnboardingSubmit = useCallback(
    async (text: string) => {
      const trimmed = text.trim()
      if (!trimmed) return

      setOnboardingTrail((t) => [...t, { role: 'user', content: trimmed }])

      if (isDirectAnswer(phase, trimmed)) {
        switch (phase) {
          case 'name': {
            const name = extractName(trimmed)
            advancePhase('company', `Mucho gusto, ${name}. ¿Cómo se llama tu empresa?`)
            void saveProfile('user', name)
            break
          }
          case 'company': {
            const company = extractCompanyName(trimmed)
            advancePhase('logo', `Perfecto, ${company}.`)
            void saveProfile('company', company)
            break
          }
          case 'color': {
            let hex = trimmed.startsWith('#') ? trimmed : `#${trimmed}`
            if (!isHexColor(hex)) hex = '#2563eb'
            advancePhase('sources', 'Anotado.')
            void saveProfile('color', hex)
            break
          }
          case 'sources': {
            if (looksLikeUrl(trimmed)) {
              const form = new FormData()
              form.append('url', trimmed)
              setPendingSources((s: PendingSource[]) => [...s, { id: nextSourceId(), type: 'url', label: trimmed, data: form }])
            }
            break
          }
        }
      } else if (QUESTION_PATTERN.test(trimmed)) {
        setOnboardingTrail((t) => [...t, { role: 'zerez', content: onboardingHelp(phase) }])
      } else {
        const extracted = extractCorrectedValue(phase, trimmed)
        if (extracted) {
          const { field, value } = extracted
          void saveProfile(field, value)
          if (field === 'user' && phase === 'name') {
            advancePhase('company', `Mucho gusto, ${value}. ¿Cómo se llama tu empresa?`)
          } else if (field === 'company' && phase === 'company') {
            advancePhase('logo', `Perfecto, ${value}.`)
          } else {
            const confirmMsg = field === 'user' ? `Listo, te llamo ${value}.` : `Anotado, ahora es ${value}.`
            const reask = onboardingZerezMessage(phase, { ...profile, [field]: value } as RepProfile)
            setOnboardingTrail((t) => [...t, { role: 'zerez', content: `${confirmMsg} ${reask}` }])
          }
        } else {
          setBusy(true)
          setOrb('thinking')
          try {
            const res = await fetch('/api/representation/onboarding-assist', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ phase, message: trimmed, profile }),
            })
            if (res.ok) {
              const assist = (await res.json()) as { reply: string; field: string | null; value: string | null }
              setOnboardingTrail((t) => [...t, { role: 'zerez', content: assist.reply }])
              if (assist.field && assist.value) {
                void saveProfile(assist.field as 'user' | 'company', assist.value)
                const updated = { ...profile, [assist.field]: assist.value }
                const nextPhase = computePhase(updated, 0)
                if (nextPhase !== phase) setPhase(nextPhase)
              }
            } else {
              setOnboardingTrail((t) => [...t, { role: 'zerez', content: onboardingRetry(phase) }])
            }
          } catch {
            setOnboardingTrail((t) => [...t, { role: 'zerez', content: onboardingRetry(phase) }])
          } finally {
            setBusy(false)
            setOrb('idle')
          }
        }
      }
    },
    [phase, profile, saveProfile, advancePhase],
  )

  // ── Onboarding: batch scraping ────────────────────────────────

  const handleBatchAnalyze = useCallback(async () => {
    if (pendingSources.length === 0) return
    const sources = [...pendingSources]
    setPhase('analyzing')
    setOrb('scraping')

    const statusMap = new Map<string, SourceStatus>()
    for (const s of sources) statusMap.set(s.id, { status: 'processing' })
    setSourceStatusMap(statusMap)
    setBatchProgress({ current: 0, total: sources.length })

    const batchForm = new FormData()
    const urls: string[] = []
    let fileIdx = 0
    for (const src of sources) {
      if (src.type === 'url') {
        urls.push(src.label)
      } else {
        const file = src.data.get('file') as File | null
        if (file) batchForm.append(`file_${fileIdx++}`, file)
      }
    }
    if (urls.length > 0) batchForm.append('urls', JSON.stringify(urls))

    try {
      const res = await fetch('/api/representation/sources', { method: 'POST', body: batchForm })
      const data = await res.json() as { ok?: boolean; results?: { label: string; status: string; error?: string }[] }

      setBatchProgress(null)

      if (!res.ok || !data.results) {
        setOrb('idle')
        setPhase('sources')
        return
      }

      const successLabels: string[] = []
      const finalMap = new Map<string, SourceStatus>()
      const resultByLabel = new Map<string, { status: string; error?: string }>()
      for (const r of data.results) {
        resultByLabel.set(r.label, r)
      }
      for (const src of sources) {
        const matchLabel = src.type === 'url' ? `sitio web: ${src.label}` : `documento: ${src.label}`
        const r = resultByLabel.get(matchLabel)
        if (r?.status === 'ok') {
          finalMap.set(src.id, { status: 'done' })
          successLabels.push(src.label)
        } else {
          finalMap.set(src.id, { status: 'error', error: r?.error ?? 'Error' })
        }
      }
      setSourceStatusMap(finalMap)

      if (successLabels.length === 0) {
        setOrb('idle')
        setPhase('sources')
        return
      }

      setCompletedSources(successLabels)
      setPhase('conversation')
      setPendingSources([])
      setSourceStatusMap(new Map())

      setOrb('thinking')
      setBusy(true)
      pollForResponse().finally(() => {
        setBusy(false)
        setOrb('idle')
      })
    } catch {
      setBatchProgress(null)
      setOrb('idle')
      setPhase('sources')
    }
  }, [pendingSources, pollForResponse])

  const handleSkipSources = useCallback(async () => {
    setOrb('thinking')
    setBusy(true)
    try {
      await fireTurn([])
    } finally {
      setBusy(false)
      setOrb('idle')
      setPhase('conversation')
    }
  }, [fireTurn])

  // ── Onboarding: logo handlers ─────────────────────────────────

  const handleLogoUpload = useCallback((file: File) => {
    setOnboardingTrail((t) => [...t, { role: 'user', content: `📎 Compartí el logo: ${file.name}` }])
    advancePhase('color', 'Recibí el logo.')
    // TODO: actual file upload to storage — for now just advance
  }, [advancePhase])

  const handleLogoSkip = useCallback(() => {
    advancePhase('color')
  }, [advancePhase])

  // ── Onboarding: color picker ──────────────────────────────────

  const handlePickColor = useCallback(
    async (hex: string) => {
      setOnboardingTrail((t) => [...t, { role: 'user', content: `Mi color principal es ${hex.toUpperCase()}.` }])
      await saveProfile('color', hex)
      advancePhase('sources', 'Anotado.')
    },
    [saveProfile, advancePhase],
  )

  // ── Onboarding: source accumulation ───────────────────────────

  const handleAddSourceUrl = useCallback((url: string) => {
    const form = new FormData()
    form.append('url', url)
    setPendingSources((s) => [...s, { id: nextSourceId(), type: 'url', label: url, data: form }])
  }, [])

  const handleAddSourceFile = useCallback((file: File) => {
    const form = new FormData()
    form.append('file', file)
    setPendingSources((s) => [...s, { id: nextSourceId(), type: 'file', label: file.name, data: form }])
  }, [])

  const handleRemoveSource = useCallback((id: string) => {
    setPendingSources((s) => s.filter((x) => x.id !== id))
  }, [])

  // ── Hydration ─────────────────────────────────────────────────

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

          // Check if profile is complete before entering conversation mode
          const profilePhase = computePhase(data.state.profile, rawThread.length)
          const hasRealThread = rawThread.some((m) => m.role === 'zerez')

          if (hasRealThread && profilePhase === 'conversation') {
            setPhase('conversation')

            // Resume pending response if last message is from user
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
          } else {
            // Profile incomplete — resume onboarding, discard stale thread from corrupted sessions
            setThread([])
            const p = profilePhase !== 'conversation' ? profilePhase : computePhase(data.state.profile, 0)
            setPhase(p)
            setShowWelcome(p === 'name')
          }
          return
        }

        // No representation — start onboarding from scratch
        setShowWelcome(true)
        setPhase('welcome')
        // Auto-advance from welcome to name after a short delay
        setTimeout(() => {
          if (alive) {
            setPhase('name')
          }
        }, 100)
      })
      .catch(() => {
        if (alive) {
          setHydrated(true)
          setShowWelcome(true)
          setPhase('name')
        }
      })
    return () => {
      alive = false
    }
  }, [fireTurn, pollForResponse])

  // ── Submit handler (routes to onboarding or conversation) ─────

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const text = draft
    setDraft('')
    if (!text.trim()) return

    if (phase !== 'conversation' && phase !== 'analyzing') {
      void handleOnboardingSubmit(text)
    } else {
      enqueue(text)
    }
  }

  const handleReset = useCallback(() => {
    if (!window.confirm('¿Reiniciar y empezar una representación nueva? Se perderá el progreso de esta.')) return
    void fetch('/api/representation/reset', { method: 'POST' }).finally(() => window.location.reload())
  }, [])

  // ── Derived state ─────────────────────────────────────────────

  const lastCard = thread.length > 0 ? thread[thread.length - 1].card : null
  const understanding = state?.understanding ?? 0
  const goal = state?.goal ?? 80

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

  const isOnboarding = phase !== 'conversation'
  const composerDisabled = phase === 'analyzing'

  // ── Render ────────────────────────────────────────────────────

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-surface-000 text-ink">
      <Header company={profile.company ?? null} user={profile.user ?? null} onReset={handleReset} />

      <div className="pointer-events-none fixed right-4 top-16 z-topbar hidden zz-panel:block">
        <Orb state={!hydrated ? 'thinking' : orb} size={48} />
      </div>

      <div className="flex min-h-0 flex-1 gap-6 px-8 zz-compact:px-4">
        <aside className="hidden w-rail shrink-0 space-y-6 overflow-hidden py-8 md:block zz-panel:hidden">
          <div className="space-y-4 rounded-lg bg-surface-100 p-5 shadow-card">
            <div className="flex items-center gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-md bg-primary-tint text-title text-primary">
                {(profile.company || 'Z').charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="truncate text-title">{profile.company || 'Tu empresa'}</p>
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

            {/* ── Onboarding trail ── */}
            {showWelcome && <OnboardingPrompt text={WELCOME_TEXT} />}

            {onboardingTrail.map((m, i) =>
              m.role === 'zerez' ? (
                <OnboardingPrompt key={`ob-${i}`} text={m.content} />
              ) : (
                <div key={`ob-${i}`} className="flex justify-end">
                  <p className="max-w-[85%] rounded-lg bg-surface-200 px-4 py-2.5 text-body text-ink">{m.content}</p>
                </div>
              ),
            )}

            {/* ── Current onboarding phase prompt ── */}
            {isOnboarding && phase !== 'welcome' && phase !== 'analyzing' && (
              <>
                {(phase === 'name' || phase === 'company') && onboardingTrail.length === 0 && (
                  <OnboardingPrompt text={onboardingZerezMessage(phase, profile)} />
                )}

                {phase === 'logo' && (
                  <section className="space-y-4 py-4">
                    <h2 className="text-question text-ink">¿Tienes el logo de {profile.company ?? 'tu empresa'} a mano?</h2>
                    <p className="text-body text-ink-muted">PNG o SVG, de preferencia con fondo transparente.</p>
                    <div className="flex items-center gap-3">
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept=".png,.svg,.jpg,.jpeg"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          e.target.value = ''
                          if (file) handleLogoUpload(file)
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => logoInputRef.current?.click()}
                        className="rounded-full bg-primary px-5 py-2.5 text-body font-semibold text-on-primary"
                      >
                        Subir logo
                      </button>
                      <GhostButton onClick={handleLogoSkip}>Lo subo después</GhostButton>
                    </div>
                  </section>
                )}

                {phase === 'color' && (
                  <section className="space-y-4 py-4">
                    <h2 className="text-question text-ink">¿Cuál es el color principal de {profile.company ?? 'tu empresa'}?</h2>
                    <p className="text-body text-ink-muted">Elige el que más se acerque. Podrás cambiarlo después. También puedes escribir el código hex abajo.</p>
                    <div className="flex flex-wrap items-center gap-3">
                      {COLOR_SWATCHES.map((c) => (
                        <button
                          key={c}
                          type="button"
                          aria-label={`Color ${c}`}
                          onClick={() => void handlePickColor(c)}
                          className="h-9 w-9 rounded-full ring-offset-2 ring-offset-surface-100 transition-shadow duration-fast hover:ring-2 hover:ring-primary"
                          style={{ background: c }}
                        />
                      ))}
                    </div>
                  </section>
                )}

                {phase === 'sources' && (
                  <>
                    <OnboardingPrompt text={onboardingZerezMessage('sources', profile)} />
                    <SourcesAccumulator
                      sources={pendingSources}
                      onAddUrl={handleAddSourceUrl}
                      onAddFile={handleAddSourceFile}
                      onRemove={handleRemoveSource}
                      onAnalyze={handleBatchAnalyze}
                      onSkip={handleSkipSources}
                    />
                  </>
                )}
              </>
            )}

            {/* ── Batch progress during analyzing ── */}
            {phase === 'analyzing' && batchProgress && (
              <BatchProgress current={batchProgress.current} total={batchProgress.total} currentLabel={batchProgress.label} />
            )}

            {/* ── Conversation-phase thread ── */}
            {phase === 'conversation' && thread.map((m: ChatMessage, i: number) =>
              m.role === 'zerez' ? (
                <p key={i} className="text-message text-ink whitespace-pre-wrap">
                  {m.content}
                </p>
              ) : (
                <div key={i} className="flex justify-end">
                  <p className="max-w-[85%] rounded-lg bg-surface-200 px-4 py-2.5 text-body text-ink">{m.content}</p>
                </div>
              ),
            )}

            {/* Step cards: question (conversation phase only) */}
            {phase === 'conversation' && !busy && lastCard && STEP_CARD_TYPES.has(lastCard.type) && (
              <StepCard step={computeStep(thread)} heading={stepHeading(lastCard, state)} help={stepHelp(lastCard)}>
                {lastCard.type === 'question' && null}
              </StepCard>
            )}

            {phase === 'conversation' && !busy && lastCard?.type === 'review' && state && (
              <ReviewCard
                items={state.knowledge.filter((k) => k.status === 'inferred')}
                busy={cardBusy}
                onConfirmItem={handleConfirmItem}
                onUpdateItem={handleUpdateItem}
                onConfirmAll={handleConfirmAllReview}
              />
            )}

            {phase === 'conversation' && !busy && lastCard?.type === 'menus' && state && (
              <MenusCard menus={state.menus} busy={cardBusy} onConfirm={handleConfirmMenus} />
            )}

            {busy && !sourcePhase && phase !== 'analyzing' && <TypingIndicator />}

            {sourcePhase && sourcePhase !== 'done' && (
              <InlineScrapingIndicator phase={sourcePhase} />
            )}

            <div ref={bottomRef} />
          </div>

          <form
            onSubmit={onSubmit}
            className="sticky bottom-0 z-dock mt-6 mb-6 flex items-center gap-2 rounded-full bg-surface-glass p-2 pl-5 shadow-float backdrop-blur-glass"
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={composerDisabled}
              placeholder={
                phase === 'analyzing'
                  ? 'Analizando fuentes...'
                  : sourcePhase === 'fetching'
                    ? 'Leyendo el sitio web…'
                    : sourcePhase === 'analyzing'
                      ? 'Analizando lo que encontré…'
                      : busy
                        ? 'ZEREZ está escribiendo…'
                        : phase === 'name'
                          ? 'Tu nombre'
                          : phase === 'company'
                            ? 'Nombre de tu empresa'
                            : phase === 'color'
                              ? '#hex o elige arriba'
                              : phase === 'sources'
                                ? 'Pega una URL o adjunta documentos...'
                                : 'Escribe tu respuesta'
              }
              aria-label="Mensaje"
              className="min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-ink-subtle disabled:cursor-not-allowed"
            />
            <button
              type="submit"
              disabled={!draft.trim() || composerDisabled}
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
            profile={profile}
            activeModuleTitle={activeModuleTitle}
            activeSubmoduleTitle={activeSubmoduleTitle}
            sourcePhase={sourcePhase}
            onboardingPhase={phase}
            pendingSources={pendingSources}
            sourceStatusMap={sourceStatusMap}
            completedSources={completedSources}
          />
        </aside>
      </div>
    </div>
  )
}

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

function ContextPanel({
  profile,
  activeModuleTitle,
  activeSubmoduleTitle,
  sourcePhase,
  onboardingPhase,
  pendingSources,
  sourceStatusMap,
  completedSources,
}: {
  profile: RepProfile
  activeModuleTitle?: string
  activeSubmoduleTitle?: string
  sourcePhase?: SourcePhase
  onboardingPhase?: OnboardingPhase
  pendingSources?: PendingSource[]
  sourceStatusMap?: Map<string, SourceStatus>
  completedSources?: string[]
}) {
  const showSourcesView = (onboardingPhase === 'sources' || onboardingPhase === 'analyzing') && pendingSources && pendingSources.length > 0

  if (showSourcesView) {
    return (
      <div className="space-y-4 rounded-lg bg-surface-100 p-5 shadow-card">
        <p className="text-caption text-ink-subtle">Representación &rsaquo; Fuentes</p>

        {profile.company && (
          <div className="flex items-center gap-2">
            <span className="text-sm" aria-hidden>🏢</span>
            <div>
              <p className="text-label text-ink-muted">Empresa</p>
              <p className="text-body text-ink">{profile.company}</p>
            </div>
          </div>
        )}

        {profile.color && (
          <div className="flex items-center gap-2">
            <span aria-hidden className="h-4 w-4 rounded-full" style={{ background: profile.color }} />
            <div>
              <p className="text-label text-ink-muted">Color principal</p>
              <p className="text-body text-ink">{profile.color}</p>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between pt-1">
          <p className="text-title">Fuentes compartidas ({pendingSources.length})</p>
        </div>

        <SourceProgressList sources={pendingSources} statusMap={sourceStatusMap ?? new Map()} />
      </div>
    )
  }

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
          {completedSources && completedSources.length > 0 && (
            <div className="mt-3 border-t border-border-soft pt-3">
              <p className="mb-2 text-label text-ink-subtle">FUENTES COMPARTIDAS</p>
              <ul className="space-y-1.5">
                {completedSources.map((label, i) => (
                  <li key={i} className="flex items-center gap-2 text-caption text-ink-muted">
                    <span aria-hidden>🔗</span>
                    <span className="truncate">{label}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  )
}
