/** The only stdout line that authorizes the desktop window to load the Web UI. */
const READY = /^dsh web: (http:\/\/127\.0\.0\.1:([1-9]\d{0,4}))$/u

/** The local HTTP origin and port announced by the dsh Web profile. */
export interface DshReadiness {
  readonly origin: string
  readonly port: number
}

/** Stable error raised when a desktop startup protocol value is invalid. */
export class HarnessProcessError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(`${code}: ${message}`)
    this.name = 'HarnessProcessError'
    this.code = code
  }
}

/** Parse one complete dsh stdout line and reject every non-loopback origin. */
export function parseReadinessLine(line: string): DshReadiness {
  const match = READY.exec(line.trim())
  if (match?.[1] === undefined || match[2] === undefined) {
    throw new HarnessProcessError('DSH_READY_INVALID', `invalid readiness line: ${line.trim()}`)
  }
  return { origin: match[1], port: Number(match[2]) }
}
