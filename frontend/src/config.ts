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
}

export function readConfig(env: Record<string, string | undefined>): AppConfig {
  const apiUrl = clean(env.VITE_API_URL).replace(/\/+$/, '')
  const userPoolId = clean(env.VITE_USER_POOL_ID)
  const userPoolClientId = clean(env.VITE_USER_POOL_CLIENT_ID)
  const demo = apiUrl === ''
  return {
    apiUrl,
    demo,
    region: clean(env.VITE_AWS_REGION) || 'ap-south-1',
    userPoolId,
    userPoolClientId,
    authConfigured: demo || (userPoolId !== '' && userPoolClientId !== ''),
  }
}

export const config: AppConfig = readConfig(import.meta.env)
