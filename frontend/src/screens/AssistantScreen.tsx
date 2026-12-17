import { Words } from '../components/kinetic'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { AlertIcon, CalendarIcon, CheckIcon, CopyIcon, SendIcon, SignOutIcon } from '../components/icons'
import { cx } from '../components/cx'
import { Badge, Button, Card, linkButtonClass, Segmented } from '../components/ui'
import { api, ApiError, DAILY_QUESTION_LIMIT, MAX_MESSAGE_CHARS } from '../lib/api'
import { auth, authErrorMessage, PASSWORD_MIN_LENGTH, type AuthUser } from '../lib/auth'
import { downloadTextFile, safeShareHref } from '../lib/share'
import { fmtIst } from '../lib/time'
import type { AgentAction, AgentResponse, ChatTurn } from '../lib/types'

interface Message extends ChatTurn {
  id: number
  actions?: AgentAction[]
  forecast?: AgentResponse['forecast']
}

const SUGGESTIONS = [
  'My flight leaves at 06:05 tomorrow. When should I leave home?',
  'I land at 07:30. Will fog delay the pickup?',
  'What is the safest time to fly out in the next two days?',
]

function Actions({ actions }: { actions: AgentAction[] }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="mt-3 grid gap-2">
      {actions.map((action, i) => {
        if (action.type === 'calendar') {
          return (
            <div key={i} className="glass-soft flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3">
              <div className="min-w-0">
                <p className="eyebrow">Reminder</p>
                <p className="truncate font-semibold text-mist-50">{action.title}</p>
                <p className="text-sm text-mist-300">{action.time}</p>
              </div>
              <button type="button" className={linkButtonClass} onClick={() => downloadTextFile('fogcast-reminder.ics', action.ics, 'text/calendar')}>
                <CalendarIcon width={16} height={16} /> Add to calendar
              </button>
            </div>
          )
        }
        const links = (['whatsapp', 'sms', 'email'] as const)
          .map((kind) => ({ kind, href: safeShareHref(kind, action[kind]) }))
          .filter((link): link is { kind: 'whatsapp' | 'sms' | 'email'; href: string } => link.href !== null)
        const labels = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email' }
        return (
          <div key={i} className="glass-soft rounded-2xl p-3">
            <p className="eyebrow">Message draft · nothing is sent until you choose</p>
            <p className="mt-1.5 whitespace-pre-wrap text-mist-100">{action.text}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {links.map((link) => (
                <a key={link.kind} className={linkButtonClass} href={link.href} target={link.kind === 'whatsapp' ? '_blank' : undefined} rel="noopener noreferrer">
                  {labels[link.kind]}
                </a>
              ))}
              <button
                type="button"
                className={linkButtonClass}
                onClick={() => {
                  void navigator.clipboard.writeText(action.text).then(() => {
                    setCopied(true)
                    setTimeout(() => setCopied(false), 1800)
                  })
                }}
              >
                {copied ? <CheckIcon width={16} height={16} /> : <CopyIcon width={16} height={16} />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Chat({ user, onSignedOut }: { user: AuthUser; onSignedOut: (notice?: string) => void }) {
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [limitReached, setLimitReached] = useState(false)
  const nextId = useRef(1)
  const end = useRef<HTMLDivElement>(null)
  const inputId = useId()

  useEffect(() => {
    end.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [messages, busy])

  async function send(text: string) {
    const message = text.trim()
    if (!message || busy || limitReached) return
    const history: ChatTurn[] = messages.map(({ role, text: t }) => ({ role, text: t }))
    setMessages((list) => [...list, { id: nextId.current++, role: 'user', text: message }])
    setDraft('')
    setError(null)
    setBusy(true)
    try {
      const token = await auth.idToken()
      if (!token) throw new ApiError('unauthorized', 401, 'Your session has expired. Please sign in again.')
      const response = await api.askAgent(message, history, token)
      setMessages((list) => [
        ...list,
        {
          id: nextId.current++,
          role: 'assistant',
          text: response.reply || 'I could not produce an answer. Please try rephrasing.',
          actions: response.actions ?? [],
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
      setError(apiError?.message ?? 'Something went wrong. Please try again.')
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

  return (
    <Card index={0} aria-labelledby="assistant-heading" className="flex min-h-[70svh] flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="eyebrow">Trip assistant</p>
          <h1 id="assistant-heading" className="display mt-1 text-3xl sm:text-4xl">
            <Words text="Ask about *your trip*" delay={0.9} />
          </h1>
        </div>
        <div className="flex items-center gap-2">
          {auth.mode === 'demo' && <Badge tone="warn">Demo replies</Badge>}
          <button
            type="button"
            className={linkButtonClass}
            onClick={() => void auth.signOut().then(() => onSignedOut())}
            aria-label={`Sign out ${user.email}`}
          >
            <SignOutIcon width={16} height={16} /> Sign out
          </button>
        </div>
      </div>

      <div className="mt-6 flex-1 space-y-4" role="log" aria-live="polite" aria-label="Conversation">
        {messages.length === 0 && (
          <div className="grid gap-3 py-4">
            <p className="max-w-xl text-mist-200">
              The assistant reads the live fog forecast, works out the risk around your flight and
              can draft a message or a calendar reminder. It never sends anything itself.
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {SUGGESTIONS.map((suggestion, i) => (
                <motion.button
                  key={suggestion}
                  type="button"
                  onClick={() => void send(suggestion)}
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.3 + i * 0.1 }}
                  whileHover={{ y: -4 }}
                  className="glass-soft rounded-2xl p-4 text-left text-sm font-medium text-mist-100 transition-colors hover:bg-white/10"
                >
                  {suggestion}
                </motion.button>
              ))}
            </div>
          </div>
        )}
        <AnimatePresence initial={false}>
          {messages.map((message) => (
            <motion.div
              key={message.id}
              initial={{ opacity: 0, y: 16, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ type: 'spring', stiffness: 320, damping: 28 }}
              className={cx('flex', message.role === 'user' ? 'justify-end' : 'justify-start')}
            >
              <div
                className={cx(
                  'max-w-[min(100%,38rem)] rounded-2xl px-4 py-3',
                  message.role === 'user'
                    ? 'rounded-br-lg bg-mist-50 text-night-950'
                    : 'glass-soft rounded-bl-lg text-mist-50',
                )}
              >
                <span className="sr-only">{message.role === 'user' ? 'You: ' : 'Assistant: '}</span>
                <p className="whitespace-pre-wrap leading-relaxed">{message.text}</p>
                {message.actions && message.actions.length > 0 && <Actions actions={message.actions} />}
                {message.forecast?.issue_time && (
                  <p className="mt-2 text-xs text-mist-400">
                    Based on the forecast issued {fmtIst(new Date(message.forecast.issue_time))}
                  </p>
                )}
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
        {busy && (
          <div className="flex justify-start" aria-label="The assistant is thinking">
            <div className="glass-soft flex items-center gap-1.5 rounded-2xl rounded-bl-lg px-4 py-4">
              {[0, 1, 2].map((i) => (
                <motion.span
                  key={i}
                  className="h-2 w-2 rounded-xl bg-mist-200"
                  animate={{ opacity: [0.3, 1, 0.3], y: [0, -4, 0] }}
                  transition={{ duration: 1.1, repeat: Infinity, delay: i * 0.16 }}
                />
              ))}
            </div>
          </div>
        )}
        <div ref={end} />
      </div>

      {error && (
        <p role="alert" className="mt-4 flex items-start gap-2 rounded-2xl border border-beacon/40 bg-beacon/10 px-4 py-3 text-sm text-beacon">
          <AlertIcon width={18} height={18} className="mt-0.5 shrink-0" />
          {error}
        </p>
      )}

      <form onSubmit={onSubmit} className="mt-4">
        <label htmlFor={inputId} className="sr-only">
          Your question
        </label>
        <div className="glass-soft flex items-end gap-2 rounded-2xl p-2 focus-within:border-runway/60">
          <textarea
            id={inputId}
            value={draft}
            onChange={(event) => setDraft(event.target.value.slice(0, MAX_MESSAGE_CHARS))}
            onKeyDown={onKeyDown}
            rows={2}
            maxLength={MAX_MESSAGE_CHARS}
            disabled={limitReached}
            placeholder={limitReached ? 'Daily limit reached' : 'For example: my flight leaves at 06:05 tomorrow'}
            className="min-h-12 flex-1 resize-none bg-transparent px-3 py-2 text-mist-50 placeholder:text-mist-400 focus:outline-none"
          />
          <Button type="submit" disabled={busy || limitReached || draft.trim() === ''} aria-label="Send question" className="!px-4">
            <SendIcon />
          </Button>
        </div>
        <div className="mt-2 flex justify-between text-xs text-mist-400">
          <span>Up to {DAILY_QUESTION_LIMIT} questions a day. Enter to send, Shift+Enter for a new line.</span>
          <span className={cx(draft.length > MAX_MESSAGE_CHARS - 100 && 'text-beacon')}>
            {draft.length}/{MAX_MESSAGE_CHARS}
          </span>
        </div>
      </form>
    </Card>
  )
}

type AuthView = 'signin' | 'signup' | 'confirm'

function SignIn({ notice, onSignedIn }: { notice: string | null; onSignedIn: (user: AuthUser) => void }) {
  const [view, setView] = useState<AuthView>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(notice)
  const [info, setInfo] = useState<string | null>(null)
  const id = useId()
  const demo = auth.mode === 'demo'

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
        <p className="eyebrow">Trip assistant</p>
        <h1 className="display mt-3 text-5xl leading-[1.03] sm:text-6xl"><Words text="Plan around the fog, *in plain words*" delay={0.9} /></h1>
        <p className="mt-4 text-lg text-mist-100">
          Ask when to leave, whether a landing looks clear, or for a safer time to fly. Sign in so
          each traveller gets a fair share of {DAILY_QUESTION_LIMIT} questions a day.
        </p>
      </div>
      <Card index={0} aria-labelledby={`${id}-title`}>
        <h2 id={`${id}-title`} className="text-xl font-semibold">
          {demo ? 'Demo sign-in' : view === 'confirm' ? 'Confirm your email' : view === 'signup' ? 'Create an account' : 'Sign in'}
        </h2>
        {demo ? (
          <div className="mt-4 grid gap-4">
            <p className="text-mist-200">
              This site is running on sample data, so sign-in is simulated and replies come from a
              built-in stand-in for the assistant.
            </p>
            <Button onClick={() => void run(async () => { await auth.signIn('', ''); await finish() })} disabled={busy}>
              Continue to the demo assistant
            </Button>
          </div>
        ) : auth.mode === 'unconfigured' ? (
          <p className="mt-4 text-mist-200">Sign-in is not configured for this site yet, so the assistant is unavailable.</p>
        ) : (
          <form className="mt-5 grid gap-4" onSubmit={onSubmit} noValidate={false}>
            {view !== 'confirm' && (
              <Segmented
                label="I want to"
                value={view}
                onChange={(next) => { setView(next); setError(null) }}
                options={[
                  { value: 'signin', label: 'Sign in' },
                  { value: 'signup', label: 'Create account' },
                ]}
              />
            )}
            {view === 'confirm' ? (
              <div>
                <label htmlFor={`${id}-code`} className="eyebrow mb-2 block">Confirmation code</label>
                <input id={`${id}-code`} className={cx(field, 'text-center text-2xl tracking-[0.4em]')} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} />
              </div>
            ) : (
              <>
                <div>
                  <label htmlFor={`${id}-email`} className="eyebrow mb-2 block">Email</label>
                  <input id={`${id}-email`} className={field} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div>
                  <label htmlFor={`${id}-password`} className="eyebrow mb-2 block">Password</label>
                  <input id={`${id}-password`} className={field} type="password" autoComplete={view === 'signup' ? 'new-password' : 'current-password'} minLength={view === 'signup' ? PASSWORD_MIN_LENGTH : undefined} required value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby={`${id}-password-help`} />
                  <p id={`${id}-password-help`} className="mt-2 text-xs text-mist-300">
                    {view === 'signup' ? `At least ${PASSWORD_MIN_LENGTH} characters, with a lowercase letter and a number.` : 'Your password is checked without being sent over the network (SRP).'}
                  </p>
                </div>
              </>
            )}
            <Button type="submit" disabled={busy}>
              {busy ? 'Please wait…' : view === 'confirm' ? 'Confirm and sign in' : view === 'signup' ? 'Create account' : 'Sign in'}
            </Button>
            {view === 'confirm' && (
              <button type="button" className="text-sm font-semibold text-runway underline-offset-4 hover:underline" onClick={() => void run(async () => { await auth.resendCode(email); setInfo('A new code is on its way.') })}>
                Send a new code
              </button>
            )}
          </form>
        )}
        {info && <p role="status" className="mt-4 text-sm text-risk-low">{info}</p>}
        {error && <p role="alert" className="mt-4 text-sm text-beacon">{error}</p>}
      </Card>
    </div>
  )
}

export default function AssistantScreen() {
  const [user, setUser] = useState<AuthUser | null | undefined>(undefined)
  const [notice, setNotice] = useState<string | null>(null)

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
  if (user === null) return <SignIn notice={notice} onSignedIn={(next) => { setNotice(null); setUser(next) }} />
  return <Chat user={user} onSignedOut={(message) => { setNotice(message ?? null); setUser(null) }} />
}
