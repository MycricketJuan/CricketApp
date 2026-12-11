'use client'

import Link from 'next/link'
import type { CSSProperties } from 'react'
import { Header } from './header'
import { Orb } from './ui'

// Pantalla de inicio — los cuatro caminos en INFINITIVO. Solo "Crear" está
// activo; navega a /crear (ruta propia, no un estado interno de este
// componente) para que "/" nunca dependa de si hay o no una conversación en curso.
const HOME_PATHS: { title: string; desc: string; active: boolean }[] = [
  { title: 'Crear', desc: 'Crea la representación digital de tu empresa: su identidad, su conocimiento y sus objetivos.', active: true },
  { title: 'Administrar', desc: 'Actualiza y evoluciona tu representación digital.', active: false },
  { title: 'Analizar', desc: 'Conoce los resultados de tu representación: relaciones, ventas, PQRs y experiencia.', active: false },
  { title: 'Conocer más', desc: 'Descubre qué es una representación digital y cómo transforma la relación con tus clientes.', active: false },
]

const auraStyle: CSSProperties = {
  backgroundImage:
    'radial-gradient(60% 50% at 15% 0%, var(--aura-cyan), transparent), radial-gradient(50% 40% at 90% 10%, var(--aura-violet), transparent), radial-gradient(40% 40% at 50% 100%, var(--aura-amber), transparent)',
  backgroundAttachment: 'fixed',
}

export function Home() {
  return (
    <div className="min-h-screen bg-surface-000 text-ink" style={auraStyle}>
      <Header company={null} user={null} />
      <main className="mx-auto flex min-h-[calc(100vh-64px)] max-w-dock flex-col items-center justify-center gap-8 px-4 pb-24 text-center">
        <Orb state="idle" size={80} />
        <p className="max-w-conversation text-message text-ink-muted">
          ZEREZ es la primera plataforma de representación digital del mercado. Aquí digitalizas la capacidad de tu
          organización para representarse y relacionarse con sus clientes.
        </p>
        <h1 className="text-slogan text-ink zz-compact:text-question">¿Qué te gustaría hacer hoy?</h1>
        <div className="grid w-full gap-3 sm:grid-cols-2">
          {HOME_PATHS.map((p) =>
            p.active ? (
              <Link
                key={p.title}
                href="/crear"
                className="rounded-lg bg-surface-100 p-5 text-left shadow-card transition-shadow duration-base hover:shadow-float"
              >
                <p className="text-title">{p.title}</p>
                <p className="mt-1 text-body text-ink-muted">{p.desc}</p>
              </Link>
            ) : (
              <div key={p.title} className="rounded-lg bg-wash p-5 text-left opacity-70" aria-disabled>
                <p className="text-title">
                  {p.title} <span className="ml-1 text-label uppercase text-ink-subtle">Próximamente</span>
                </p>
                <p className="mt-1 text-body text-ink-muted">{p.desc}</p>
              </div>
            ),
          )}
        </div>
      </main>
    </div>
  )
}
