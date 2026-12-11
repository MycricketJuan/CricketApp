// Saneo de texto plano (servidor). Respaldo defensivo: la regla real
// ("nunca markdown") vive en SYSTEM_PROMPT; esto cubre los casos en que el
// modelo se escapa igual. Sin dependencias.

/** Quita formato markdown común, conservando el contenido. */
export function stripMarkdown(text: string): string {
  return text
    // Negrita/cursiva: **texto** / __texto__ / *texto* / _texto_ -> texto
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '$1')
    .replace(/(?<!_)_(?!_)(.+?)(?<!_)_(?!_)/g, '$1')
    // Encabezados: "## Título" -> "Título"
    .replace(/^#{1,6}\s+/gm, '')
    // Viñetas al inicio de línea: "- algo" / "* algo" -> "algo"
    .replace(/^[ \t]*[-*]\s+/gm, '')
}
