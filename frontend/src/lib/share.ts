/** Share links and calendar files, ported from backend/agent/logic.py. Nothing is sent here. */

export interface ShareLinks {
  whatsapp: string
  sms: string
  email: string
  text: string
}

/** Percent-encoding identical to Python's urllib.parse.quote (which keeps "/" readable). */
export function quote(text: string): string {
  return encodeURIComponent(text)
    .replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%2F/g, '/')
}

/** Links that open the user's own app with the message pre-filled. */
export function shareLinks(text: string, subject = 'Travel update'): ShareLinks {
  if (!text.trim()) throw new Error('Message text is empty')
  const body = text.trim().slice(0, 1000)
  return {
    whatsapp: `https://wa.me/?text=${quote(body)}`,
    sms: `sms:?&body=${quote(body)}`,
    email: `mailto:?subject=${quote(subject)}&body=${quote(body)}`,
    text: body,
  }
}

function icsEscape(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n')
}

function icsStamp(moment: Date): string {
  return `${moment.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`
}

/** A single-event iCalendar file (RFC 5545) with a 30-minute reminder. */
export function icsEvent(title: string, start: Date, minutes = 30, notes = ''): string {
  const end = new Date(start.getTime() + Math.max(5, Math.min(minutes, 24 * 60)) * 60_000)
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//fogcast//trip check//EN',
    'BEGIN:VEVENT',
    `UID:${crypto.randomUUID()}@fogcast`,
    `DTSTAMP:${icsStamp(new Date())}`,
    `DTSTART:${icsStamp(start)}`,
    `DTEND:${icsStamp(end)}`,
    `SUMMARY:${icsEscape(title.slice(0, 120))}`,
    `DESCRIPTION:${icsEscape(notes.slice(0, 1000))}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT30M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(title.slice(0, 120))}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return `${lines.join('\r\n')}\r\n`
}

/**
 * Share links arrive from the API, so only the three expected schemes are ever put in an
 * href. Anything else (for example a javascript: URL) is dropped.
 */
export function safeShareHref(kind: 'whatsapp' | 'sms' | 'email', href: unknown): string | null {
  if (typeof href !== 'string') return null
  if (kind === 'whatsapp') return href.startsWith('https://wa.me/') ? href : null
  if (kind === 'sms') return href.startsWith('sms:') ? href : null
  return href.startsWith('mailto:') ? href : null
}

/** Offer a text file (for example an .ics event) as a download. */
export function downloadTextFile(filename: string, content: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Copy text to the clipboard; false when the browser does not allow it. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
