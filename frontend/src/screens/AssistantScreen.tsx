import { lang, tr, trf } from '../lib/i18n'
import { Words } from '../components/kinetic'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { replyBlocks } from '../lib/reply'
import { useDictation, type DictationLang } from '../hooks/useDictation'
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import {
  AlertIcon,
  ArrowIcon,
  CalendarIcon,
  CheckIcon,
  ClearIcon,
  ClockIcon,
  CopyIcon,
  FogIcon,
  PlaneIcon,
  MicIcon,
  SendIcon,
  SignOutIcon,
} from '../components/icons'
import { cx } from '../components/cx'
import { config } from '../config'
import { Badge, Button, Card, linkButtonClass, Segmented } from '../components/ui'
import { DEFAULT_AIRPORT } from '../lib/airports'
import { api, ApiError, DAILY_QUESTION_LIMIT, GUEST_QUESTION_LIMIT, MAX_MESSAGE_CHARS } from '../lib/api'
import { useAirport } from '../lib/forecastStore'
import { auth, authErrorMessage, PASSWORD_MIN_LENGTH, type AuthUser } from '../lib/auth'
import { copyText, downloadTextFile, safeShareHref } from '../lib/share'
import { fmtIst } from '../lib/time'
import type { AgentAction, ChatTurn } from '../lib/types'
import type { SavedMessage } from '../lib/validate'

type Message = SavedMessage

const SUGGESTIONS = [
  tr('My flight leaves at 06:05 tomorrow. When should I leave home?'),
  tr('I land at 07:30. Will fog delay the pickup?'),
  tr('What is the safest time to fly out in the next two days?'),
  // The assistant answers in the language of the question; this one shows it.
  'कल सुबह 7 बजे की फ्लाइट है। कोहरे का कितना खतरा है?',
]

function Actions({ actions }: { actions: AgentAction[] }) {
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null)
  return (
    <div className="mt-4 grid gap-3">
      {actions.map((action, i) => {
        const enter = {
          initial: { opacity: 0, y: 14 },
          animate: { opacity: 1, y: 0 },
          transition: { duration: 0.7, delay: 0.5 + i * 0.14, ease: [0.22, 1, 0.36, 1] as const },
        }
        if (action.type === 'calendar') {
          return (
            <motion.div key={i} {...enter} className="glass-soft flex flex-wrap items-center gap-4 rounded-2xl p-4">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-runway/15 text-runway">
                <CalendarIcon width={20} height={20} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="eyebrow">{tr('Reminder')}</p>
                <p className="truncate font-medium text-mist-50">{action.title}</p>
                <p className="text-sm text-mist-300">{action.time}</p>
              </div>
              <button type="button" className={linkButtonClass} onClick={() => downloadTextFile('fogcast-reminder.ics', action.ics, 'text/calendar')}>
                {tr('Add to calendar')}
              </button>
            </motion.div>
          )
        }
        const links = (['whatsapp', 'sms', 'email'] as const)
          .map((kind) => ({ kind, href: safeShareHref(kind, action[kind]) }))
          .filter((link): link is { kind: 'whatsapp' | 'sms' | 'email'; href: string } => link.href !== null)
        const labels = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email' }
        return (
          <motion.div key={i} {...enter} className="glass-soft rounded-2xl p-4">
            <p className="eyebrow">{tr('Message draft · nothing is sent until you choose')}</p>
            <p className="display mt-3 whitespace-pre-wrap border-l-2 border-runway/70 pl-4 text-xl leading-snug text-mist-50">
              {action.text}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {links.map((link) => (
                <a key={link.kind} className={linkButtonClass} href={link.href} target={link.kind === 'whatsapp' ? '_blank' : undefined} rel="noopener noreferrer">
                  {labels[link.kind]}
                </a>
              ))}
              <button
                type="button"
                className={linkButtonClass}
                onClick={() => {
                  // The browser can refuse clipboard access; say so and leave the text selectable.
                  void copyText(action.text).then((ok) => {
                    setCopied(ok ? 'yes' : 'failed')
                    setTimeout(() => setCopied(null), 2400)
                  })
                }}
              >
                {copied === 'yes' ? <CheckIcon width={16} height={16} /> : <CopyIcon width={16} height={16} />}
                <span aria-live="polite">{copied === 'yes' ? 'Copied' : copied === 'failed' ? 'Select the text to copy' : 'Copy'}</span>
              </button>
            </div>
          </motion.div>
        )
      })}
    </div>
  )
}

const STEP_LABEL: Record<string, string> = {
  get_fog_outlook: tr('Read the fog forecast'),
  assess_flight: tr('Checked the risk around your flight'),
  find_safer_times: tr('Looked for clearer hours'),
  plan_leave_time: tr('Worked out when to leave'),
  prepare_message: tr('Drafted a message'),
  add_reminder: tr('Prepared a reminder'),
}

/** What the agent did to reach its answer: the tools it called, in order. */
function Steps({ steps }: { steps: string[] }) {
  const labels = steps.map((s) => STEP_LABEL[s]).filter((l): l is string => Boolean(l))
  if (labels.length === 0) return null
  return (
    <ol className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-mist-300" aria-label="Steps the assistant took">
      {labels.map((label, i) => (
        <motion.li
          key={label}
          className="flex items-center gap-2"
          initial={{ opacity: 0, x: -6 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.4, delay: 0.15 * i }}
        >
          {i > 0 && <span className="text-mist-400" aria-hidden="true">→</span>}
          <span className="inline-flex items-center gap-1.5 rounded-full border border-mist-50/12 px-2.5 py-1">
            <CheckIcon width={12} height={12} className="text-risk-low" />
            {label}
          </span>
        </motion.li>
      ))}
    </ol>
  )
}

/** The assistant's mark, shown beside each of its replies. */
function Mark() {
  return (
    <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full border border-mist-50/15 bg-night-800/70 text-runway">
      <FogIcon width={17} height={17} />
    </span>
  )
}

/** A reply that arrives line by line, with its bullet points as a real list. */
function Reply({ text }: { text: string }) {
  const reduced = useReducedMotion() ?? false
  const blocks = replyBlocks(text)
  let line = 0
  const appear = () => {
    const delay = 0.12 * line++
    return reduced
      ? {}
      : {
          initial: { opacity: 0, y: 6, filter: 'blur(4px)' },
          animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
          transition: { duration: 0.5, delay },
        }
  }
  return (
    <div className="space-y-3 text-[1.05rem] leading-relaxed text-mist-50">
      {blocks.map((block, i) =>
        block.kind === 'text' ? (
          <motion.p key={i} {...appear()}>
            {block.text}
          </motion.p>
        ) : (
          <ul key={i} className="space-y-2">
            {block.items.map((item, j) => (
              <motion.li key={j} className="flex gap-3" {...appear()}>
                <span className="mt-[0.7em] h-1.5 w-1.5 shrink-0 rounded-full bg-runway" aria-hidden="true" />
                <span>{item}</span>
              </motion.li>
            ))}
          </ul>
        ),
      )}
    </div>
  )
}

interface ChatProps {
  /** The signed-in user, or null for a guest. */
  user: AuthUser | null
  onSignedOut: (notice?: string) => void
  onSignInRequested: () => void
}

/**
 * Conversations are kept in memory only, one per account and airport: switching airports and
 * back keeps them, a reload or a closed tab starts afresh, and nothing is written to storage.
 */
const chats = new Map<string, Message[]>()
const chatKey = (user: AuthUser | null, station: string) =>
  `${user?.email ?? 'guest'}${station === DEFAULT_AIRPORT ? '' : `.${station}`}`

// Earlier versions saved chats in this tab's storage; remove any left behind.
try {
  for (const key of Object.keys(sessionStorage)) {
    if (key.startsWith('fogcast.chat.')) sessionStorage.removeItem(key)
  }
} catch {
  // Storage blocked: there is nothing to remove.
}

function Chat({ user, onSignedOut, onSignInRequested }: ChatProps) {
  const guest = user === null
  const limit = guest ? GUEST_QUESTION_LIMIT : DAILY_QUESTION_LIMIT
  const airport = useAirport()
  const storageKey = chatKey(user, airport.code)
  const [messages, setMessages] = useState<Message[]>(() => chats.get(storageKey) ?? [])
  const [draft, setDraft] = useState('')
  const [voiceLang, setVoiceLang] = useState<DictationLang>(lang === 'hi' ? 'hi-IN' : 'en-IN')
  // Speech fills the field after whatever was typed before the microphone was switched on.
  const typedBefore = useRef('')
  const dictation = useDictation((spoken) =>
    setDraft(`${typedBefore.current}${typedBefore.current && spoken ? ' ' : ''}${spoken}`.slice(0, MAX_MESSAGE_CHARS)),
  )
  function toggleMic() {
    if (dictation.listening) return dictation.stop()
    typedBefore.current = draft.trim()
    dictation.start(voiceLang)
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [limitReached, setLimitReached] = useState(false)
  const nextId = useRef(Math.max(0, ...messages.map((m) => m.id)) + 1)
  const end = useRef<HTMLDivElement>(null)
  const inputId = useId()

  useEffect(() => {
    if (messages.length > 0) chats.set(storageKey, messages.slice(-40))
    else chats.delete(storageKey)
  }, [messages, storageKey])


  // Follow the conversation as it grows, but never pull the page here just because the
  // section mounted (it is one part of a longer page).
  const seen = useRef(messages.length)
  useEffect(() => {
    if (messages.length === seen.current && !busy) return
    seen.current = messages.length
    end.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [messages, busy])

  function clearChat() {
    dictation.stop()
    setMessages([])
    setDraft('')
    setError(null)
    seen.current = 0
  }

  async function send(text: string) {
    const message = text.trim()
    if (!message || busy || limitReached) return
    dictation.stop()
    const history: ChatTurn[] = messages.map(({ role, text: t }) => ({ role, text: t }))
    setMessages((list) => [...list, { id: nextId.current++, role: 'user', text: message }])
    setDraft('')
    setError(null)
    setBusy(true)
    try {
      const token = guest ? null : await auth.idToken()
      if (!guest && !token) throw new ApiError('unauthorized', 401, 'Your session has expired. Please sign in again.')
      const response = await api.askAgent(message, history, token, airport.code)
      setMessages((list) => [
        ...list,
        {
          id: nextId.current++,
          role: 'assistant',
          text: response.reply || 'I could not produce an answer. Please try rephrasing.',
          actions: response.actions ?? [],
          steps: response.steps ?? [],
          forecast: response.forecast,
        },
      ])
    } catch (err) {
      const apiError = err instanceof ApiError ? err : null
      if (apiError?.kind === 'unauthorized') {
        await auth.signOut().catch(() => undefined)
        onSignedOut(apiError.message)
        return
      }
      if (apiError?.kind === 'rate_limited') setLimitReached(true)
      setError(
        apiError?.kind === 'rate_limited' && guest
          ? trf('Guest questions for today are used up on this network. Sign in with Google for {limit} a day of your own.', { limit: DAILY_QUESTION_LIMIT })
          : (apiError?.message ?? tr('Something went wrong. Please try again.')),
      )
      // Give the question back so it can be retried without retyping.
      setMessages((list) => list.slice(0, -1))
      setDraft(message)
    } finally {
      setBusy(false)
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    void send(draft)
  }
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void send(draft)
    }
  }

  const started = messages.length > 0
  return (
    <section aria-labelledby="assistant-heading" className="mx-auto flex min-h-[calc(100svh-22rem)] max-w-3xl flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="eyebrow flex items-center gap-2.5">
          <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-risk-low" />
          {tr('Trip assistant')}
        </p>
        <div className="flex items-center gap-2">
          {auth.mode === 'demo' && <Badge tone="warn">{tr('Demo replies')}</Badge>}
          {started && (
            <button type="button" className={linkButtonClass} onClick={clearChat} disabled={busy}>
              <ClearIcon width={16} height={16} /> {tr('Clear chat')}
            </button>
          )}
          {guest ? (
            auth.mode !== 'unconfigured' && (
              <button type="button" className={linkButtonClass} onClick={onSignInRequested}>
                {tr('Sign in for more questions')} <ArrowIcon width={16} height={16} />
              </button>
            )
          ) : (
            <button
              type="button"
              className={linkButtonClass}
              onClick={() => {
                for (const key of [...chats.keys()]) if (key.startsWith(user.email)) chats.delete(key)
                void auth.signOut().then(() => onSignedOut())
              }}
              aria-label={`Sign out ${user.email}`}
            >
              <SignOutIcon width={16} height={16} /> {tr('Sign out')}
            </button>
          )}
        </div>
      </div>

      <motion.div layout transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }} className={cx(started ? 'mt-4' : 'mt-[9svh] text-center')}>
        <h1
          id="assistant-heading"
          className={cx('display transition-[font-size] duration-700 ease-out', started ? 'text-3xl' : 'text-6xl sm:text-7xl')}
        >
          <Words text={tr('Ask about *your trip*')} delay={0.9} />
        </h1>
        {!started && (
          <motion.p
            className="mx-auto mt-5 max-w-lg text-lg text-mist-200"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.9, delay: 1.3 }}
          >
            {tr('It reads the live fog forecast, works out the risk around your flight and can draft a message or a calendar reminder. It never sends anything itself.')}
          </motion.p>
        )}
      </motion.div>

      <div className="mt-8 flex-1 space-y-7" role="log" aria-live="polite" aria-label="Conversation">
        {!started && (
          <ul className="mx-auto grid max-w-xl gap-2.5">
            {SUGGESTIONS.map((suggestion, i) => (
              <motion.li
                key={suggestion}
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.8, delay: 1.5 + i * 0.12, ease: [0.22, 1, 0.36, 1] }}
              >
                <button
                  type="button"
                  onClick={() => void send(suggestion)}
                  className="group glass-soft flex w-full items-center gap-4 rounded-2xl px-5 py-4 text-left transition duration-500 hover:border-mist-50/25 hover:bg-mist-50/[0.07]"
                >
                  <span className="display text-xl italic text-mist-400 transition-colors duration-500 group-hover:text-runway">
                    0{i + 1}
                  </span>
                  <span className="flex-1 text-mist-100">{suggestion}</span>
                  <ArrowIcon
                    width={18}
                    height={18}
                    className="shrink-0 -translate-x-2 text-mist-50 opacity-0 transition duration-500 group-hover:translate-x-0 group-hover:opacity-100"
                  />
                </button>
              </motion.li>
            ))}
          </ul>
        )}
        <AnimatePresence initial={false}>
          {messages.map((message) =>
            message.role === 'user' ? (
              <motion.div
                key={message.id}
                initial={{ opacity: 0, y: 20, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ type: 'spring', stiffness: 260, damping: 26 }}
                className="flex justify-end"
              >
                <div className="max-w-[min(100%,32rem)] rounded-3xl rounded-br-md bg-mist-50 px-5 py-3 text-night-950">
                  <span className="sr-only">You: </span>
                  <p className="whitespace-pre-wrap leading-relaxed">{message.text}</p>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key={message.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.4 }}
                className="flex gap-4"
              >
                <Mark />
                <div className="glass min-w-0 flex-1 rounded-3xl rounded-tl-md px-5 py-4 sm:px-6 sm:py-5">
                  <p className="mb-2 text-xs text-mist-400">
                    <span className="sr-only">Assistant: </span>
                    <span aria-hidden="true">Fogcast</span>
                  </p>
                  {message.steps && message.steps.length > 0 && <Steps steps={message.steps} />}
                  <Reply text={message.text} />
                  {message.actions && message.actions.length > 0 && <Actions actions={message.actions} />}
                  {message.forecast?.issue_time && (
                    <p className="mt-3 text-xs text-mist-400">
                      {tr('Based on the forecast issued')} {fmtIst(new Date(message.forecast.issue_time))}
                    </p>
                  )}
                </div>
              </motion.div>
            ),
          )}
        </AnimatePresence>
        {busy && (
          <motion.div
            className="flex items-center gap-4"
            aria-label="The assistant is thinking"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <Mark />
            <span className="shimmer-text text-[1.05rem]">{tr('Reading the forecast')}</span>
          </motion.div>
        )}
        <div ref={end} />
      </div>

      {error && (
        <p role="alert" className="mt-4 flex items-start gap-2 rounded-2xl border border-beacon/40 bg-beacon/10 px-4 py-3 text-sm text-beacon">
          <AlertIcon width={18} height={18} className="mt-0.5 shrink-0" />
          {error}
        </p>
      )}

      <motion.form
        onSubmit={onSubmit}
        className="relative z-10 mt-8"
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.9, delay: 1.1, ease: [0.22, 1, 0.36, 1] }}
      >
        <label htmlFor={inputId} className="sr-only">
          Your question
        </label>
        <div
          className={cx(
            'glass flex items-end gap-2 !rounded-[1.75rem] p-2 pl-5 transition-shadow duration-500 focus-within:!border-mist-50/35',
            dictation.listening && '!border-runway/60 shadow-[0_0_0_4px_rgb(245_194_101/0.12)]',
          )}
        >
          <textarea
            id={inputId}
            value={draft}
            onChange={(event) => setDraft(event.target.value.slice(0, MAX_MESSAGE_CHARS))}
            onKeyDown={onKeyDown}
            rows={1}
            maxLength={MAX_MESSAGE_CHARS}
            disabled={limitReached}
            placeholder={
              limitReached
                ? tr('Daily limit reached')
                : dictation.listening
                  ? voiceLang === 'hi-IN'
                    ? 'बोलिए…'
                    : 'Listening…'
                  : tr('My flight leaves at 06:05 tomorrow…')
            }
            className="max-h-40 min-h-11 flex-1 resize-none bg-transparent py-2.5 text-mist-50 [field-sizing:content] placeholder:text-mist-400 focus:outline-none"
          />
          {dictation.supported && !limitReached && (
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setVoiceLang((l) => (l === 'en-IN' ? 'hi-IN' : 'en-IN'))}
                disabled={dictation.listening}
                aria-label={`Voice language: ${voiceLang === 'hi-IN' ? 'Hindi' : 'English'}. Switch`}
                title="Language you will speak in"
                className="h-9 rounded-full px-2.5 text-xs font-semibold tracking-wide text-mist-300 transition-colors hover:text-mist-50 disabled:opacity-50"
              >
                {voiceLang === 'hi-IN' ? 'हिं' : 'EN'}
              </button>
              <button
                type="button"
                onClick={toggleMic}
                aria-pressed={dictation.listening}
                aria-label={dictation.listening ? 'Stop listening' : 'Speak your question'}
                title={dictation.listening ? 'Stop listening' : 'Speak your question'}
                className={cx(
                  'relative grid h-11 w-11 place-items-center rounded-full transition duration-300',
                  dictation.listening
                    ? 'bg-runway text-night-950'
                    : 'border border-mist-50/15 text-mist-100 hover:border-mist-50/40 hover:bg-mist-50/5',
                )}
              >
                {dictation.listening && (
                  <span className="absolute inset-0 animate-ping rounded-full bg-runway/40" aria-hidden="true" />
                )}
                <MicIcon width={18} height={18} className="relative" />
              </button>
            </div>
          )}
          <button
            type="submit"
            disabled={busy || limitReached || draft.trim() === ''}
            aria-label="Send question"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-mist-50 text-night-950 transition duration-500 hover:scale-105 hover:bg-white active:scale-95 disabled:scale-100 disabled:bg-mist-50/15 disabled:text-mist-400"
          >
            <SendIcon width={18} height={18} />
          </button>
        </div>
        <div className="mt-2 flex justify-between px-2 text-xs text-mist-400">
          <span role={dictation.error ? 'alert' : undefined} className={cx(dictation.error && 'text-beacon')}>
            {dictation.error ??
              `${trf(guest ? 'As a guest, up to {limit} questions a day.' : 'Up to {limit} questions a day.', { limit })} ${tr('Type or tap the microphone to speak, in English or Hindi.')}`}
          </span>
          <span className={cx(draft.length > MAX_MESSAGE_CHARS - 100 && 'text-beacon')}>
            {draft.length}/{MAX_MESSAGE_CHARS}
          </span>
        </div>
      </motion.form>
    </section>
  )
}

type AuthView = 'signin' | 'signup' | 'confirm'

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.2-.1-2.4-.4-3.5z" />
    </svg>
  )
}

interface SignInProps {
  notice: string | null
  onSignedIn: (user: AuthUser) => void
  onGuest: () => void
}

function SignIn({ notice, onSignedIn, onGuest }: SignInProps) {
  const [view, setView] = useState<AuthView>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(notice)
  const [info, setInfo] = useState<string | null>(null)
  const id = useId()
  const demo = auth.mode === 'demo'
  // With email sign-up off, accounts come from Google only, so the email form is not shown.
  const emailForm = config.emailSignUp

  async function finish() {
    const user = await auth.currentUser()
    if (user) onSignedIn(user)
    else setError('Sign-in did not complete. Please try again.')
  }

  async function run(task: () => Promise<void>) {
    setBusy(true)
    setError(null)
    setInfo(null)
    try {
      await task()
    } catch (err) {
      setError(auth.mode === 'unconfigured' && err instanceof Error ? err.message : authErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (view === 'confirm') {
        await auth.confirm(email, code.trim())
        const outcome = await auth.signIn(email, password)
        if (outcome === 'signed_in') await finish()
        else {
          setView('signin')
          setInfo('Email confirmed. Please sign in.')
        }
        return
      }
      const outcome = view === 'signup' ? await auth.signUp(email, password) : await auth.signIn(email, password)
      if (outcome === 'confirm_required') {
        setView('confirm')
        setInfo(`We sent a 6-digit code to ${email}.`)
      } else if (outcome === 'signed_up') {
        const signedIn = await auth.signIn(email, password)
        if (signedIn === 'signed_in') await finish()
      } else if (outcome === 'signed_in') {
        await finish()
      } else {
        setError('This account needs a sign-in step this app does not support.')
      }
    })
  }

  const field = 'glass-soft min-h-12 w-full rounded-2xl px-4 text-mist-50 placeholder:text-mist-400'
  return (
    <div className="mx-auto grid max-w-4xl gap-5 md:grid-cols-2 md:items-center">
      <div>
        <p className="eyebrow">{tr('Trip assistant')}</p>
        <h1 className="display mt-3 text-5xl leading-[1.03] sm:text-6xl"><Words text={tr('Plan around the fog, *in plain words*')} delay={0.9} /></h1>
        <p className="mt-5 text-lg text-mist-100">
          {trf(
            'As a guest you get {guest} questions a day, shared with everyone on your network. Sign in with Google for {limit} a day of your own.',
            { guest: GUEST_QUESTION_LIMIT, limit: DAILY_QUESTION_LIMIT },
          )}
        </p>
        <ul className="mt-7 grid gap-4">
          {[
            { icon: ClockIcon, text: tr('When to leave home for your flight') },
            { icon: PlaneIcon, text: tr('Whether a landing or pickup looks clear') },
            { icon: CalendarIcon, text: tr('A message or reminder, drafted but never sent for you') },
          ].map((item, i) => (
            <motion.li
              key={item.text}
              className="flex items-center gap-4 text-mist-100"
              initial={{ opacity: 0, x: -16 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.8, delay: 1.3 + i * 0.12, ease: [0.22, 1, 0.36, 1] }}
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-mist-50/15 text-runway">
                <item.icon width={18} height={18} />
              </span>
              {item.text}
            </motion.li>
          ))}
        </ul>
      </div>
      <Card index={0} aria-labelledby={`${id}-title`}>
        <h2 id={`${id}-title`} className="text-xl font-semibold">
          {tr(demo ? 'Demo sign-in' : view === 'confirm' ? 'Confirm your email' : view === 'signup' ? 'Create an account' : 'Sign in')}
        </h2>
        {demo ? (
          <div className="mt-4 grid gap-4">
            <p className="text-mist-200">
              {tr('This site is running on sample data, so sign-in is simulated and replies come from a built-in stand-in for the assistant.')}
            </p>
            <Button onClick={() => void run(async () => { await auth.signIn('', ''); await finish() })} disabled={busy}>
              {tr('Continue to the demo assistant')}
            </Button>
          </div>
        ) : auth.mode === 'unconfigured' ? (
          <p className="mt-4 text-mist-200">{tr('Sign-in is not configured for this site yet, so the assistant is unavailable.')}</p>
        ) : (
          <>
          {auth.google && view !== 'confirm' && (
            <div className="mt-5 grid gap-4">
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(() => auth.signInWithGoogle())}
                className="flex min-h-12 items-center justify-center gap-3 rounded-full bg-mist-50 px-5 font-semibold text-night-950 transition duration-500 hover:bg-white disabled:opacity-60"
              >
                <GoogleMark /> {tr('Continue with Google')}
              </button>
              {emailForm && (
                <p className="flex items-center gap-3 text-xs text-mist-400" aria-hidden="true">
                  <span className="h-px flex-1 bg-mist-50/15" /> {tr('or with email')} <span className="h-px flex-1 bg-mist-50/15" />
                </p>
              )}
            </div>
          )}
          {!emailForm && !auth.google && (
            <p className="mt-4 text-mist-200">{tr('Accounts are not available on this site. You can still ask as a guest.')}</p>
          )}
          {emailForm && (
          <form className="mt-5 grid gap-4" onSubmit={onSubmit} noValidate={false}>
            {view !== 'confirm' && (
              <Segmented
                label="I want to"
                value={view}
                onChange={(next) => { setView(next); setError(null) }}
                options={[
                  { value: 'signin', label: tr('Sign in') },
                  { value: 'signup', label: tr('Create account') },
                ]}
              />
            )}
            {view === 'confirm' ? (
              <div>
                <label htmlFor={`${id}-code`} className="eyebrow mb-2 block">{tr('Confirmation code')}</label>
                <input id={`${id}-code`} className={cx(field, 'text-center text-2xl tracking-[0.4em]')} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} />
              </div>
            ) : (
              <>
                <div>
                  <label htmlFor={`${id}-email`} className="eyebrow mb-2 block">{tr('Email')}</label>
                  <input id={`${id}-email`} className={field} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div>
                  <label htmlFor={`${id}-password`} className="eyebrow mb-2 block">{tr('Password')}</label>
                  <input id={`${id}-password`} className={field} type="password" autoComplete={view === 'signup' ? 'new-password' : 'current-password'} minLength={view === 'signup' ? PASSWORD_MIN_LENGTH : undefined} required value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby={`${id}-password-help`} />
                  <p id={`${id}-password-help`} className="mt-2 text-xs text-mist-300">
                    {view === 'signup' ? trf('At least {n} characters, with a lowercase letter and a number.', { n: PASSWORD_MIN_LENGTH }) : tr('Your password is checked without being sent over the network (SRP).')}
                  </p>
                </div>
              </>
            )}
            <Button type="submit" disabled={busy}>
              {tr(busy ? 'Please wait…' : view === 'confirm' ? 'Confirm and sign in' : view === 'signup' ? 'Create account' : 'Sign in')}
            </Button>
            {view === 'confirm' && (
              <button type="button" className="text-sm font-semibold text-runway underline-offset-4 hover:underline" onClick={() => void run(async () => { await auth.resendCode(email); setInfo('A new code is on its way.') })}>
                {tr('Send a new code')}
              </button>
            )}
          </form>
          )}
          </>
        )}
        <button type="button" className="mt-4 w-full text-sm font-semibold text-runway underline-offset-4 hover:underline" onClick={onGuest}>
          {tr('Continue as a guest instead')}
        </button>
        {info && <p role="status" className="mt-4 text-sm text-risk-low">{info}</p>}
        {error && <p role="alert" className="mt-4 text-sm text-beacon">{error}</p>}
      </Card>
    </div>
  )
}

export default function AssistantScreen() {
  const airport = useAirport()
  const [user, setUser] = useState<AuthUser | null | undefined>(undefined)
  const [notice, setNotice] = useState<string | null>(null)
  const [signingIn, setSigningIn] = useState(false)

  useEffect(() => {
    let live = true
    auth
      .currentUser()
      .then((current) => live && setUser(current))
      .catch(() => live && setUser(null))
    return () => {
      live = false
    }
  }, [])

  if (user === undefined) return <div className="skeleton h-96 rounded-2xl" aria-busy="true" />
  // Nobody needs an account to try the assistant: visitors start as guests with a small daily
  // allowance and can sign in (Google or email) for more.
  if (user === null && (signingIn || notice)) {
    return (
      <SignIn
        notice={notice}
        onSignedIn={(next) => { setNotice(null); setSigningIn(false); setUser(next) }}
        onGuest={() => { setNotice(null); setSigningIn(false) }}
      />
    )
  }
  return (
    <Chat
      key={`${user?.email ?? 'guest'}.${airport.code}`}
      user={user}
      onSignedOut={(message) => { setNotice(message ?? null); setUser(null) }}
      onSignInRequested={() => setSigningIn(true)}
    />
  )
}
