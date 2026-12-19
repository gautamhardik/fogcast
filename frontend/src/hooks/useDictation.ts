import { useCallback, useEffect, useRef, useState } from 'react'

/** The parts of the Web Speech API used here; browsers expose it with or without a prefix. */
interface Recognition {
  lang: string
  interimResults: boolean
  continuous: boolean
  start(): void
  stop(): void
  abort(): void
  onresult:
    | ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean } & ArrayLike<{ transcript: string }>> }) => void)
    | null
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
  'not-allowed': 'Microphone access was not allowed. Allow it from the icon left of the address bar.',
  'service-not-allowed': 'Microphone access was not allowed. Allow it from the icon left of the address bar.',
  'audio-capture': 'No microphone was found.',
  network: 'Voice input needs an internet connection.',
  'language-not-supported': 'This browser cannot recognise that language.',
}
/** Errors after which listening cannot go on. Silence ("no-speech") is not one of them. */
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported'])

const join = (...parts: string[]) => parts.map((p) => p.trim()).filter(Boolean).join(' ')

/**
 * Speech to text in the browser (Web Speech API), as an on/off switch: once started it keeps
 * listening, through pauses, until `stop` is called. `onText` receives everything heard since
 * `start`, replacing what it received before. Chrome sends the audio to its own speech service.
 */
export function useDictation(onText: (text: string) => void) {
  const supported = recognitionClass() !== null
  const [listening, setListening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rec = useRef<Recognition | null>(null)
  const wanted = useRef(false)
  /** Text from earlier recognition sessions; Chrome ends a session after a pause. */
  const kept = useRef('')
  const latest = useRef(onText)
  useEffect(() => {
    latest.current = onText
  })

  const open = useCallback((lang: DictationLang) => {
    const Klass = recognitionClass()
    if (!Klass) return
    const r = new Klass()
    r.lang = lang
    r.interimResults = true
    r.continuous = true
    let finals = ''
    r.onresult = (event) => {
      let interim = ''
      finals = ''
      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i]
        const text = result?.[0]?.transcript ?? ''
        if (result?.isFinal) finals = join(finals, text)
        else interim = join(interim, text)
      }
      latest.current(join(kept.current, finals, interim))
    }
    r.onerror = (event) => {
      if (FATAL.has(event.error)) {
        wanted.current = false
        setError(ERRORS[event.error] ?? 'Voice input stopped.')
      }
    }
    r.onend = () => {
      kept.current = join(kept.current, finals)
      // Still switched on: start a fresh session and carry on listening.
      if (wanted.current) {
        try {
          r.start()
          return
        } catch {
          wanted.current = false
        }
      }
      rec.current = null
      setListening(false)
    }
    rec.current = r
    r.start()
  }, [])

  const start = useCallback(
    (lang: DictationLang) => {
      rec.current?.abort()
      kept.current = ''
      wanted.current = true
      setError(null)
      try {
        open(lang)
        setListening(true)
      } catch {
        wanted.current = false
        setError('Voice input could not start.')
      }
    },
    [open],
  )

  const stop = useCallback(() => {
    wanted.current = false
    rec.current?.stop()
  }, [])

  useEffect(
    () => () => {
      wanted.current = false
      rec.current?.abort()
    },
    [],
  )

  return { supported, listening, error, start, stop }
}
