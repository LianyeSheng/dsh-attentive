/**
 * The small text pipeline every notification goes through.
 *
 * Model output arrives as Markdown, with control characters and long runs of
 * whitespace, while a desktop popup renders one or two short lines. These
 * helpers are the single place that joins content blocks, flattens Markdown,
 * collapses whitespace and cuts text to a budget, so the automatic notice, the
 * `notify` tool's result and the tool's own arguments all agree on what "one
 * line" means.
 */

/**
 * Join the text blocks of one message's content array.
 *
 * @param content - message content blocks, or anything else.
 * @returns the concatenated visible text, or an empty string.
 */
export function textOf(content: unknown): string {
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') out += block.text
  }
  return out
}

/**
 * Collapse whitespace so one line of model output fits a notification body.
 *
 * @param text - arbitrary text.
 * @returns single-spaced, trimmed text.
 */
export function oneLine(text: unknown): string {
  if (typeof text !== 'string') return ''
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Cut a string to a character budget, marking the cut with an ellipsis.
 *
 * @param text - already normalized text.
 * @param max - maximum number of characters to keep.
 * @returns the original text, or a truncated prefix.
 */
export function truncate(text: string, max: number): string {
  const limit = Math.max(1, Math.floor(max))
  const chars = Array.from(text)
  if (chars.length <= limit) return text
  return `${chars.slice(0, limit).join('').trimEnd()}…`
}

/**
 * Neutralise the characters that make a notification body render as Markdown.
 *
 * caelestia's popup switches a notification to `Text.MarkdownText` as soon as
 * the body contains any of `< * _ ` # [ ]`, and a model reply that starts with a
 * heading then renders as a giant title. The body is a toast, not a document, so
 * every message is flattened to plain text before it leaves the plugin.
 *
 * @param text - raw text, possibly Markdown.
 * @returns text with those characters turned into spaces, blank lines removed.
 */
export function plainText(text: unknown): string {
  if (typeof text !== 'string') return ''
  return text
    .replace(/[<>*_`#\[\]]/g, ' ')
    .split('\n')
    .map((line) => line
      .replace(/[ \t\u00a0]+/g, ' ')
      .replace(/\s+([，。、；：！？）】》」』,.;:!?])/g, '$1')
      .replace(/([（【《「『(])\s+/g, '$1')
      .replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, '')
      .trim())
    .filter((line) => line !== '')
    .join('\n')
}
