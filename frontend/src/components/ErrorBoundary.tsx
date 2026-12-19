import { tr } from '../lib/i18n'
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from './ui'

interface Props {
  children: ReactNode
  /** What the failed area was, for the message: "This screen", "The backdrop". */
  what?: string
  /** Render nothing instead of a message (for decoration the page works without). */
  silent?: boolean
}

interface State {
  failed: boolean
}

/**
 * Stops a rendering error in one part of the page from blanking all of it. The rest of the
 * site (navigation, other screens) keeps working, and the visitor is offered a way back.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Fogcast screen failed to render', error, info.componentStack)
  }

  private recover = (): void => {
    // A saved conversation is the only stored data a screen reads; drop it in case it is the cause.
    try {
      for (const key of Object.keys(sessionStorage)) {
        if (key.startsWith('fogcast.chat.')) sessionStorage.removeItem(key)
      }
    } catch {
      // Storage unavailable: nothing to clear.
    }
    this.setState({ failed: false })
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children
    if (this.props.silent) return null
    return (
      <div role="alert" className="glass mx-auto flex max-w-xl flex-wrap items-center gap-4 rounded-2xl p-6">
        <p className="min-w-0 flex-1 text-mist-100">
          {this.props.what ?? 'This screen'} ran into a problem and could not be shown. The rest of the site still works.
        </p>
        <Button variant="ghost" onClick={this.recover}>
          {tr('Try again')}
        </Button>
      </div>
    )
  }
}
