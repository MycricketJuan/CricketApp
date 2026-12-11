'use client'

import Link from 'next/link'

/**
 * Barra superior compartida entre el inicio y la conversación. El logo
 * siempre enlaza a "/" (único punto de retorno al inicio del flujo).
 */
export function Header({
  company,
  user,
  onReset,
}: {
  company: string | null
  user: string | null
  onReset?: () => void
}) {
  return (
    <header className="sticky top-0 z-topbar flex items-center justify-between bg-surface-glass px-12 py-3 shadow-card backdrop-blur-glass zz-compact:px-4">
      <Link href="/" aria-label="Ir al inicio de ZEREZ" className="flex items-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/brand/zerez-logotype.png"
          alt="ZEREZ"
          style={{ height: 'var(--topbar-logo-height)', width: 'auto' }}
        />
      </Link>
      <div className="flex items-center gap-4">
        {company && (
          <span className="text-caption text-ink-muted">
            {company}
            {user ? ` · ${user}` : ''}
          </span>
        )}
        {onReset && (
          <button
            type="button"
            onClick={onReset}
            className="text-caption text-ink-subtle underline-offset-2 transition-colors duration-fast hover:text-ink hover:underline"
          >
            Reiniciar prueba
          </button>
        )}
      </div>
    </header>
  )
}
