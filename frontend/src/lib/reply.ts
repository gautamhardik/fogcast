/** Splits an assistant reply into paragraphs and bullet lists for display. */

export type Block = { kind: 'text'; text: string } | { kind: 'list'; items: string[] }

const BULLET = /^\s*(?:[-*\u2022]|\d+[.)])\s+/

/** The model writes plain lines and "- " bullets; turn them into paragraphs and lists. */
export function replyBlocks(text: string): Block[] {
  const blocks: Block[] = []
  for (const raw of text.replace(/\*\*(.+?)\*\*/g, '$1').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const last = blocks[blocks.length - 1]
    if (BULLET.test(line)) {
      const item = line.replace(BULLET, '')
      if (last?.kind === 'list') last.items.push(item)
      else blocks.push({ kind: 'list', items: [item] })
    } else {
      blocks.push({ kind: 'text', text: line })
    }
  }
  return blocks
}
