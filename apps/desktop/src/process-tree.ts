/** Injectable process-group signal operation used by lifecycle tests. */
export type KillProcessGroup = (pid: number, signal: NodeJS.Signals) => void

/** Signal only a process group whose positive child pid was recorded by this app. */
export function signalOwnedProcessGroup(
  pid: number,
  signal: NodeJS.Signals,
  killProcessGroup: KillProcessGroup = (groupPid, groupSignal) => { process.kill(groupPid, groupSignal) },
): void {
  if (!Number.isSafeInteger(pid) || pid <= 1) {
    throw new Error(`invalid owned process group pid ${String(pid)}`)
  }
  try {
    killProcessGroup(-pid, signal)
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === 'ESRCH') return
    throw error
  }
}
