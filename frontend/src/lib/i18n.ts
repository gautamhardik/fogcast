/**
 * English and Hindi for the interface. English text is the key, so a missing translation
 * shows the English, never a blank. The language is fixed for a page load: switching it
 * saves the choice and reloads, which keeps every label, including ones built once at
 * start-up, in one language.
 */
import { HI } from './i18n.hi'

export type Lang = 'en' | 'hi'
const KEY = 'fogcast.lang'

function stored(): Lang {
  try {
    return window.localStorage.getItem(KEY) === 'hi' ? 'hi' : 'en'
  } catch {
    return 'en'
  }
}

export const lang: Lang = typeof window === 'undefined' ? 'en' : stored()
if (typeof document !== 'undefined') document.documentElement.lang = lang

/** The text in the current language. */
export function tr(english: string): string {
  return lang === 'hi' ? (HI[english] ?? english) : english
}

/** As `tr`, with `{name}` places filled in: trf('Updated {age}', { age: '5 min ago' }). */
export function trf(english: string, values: Record<string, string | number>): string {
  return tr(english).replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? String(values[name]) : whole,
  )
}

export function switchLang(next: Lang): void {
  try {
    window.localStorage.setItem(KEY, next)
  } catch {
    return
  }
  window.location.reload()
}
