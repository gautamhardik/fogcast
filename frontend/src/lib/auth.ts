/**
 * Sign-in for the trip assistant. With Cognito configured it uses email + password over SRP
 * (the password itself is never sent). In demo mode sign-in is simulated and clearly labelled.
 * The Amplify library is loaded only when this is first used, to keep the first page light.
 */
import { config, type AppConfig } from '../config'

export interface AuthUser {
  email: string
}

export type SignInOutcome = 'signed_in' | 'confirm_required' | 'unsupported'
export type SignUpOutcome = 'signed_up' | 'confirm_required'

export interface AuthClient {
  mode: 'demo' | 'cognito' | 'unconfigured'
  currentUser(): Promise<AuthUser | null>
  signIn(email: string, password: string): Promise<SignInOutcome>
  signUp(email: string, password: string): Promise<SignUpOutcome>
  confirm(email: string, code: string): Promise<void>
  resendCode(email: string): Promise<void>
  signOut(): Promise<void>
  /** A current id token for the API, refreshed if needed; null when signed out. */
  idToken(): Promise<string | null>
}

export const PASSWORD_MIN_LENGTH = 10

const FRIENDLY: Record<string, string> = {
  NotAuthorizedException: 'Incorrect email or password.',
  UserNotFoundException: 'Incorrect email or password.',
  UsernameExistsException: 'An account with this email already exists. Try signing in.',
  InvalidPasswordException: `Use at least ${PASSWORD_MIN_LENGTH} characters with a lowercase letter and a number.`,
  InvalidParameterException: 'Please check the email address and password.',
  CodeMismatchException: 'That code is not right. Please check it and try again.',
  ExpiredCodeException: 'That code has expired. Request a new one.',
  LimitExceededException: 'Too many attempts. Please wait a few minutes and try again.',
  TooManyRequestsException: 'Too many attempts. Please wait a few minutes and try again.',
  UserAlreadyAuthenticatedException: 'You are already signed in.',
  NetworkError: 'Could not reach the sign-in service. Check your connection.',
}

/** A message safe to show, without leaking whether an account exists. */
export function authErrorMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : ''
  return FRIENDLY[name] ?? 'Sign-in did not work. Please try again.'
}

const DEMO_KEY = 'fogcast.demo.signedIn'

function demoAuth(): AuthClient {
  const user: AuthUser = { email: 'demo traveller' }
  const signedIn = () => sessionStorage.getItem(DEMO_KEY) === '1'
  return {
    mode: 'demo',
    currentUser: async () => (signedIn() ? user : null),
    signIn: async () => {
      sessionStorage.setItem(DEMO_KEY, '1')
      return 'signed_in'
    },
    signUp: async () => {
      sessionStorage.setItem(DEMO_KEY, '1')
      return 'signed_up'
    },
    confirm: async () => undefined,
    resendCode: async () => undefined,
    signOut: async () => sessionStorage.removeItem(DEMO_KEY),
    idToken: async () => (signedIn() ? 'demo' : null),
  }
}

function unconfiguredAuth(): AuthClient {
  const fail = async (): Promise<never> => {
    throw new Error('Sign-in is not configured for this site.')
  }
  return {
    mode: 'unconfigured',
    currentUser: async () => null,
    signIn: fail,
    signUp: fail,
    confirm: fail,
    resendCode: fail,
    signOut: async () => undefined,
    idToken: async () => null,
  }
}

function cognitoAuth(cfg: AppConfig): AuthClient {
  let loaded: Promise<typeof import('aws-amplify/auth')> | null = null
  const load = () => {
    loaded ??= (async () => {
      const [{ Amplify }, auth] = await Promise.all([import('aws-amplify'), import('aws-amplify/auth')])
      Amplify.configure({
        Auth: {
          Cognito: {
            userPoolId: cfg.userPoolId,
            userPoolClientId: cfg.userPoolClientId,
            loginWith: { email: true },
            signUpVerificationMethod: 'code',
          },
        },
      })
      return auth
    })()
    return loaded
  }
  return {
    mode: 'cognito',
    async currentUser() {
      const auth = await load()
      try {
        const user = await auth.getCurrentUser()
        return { email: user.signInDetails?.loginId ?? user.username }
      } catch {
        return null
      }
    },
    async signIn(email, password) {
      const auth = await load()
      const { nextStep } = await auth.signIn({ username: email, password })
      if (nextStep.signInStep === 'DONE') return 'signed_in'
      if (nextStep.signInStep === 'CONFIRM_SIGN_UP') return 'confirm_required'
      return 'unsupported'
    },
    async signUp(email, password) {
      const auth = await load()
      const { nextStep } = await auth.signUp({
        username: email,
        password,
        options: { userAttributes: { email } },
      })
      return nextStep.signUpStep === 'DONE' ? 'signed_up' : 'confirm_required'
    },
    async confirm(email, code) {
      const auth = await load()
      await auth.confirmSignUp({ username: email, confirmationCode: code })
    },
    async resendCode(email) {
      const auth = await load()
      await auth.resendSignUpCode({ username: email })
    },
    async signOut() {
      const auth = await load()
      await auth.signOut()
    },
    async idToken() {
      const auth = await load()
      try {
        const session = await auth.fetchAuthSession()
        return session.tokens?.idToken?.toString() ?? null
      } catch {
        return null
      }
    },
  }
}

export function createAuth(cfg: AppConfig): AuthClient {
  if (cfg.demo) return demoAuth()
  if (!cfg.authConfigured) return unconfiguredAuth()
  return cognitoAuth(cfg)
}

export const auth: AuthClient = createAuth(config)
