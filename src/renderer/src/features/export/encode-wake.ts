import { errorMessage } from '@renderer/app/errors'

interface WakeSignal {
  version(): number
  notify(): void
  wait(observedVersion: number): Promise<void>
}

export function createWakeSignal(): WakeSignal {
  let version = 0
  const waiters = new Set<() => void>()

  return {
    version: () => version,
    notify() {
      version += 1
      const pending = [...waiters]
      waiters.clear()
      for (const resolve of pending) resolve()
    },
    wait(observedVersion) {
      if (version !== observedVersion) return Promise.resolve()
      return new Promise<void>((resolve) => {
        waiters.add(resolve)
      })
    },
  }
}

export function toExportError(cause: unknown): Error {
  return new Error(errorMessage(cause, '导出过程中出现问题，请重试。'), { cause })
}

export async function waitForQueueRoom(
  encoder: { readonly encodeQueueSize: number },
  maxQueue: number,
  signal: WakeSignal,
  throwIfFailed: () => void,
): Promise<void> {
  for (;;) {
    const observed = signal.version()
    throwIfFailed()
    if (encoder.encodeQueueSize <= maxQueue) return
    await signal.wait(observed)
  }
}
