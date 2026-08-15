import { appendFile, mkdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { redactDiagnostic } from './failure.ts'

/** Size and retention policy for the desktop diagnostic log. */
export interface DesktopLogOptions {
  readonly directory: string
  readonly maxBytes?: number
  readonly maxFiles?: number
}

/** Serialized desktop diagnostic writer. */
export interface DesktopLog {
  write(value: string): Promise<void>
}

/** Create a bounded, redacting, rotating desktop log writer. */
export function createDesktopLog(options: DesktopLogOptions): DesktopLog {
  const maxBytes = options.maxBytes ?? 1024 * 1024
  const maxFiles = Math.max(1, options.maxFiles ?? 5)
  let pending = Promise.resolve()

  return {
    write(value: string): Promise<void> {
      pending = pending.then(async () => {
        await mkdir(options.directory, { recursive: true, mode: 0o700 })
        const line = `${redactDiagnostic(value)}\n`
        const current = join(options.directory, 'desktop.log')
        let currentBytes = 0
        try {
          currentBytes = (await stat(current)).size
        } catch (error) {
          if ((error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') throw error
        }
        if (currentBytes > 0 && currentBytes + Buffer.byteLength(line) > maxBytes) {
          for (let index = maxFiles - 1; index >= 1; index -= 1) {
            const oldPath = join(options.directory, index === 1 ? 'desktop.log' : `desktop.log.${index - 1}`)
            const newPath = join(options.directory, `desktop.log.${index}`)
            try {
              await rm(newPath, { force: true })
              await rename(oldPath, newPath)
            } catch (error) {
              if ((error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') throw error
            }
          }
        }
        const bytes = Buffer.from(line)
        await appendFile(current, bytes.length > maxBytes ? bytes.subarray(0, maxBytes) : bytes, { mode: 0o600 })
        // Keep the implementation honest if a pre-existing oversized file was supplied.
        if ((await stat(current)).size > maxBytes) {
          const bounded = await readFile(current)
          const start = bounded.subarray(Math.max(0, bounded.length - maxBytes))
          await rm(current)
          await appendFile(current, start, { mode: 0o600 })
        }
      })
      return pending
    },
  }
}
