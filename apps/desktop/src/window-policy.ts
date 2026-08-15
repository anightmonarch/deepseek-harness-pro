/** BrowserWindow renderer settings required by the desktop security boundary. */
export function secureWebPreferences(): {
  readonly sandbox: true
  readonly contextIsolation: true
  readonly nodeIntegration: false
  readonly webSecurity: true
} {
  return {
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    webSecurity: true,
  }
}

/** Result of classifying a navigation request from the desktop renderer. */
export type NavigationDecision =
  | { readonly kind: 'allow' }
  | { readonly kind: 'external'; readonly url: string }
  | { readonly kind: 'deny' }

/** Allow only the current loopback origin in the main frame. */
export function classifyNavigation(
  url: string,
  origin: string,
  isMainFrame = true,
): NavigationDecision {
  if (!isMainFrame) return { kind: 'deny' }
  try {
    const target = new URL(url)
    const current = new URL(origin)
    if (
      target.protocol === 'http:'
      && target.hostname === '127.0.0.1'
      && target.port === current.port
      && current.protocol === 'http:'
      && current.hostname === '127.0.0.1'
    ) {
      return { kind: 'allow' }
    }
    if (target.protocol === 'https:') return { kind: 'external', url }
  } catch {
    return { kind: 'deny' }
  }
  return { kind: 'deny' }
}
