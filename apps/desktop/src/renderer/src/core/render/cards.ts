export async function loadCardImage(url: string, resizeWidth = 480): Promise<ImageBitmap | null> {
  try {
    const response = await fetch(url)
    if (!response.ok) return null
    const blob = await response.blob()
    return await createImageBitmap(blob, { resizeWidth, resizeQuality: 'high' })
  } catch {
    return null
  }
}
