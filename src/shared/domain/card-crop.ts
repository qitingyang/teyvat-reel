import type { CardCrop, CardImageExtension } from './project'

export const CARD_ASPECT_RATIO = 16 / 9
const MIN_CROP_WIDTH = 64

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function cropHeight(cropWidth: number, imageWidth: number, imageHeight: number): number {
  return (cropWidth * imageWidth * 9) / (imageHeight * 16)
}

export function centeredCardCrop(imageWidth: number, imageHeight: number): CardCrop {
  const width = Math.min(1, (CARD_ASPECT_RATIO * imageHeight) / imageWidth)
  const height = cropHeight(width, imageWidth, imageHeight)
  return {
    x: (1 - width) / 2,
    y: (1 - height) / 2,
    width,
    height,
  }
}

export function cardCropZoom(crop: CardCrop, imageWidth: number, imageHeight: number): number {
  return centeredCardCrop(imageWidth, imageHeight).width / crop.width
}

export function maxCardCropZoom(imageWidth: number, imageHeight: number): number {
  const maximumWidth = centeredCardCrop(imageWidth, imageHeight).width
  return Math.max(1, (maximumWidth * imageWidth) / MIN_CROP_WIDTH)
}

export function cardCropFromView(
  imageWidth: number,
  imageHeight: number,
  centerX: number,
  centerY: number,
  zoom: number,
): CardCrop {
  const maximum = centeredCardCrop(imageWidth, imageHeight)
  const normalizedZoom = clamp(zoom, 1, maxCardCropZoom(imageWidth, imageHeight))
  const width = maximum.width / normalizedZoom
  const height = cropHeight(width, imageWidth, imageHeight)
  const x = clamp(centerX - width / 2, 0, 1 - width)
  const y = clamp(centerY - height / 2, 0, 1 - height)
  return { x, y, width, height }
}

export function cardCropCenter(crop: CardCrop): { x: number; y: number } {
  return { x: crop.x + crop.width / 2, y: crop.y + crop.height / 2 }
}

export interface CardCropPayload {
  sourceName: string
  crop: CardCrop
  extension: CardImageExtension
  data: Uint8Array
}
