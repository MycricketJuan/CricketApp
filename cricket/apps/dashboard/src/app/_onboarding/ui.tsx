'use client'

import type { ReactNode } from 'react'

export type OrbState = 'idle' | 'thinking' | 'scraping'
export type SourcePhase = 'fetching' | 'analyzing' | 'done' | null

export function Orb({ state, size = 64 }: { state: OrbState; size?: number }) {
  const animClass = state === 'thinking' ? 'animate-spin' : 'animate-pulse'
  const animDuration =
    state === 'thinking'
      ? 'var(--duration-orb-spin)'
      : state === 'scraping'
        ? '2s'
        : 'var(--duration-orb-breathe)'

  const ring = size * 0.14
  const coreSize = size - ring * 2
  const auraSize = size * 2.4

  return (
    <div aria-hidden className="pointer-events-none relative grid place-items-center" style={{ width: auraSize, height: auraSize }}>
      <div
        className="absolute rounded-full bg-spark opacity-50 blur-3xl"
        style={{ width: auraSize, height: auraSize }}
      />
      <div
        className={`pointer-events-auto relative grid place-items-center rounded-full bg-spark shadow-glow ${animClass}`}
        style={{ width: size, height: size, animationDuration: animDuration }}
      >
        <div
          className="rounded-full"
          style={{
            width: coreSize,
            height: coreSize,
            background: 'radial-gradient(circle at 40% 35%, #1a1a2e 0%, #080810 35%, #000000 100%)',
          }}
        >
          <div
            className="h-full w-full rounded-full"
            style={{ backgroundImage: 'radial-gradient(25% 25% at 35% 30%, rgba(255,255,255,0.22), transparent)' }}
          />
        </div>
      </div>
    </div>
  )
}

export function ScrapingProgress({ phase }: { phase: SourcePhase }) {
  if (!phase || phase === 'done') return null

  const label = phase === 'fetching' ? 'Leyendo sitio…' : 'Analizando contenido…'
  const progress = phase === 'fetching' ? 0.3 : 0.7

  const size = 120
  const strokeWidth = 6
  const radius = (size - strokeWidth) / 2
  const circumference = 2 * Math.PI * radius
  const offset = circumference * (1 - progress)

  return (
    <div className="flex flex-col items-center gap-3 py-4">
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          className="stroke-wash-strong"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          className="stroke-primary transition-[stroke-dashoffset] duration-meter ease-rise"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <p className="text-caption text-ink-subtle">{label}</p>
    </div>
  )
}

export function InlineScrapingIndicator({ phase }: { phase: SourcePhase }) {
  if (!phase || phase === 'done') return null
  const label = phase === 'fetching' ? 'Leyendo sitio…' : 'Analizando contenido…'
  return (
    <div role="status" aria-live="polite" className="flex items-center gap-2 py-3">
      <span className="h-2 w-2 rounded-full bg-primary animate-pulse" />
      <span className="text-caption text-ink-subtle">{label}</span>
    </div>
  )
}

export function UnderstandingMeter({ value, goal, label }: { value: number; goal: number; label: string }) {
  const reached = value >= goal
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between">
        <span className="text-label uppercase text-ink-subtle">{label}</span>
        <span className="text-numeral text-ink">{value}%</span>
      </div>
      <div
        role="progressbar"
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={100}
        className="relative h-2 overflow-hidden rounded-full bg-wash"
      >
        <div
          className="h-full rounded-full bg-spark transition-[width] duration-meter"
          style={{ width: `${value}%` }}
        />
        <div className="absolute inset-y-0 w-px bg-ink-subtle" style={{ left: `${goal}%` }} />
      </div>
      <p className="text-caption text-ink-muted">
        {reached
          ? 'Meta alcanzada: ya puedes probar tu representación.'
          : `Al llegar al ${goal}% te muestro lo que hay que revisar.`}
      </p>
    </div>
  )
}

export function QuestionCard({ title, help, children }: { title: string; help?: string; children?: ReactNode }) {
  return (
    <section className="space-y-4 rounded-lg bg-surface-100 p-6 shadow-card">
      <div className="space-y-1">
        <h2 className="text-question text-ink">{title}</h2>
        {help && <p className="text-body text-ink-muted">{help}</p>}
      </div>
      {children}
    </section>
  )
}

export function StepCard({
  step,
  heading,
  help,
  children,
}: {
  step: number
  heading: string
  help?: string
  children?: ReactNode
}) {
  return (
    <section className="space-y-4 py-4">
      <div className="flex items-center gap-3 text-caption text-ink-muted">
        <span className="font-semibold tabular-nums">{String(step).padStart(2, '0')}</span>
        <span className="h-px flex-1 bg-border-soft" />
      </div>
      <h2 className="text-question text-ink">{heading}</h2>
      {help && <p className="text-body text-ink-muted">{help}</p>}
      {children}
    </section>
  )
}

export function TypingIndicator() {
  return (
    <div className="flex items-center gap-1.5 py-3" role="status" aria-label="ZEREZ está escribiendo">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="h-2 w-2 rounded-full bg-ink-muted animate-bounce"
          style={{ animationDelay: `${i * 150}ms`, animationDuration: '0.8s' }}
        />
      ))}
    </div>
  )
}

export function PrimaryButton({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="rounded-full bg-primary px-5 py-2.5 text-body font-semibold text-on-primary transition-colors duration-fast hover:bg-primary-hover disabled:opacity-50"
    >
      {children}
    </button>
  )
}

export function GhostButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-full bg-wash px-5 py-2.5 text-body font-semibold text-ink transition-colors duration-fast hover:bg-wash-strong"
    >
      {children}
    </button>
  )
}

// ── Onboarding components ──────────────────────────────────────

export type OnboardingPhase =
  | 'welcome'
  | 'name'
  | 'company'
  | 'logo'
  | 'color'
  | 'sources'
  | 'analyzing'
  | 'conversation'

export interface PendingSource {
  id: string
  type: 'url' | 'file'
  label: string
  data: FormData
}

export function OnboardingPrompt({ text }: { text: string }) {
  return <p className="text-message text-ink whitespace-pre-wrap">{text}</p>
}

export function SourcesAccumulator({
  sources,
  onAddUrl,
  onAddFile,
  onRemove,
  onAnalyze,
  onSkip,
}: {
  sources: PendingSource[]
  onAddUrl: (url: string) => void
  onAddFile: (file: File) => void
  onRemove: (id: string) => void
  onAnalyze: () => void
  onSkip: () => void
}) {
  return (
    <section className="space-y-4 py-4">
      <UrlAdder onAdd={onAddUrl} />

      <div className="flex items-center gap-3">
        <FileAdder onAdd={onAddFile} />
      </div>

      {sources.length > 0 && (
        <ul className="space-y-2">
          {sources.map((s) => (
            <SourceItem key={s.id} source={s} onRemove={() => onRemove(s.id)} />
          ))}
        </ul>
      )}

      <div className="flex items-center gap-3 pt-2">
        <button
          type="button"
          onClick={onAnalyze}
          disabled={sources.length === 0}
          className="rounded-full bg-primary px-6 py-2.5 text-body font-semibold text-on-primary transition-colors duration-fast hover:bg-primary-hover disabled:opacity-40"
        >
          Comenzar analisis
        </button>
        <GhostButton onClick={onSkip}>Continuar sin fuentes</GhostButton>
      </div>
    </section>
  )
}

function UrlAdder({ onAdd }: { onAdd: (url: string) => void }) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const input = e.currentTarget.elements.namedItem('source-url') as HTMLInputElement
        const val = input.value.trim()
        if (val) {
          onAdd(val)
          input.value = ''
        }
      }}
      className="flex items-center gap-2"
    >
      <input
        name="source-url"
        placeholder="https://tuempresa.com"
        aria-label="URL para analizar"
        className="min-w-0 flex-1 rounded-full bg-surface-200 px-4 py-2 text-body text-ink outline-none placeholder:text-ink-subtle"
      />
      <button
        type="submit"
        className="shrink-0 rounded-full bg-primary px-4 py-2 text-body font-semibold text-on-primary"
      >
        Agregar
      </button>
    </form>
  )
}

function FileAdder({ onAdd }: { onAdd: (file: File) => void }) {
  return (
    <>
      <input
        id="source-file-input"
        type="file"
        accept=".pdf,.docx,.txt"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) onAdd(file)
        }}
      />
      <GhostButton onClick={() => document.getElementById('source-file-input')?.click()}>
        Subir documento
      </GhostButton>
    </>
  )
}

function SourceItem({ source, onRemove }: { source: PendingSource; onRemove: () => void }) {
  return (
    <li className="flex items-center gap-3 rounded-lg bg-surface-100 px-4 py-2.5">
      <span className="text-body" aria-hidden>
        {source.type === 'url' ? '🌐' : '📄'}
      </span>
      <span className="min-w-0 flex-1 truncate text-body text-ink">{source.label}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Quitar ${source.label}`}
        className="shrink-0 text-body text-ink-muted transition-colors hover:text-ink"
      >
        &times;
      </button>
    </li>
  )
}

export function BatchProgress({ current, total }: { current: number; total: number }) {
  const pct = total > 0 ? Math.round((current / total) * 100) : 0
  return (
    <div className="space-y-3 py-4">
      <div className="flex items-center gap-2">
        <span className="h-2 w-2 rounded-full bg-primary animate-pulse" />
        <span className="text-body text-ink">
          Analizando fuente {current} de {total}...
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-wash">
        <div
          className="h-full rounded-full bg-spark transition-[width] duration-meter"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}
