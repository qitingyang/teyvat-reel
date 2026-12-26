import { ALL_FORMATS, FilePathSource, Input } from 'mediabunny'

export async function readMediaDuration(filePath: string): Promise<number> {
  const input = new Input({ source: new FilePathSource(filePath), formats: ALL_FORMATS })
  try {
    return await input.computeDuration()
  } finally {
    input.dispose()
  }
}
