/** Runtime configuration from Vite env variables. With no API URL the app runs in demo mode. */

const clean = (value: string | undefined): string => (value ?? '').trim()

export interface AppConfig {
  /** Base URL of the HTTP API without a trailing slash; empty in demo mode. */
  apiUrl: string
  demo: boolean
  region: string
  userPoolId: string
  userPoolClientId: string
  /** True when sign-in can work: demo mode (simulated) or both Cognito ids present. */
  authConfigured: boolean
  /** Cognito OAuth domain (host only); needed for "Continue with Google". */
  authDomain: string
  /** True when the stack has a Google identity provider and the OAuth domain is known. */
  googleSignIn: boolean
  /** False when the stack refuses new email + password accounts (Google or guest only). */
  emailSignUp: boolean
  /** Questions a day for a signed-in user and for a guest, as the deployed stack enforces them. */
  dailyLimit: number
  guestLimit: number
  /** Public Web Push key; empty when the deployment has no flight-watch alerts. */
  vapidPublicKey: string
  /** True when the deployment can look a flight up by its number. */
  flightLookup: boolean
}

const count = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(clean(value), 10)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback
}

export function readConfig(env: Record<string, string | undefined>): AppConfig {
  const apiUrl = clean(env.VITE_API_URL).replace(/\/+$/, '')
  const userPoolId = clean(env.VITE_USER_POOL_ID)
  const userPoolClientId = clean(env.VITE_USER_POOL_CLIENT_ID)
  const demo = apiUrl === ''
  const authDomain = clean(env.VITE_AUTH_DOMAIN).replace(/^https?:\/\//, '').replace(/\/+$/, '')
  return {
    apiUrl,
    demo,
    region: clean(env.VITE_AWS_REGION) || 'ap-south-1',
    userPoolId,
    userPoolClientId,
    authConfigured: demo || (userPoolId !== '' && userPoolClientId !== ''),
    authDomain,
    dailyLimit: count(env.VITE_DAILY_LIMIT, 40),
    guestLimit: count(env.VITE_GUEST_LIMIT, 15),
    vapidPublicKey: clean(env.VITE_VAPID_PUBLIC_KEY),
    flightLookup: demo || clean(env.VITE_FLIGHT_LOOKUP) === 'true',
    emailSignUp: clean(env.VITE_EMAIL_SIGN_UP) !== 'false',
    googleSignIn: !demo && authDomain !== '' && clean(env.VITE_GOOGLE_SIGN_IN) === 'true',
  }
}

export const config: AppConfig = readConfig(import.meta.env)
