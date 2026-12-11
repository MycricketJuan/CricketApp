// Cola compartida tras persistir los mensajes de entrada de un turno (texto
// del usuario o una fuente ya extraída): corre el modelo, persiste la
// respuesta de ZEREZ con su costo, recalcula el entendimiento y arma el
// estado nuevo. La usan tanto /api/representation/turn como
// /api/representation/source — ambas terminan en exactamente esto.

import { addTurnCost, appendMessage, loadRepresentationState, maybeAdvanceStatus, recomputeUnderstanding } from './db'
import { runTurn } from './engine'
import { stripMarkdown } from './format'
import type { RepCard, RepresentationState } from './types'

export interface TurnResponse {
  state: RepresentationState
  message: { role: 'zerez'; content: string; card: RepCard | null }
  effects: {
    incomplete: { reason: string } | null
    ask: { question: string; targets: string[] } | null
    changedItems: string[]
    confirmedItems: string[]
  }
}

export async function runAndRespond(
  representationId: string,
  tenantId: string,
  model: string,
): Promise<TurnResponse> {
  const result = await runTurn({ representationId, tenantId, model })

  // stripMarkdown es la red de seguridad: lo que se guarda y lo que se ve es lo mismo.
  const text = stripMarkdown(result.text || (result.effects.ask?.question ?? ''))
  await appendMessage(representationId, tenantId, {
    role: 'zerez',
    content: text,
    card: result.effects.card,
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    costUsd: result.usage.costUsd,
    toolsUsed: result.toolsUsed,
  })
  await addTurnCost(representationId, result.usage.inputTokens, result.usage.outputTokens, result.usage.costUsd)

  await recomputeUnderstanding(representationId)
  await maybeAdvanceStatus(representationId)
  const state = await loadRepresentationState(representationId)

  return {
    state,
    message: { role: 'zerez', content: text, card: result.effects.card ?? null },
    effects: {
      incomplete: result.effects.incomplete,
      ask: result.effects.ask,
      changedItems: result.effects.changedItems,
      confirmedItems: result.effects.confirmedItems,
    },
  }
}
