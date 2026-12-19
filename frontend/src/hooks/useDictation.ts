import { useCallback, useEffect, useRef, useState } from 'react'

/** The parts of the Web Speech API used here; browsers expose it with or without a prefix. */
interface Recognition {
  lang: string
  interimResults: boolean
  continuous: boolean
  start(): void
  stop(): void
  abort(): void
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
}
type RecognitionClass = new () => Recognition

function recognitionClass(): RecognitionClass | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export type DictationLang = 'en-IN' | 'hi-IN'

const ERRORS: Record<string, string> = {
  'not-allowed': 'Microphone access was not allowed.',
  'service-not-allowed': 'Microphone access was not allowed.',
  'audio-capture': 'No microphone was found.',
  network: 'Voice input needs an internet connection.',
  'no-speech': 'Nothing was heard. Try again.',
}

/**
 * Speech to text in the browser (Web Speech API). `onText` receives the whole transcript so far,
 * replacing what it received before, so the question field fills in as the visitor speaks.
 * The browser does the recognition; Chrome sends the audio to its own speech service.
 */
export function useDictation(onText: (text: string) => void) {
  const supported = recognitionClass() !== null
  const [listening, setListening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const current = useRef<Recognition | null>(null)
  const latest = useRef(onText)
  useEffect(() => {
    latest.current = onText
  })

  const stop = useCallback(() => current.current?.stop(), [])

  const start = useCallback((lang: DictationLang) => {
    const Klass = recognitionClass()
    if (!Klass) return
    current.current?.abort()
    const rec = new Klass()
    rec.lang = lang
    rec.interimResults = true
    rec.continuous = false
    rec.onresult = (event) => {
      let text = ''
      for (let i = 0; i < event.results.length; i += 1) text += event.results[i]?.[0]?.transcript ?? ''
      latest.current(text.trim())
    }
    rec.onerror = (event) => setError(ERRORS[event.error] ?? 'Voice input stopped. Try again.')
    rec.onend = () => {
      setListening(false)
      current.current = null
    }
    setError(null)
    current.current = rec
    try {
      rec.start()
      setListening(true)
    } catch {
      setError('Voice input could not start.')
    }
  }, [])

  useEffect(() => () => current.current?.abort(), [])

  return { supported, listening, error, start, stop }
}
