/** Error codes rendered by the desktop local failure page. */
export type DesktopFailureCode =
  | 'RUNTIME_MISSING'
  | 'RUNTIME_INVALID'
  | 'DSH_START_FAILED'
  | 'DSH_READY_TIMEOUT'
  | 'DSH_READY_INVALID'
  | 'WEBUI_LOAD_FAILED'
  | 'DSH_EXITED'
  | 'SHUTDOWN_TIMEOUT'

/** Stable failure data shown to the user and written to the desktop log. */
export interface DesktopFailure {
  readonly code: DesktopFailureCode
  readonly summary: string
  readonly detail: string
}

const summaries: Record<DesktopFailureCode, string> = {
  RUNTIME_MISSING: '桌面运行时缺失',
  RUNTIME_INVALID: '桌面运行时无效',
  DSH_START_FAILED: 'Harness 启动失败',
  DSH_READY_TIMEOUT: 'Harness 就绪超时',
  DSH_READY_INVALID: 'Harness 就绪信息无效',
  WEBUI_LOAD_FAILED: 'WebUI 加载失败',
  DSH_EXITED: 'Harness 意外退出',
  SHUTDOWN_TIMEOUT: 'Harness 关闭超时',
}

/** Error carrying the structured failure that the main process can render. */
export class DesktopFailureError extends Error {
  readonly failure: DesktopFailure

  constructor(failure: DesktopFailure) {
    super(`${failure.code}: ${failure.summary}`)
    this.name = 'DesktopFailureError'
    this.failure = failure
  }
}

/** Remove credentials and bearer values from diagnostics before persistence. */
export function redactDiagnostic(value: string): string {
  return value
    .replace(/(authorization:\s*bearer\s+)[^\s]+/giu, '$1[REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]+\b/gu, '[REDACTED]')
}

/** Create a user-facing failure with a stable code and redacted detail. */
export function createDesktopFailure(code: DesktopFailureCode, detail: string): DesktopFailure {
  return { code, summary: summaries[code], detail: redactDiagnostic(detail) }
}
