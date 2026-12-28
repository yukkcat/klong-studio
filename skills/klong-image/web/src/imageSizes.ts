export type ImageResolution = 'auto' | '512' | '1K' | '2K' | '3K' | '4K' | '8K'
export type ImageRatio =
  | 'auto'
  | '1:1'
  | '16:9'
  | '9:16'
  | '4:3'
  | '3:4'
  | '3:2'
  | '2:3'
  | '21:9'
  | '5:4'
  | '4:5'
  | '3:1'
  | '1:3'
  | '1:4'
  | '4:1'
  | '1:8'
  | '8:1'

export type ImageSizePreset = {
  value: string
  ratio: ImageRatio
  resolution: ImageResolution
  width?: number
  height?: number
  limited?: boolean
}

export const MAX_IMAGE_EDGE = 8192
export const MAX_IMAGE_PIXELS = 8192 * 8192
export const STANDARD_OPENAI_MAX_EDGE = 3840
export const STANDARD_OPENAI_MAX_PIXELS = 8_294_400

const BASE_1K_SIZES: Record<Exclude<ImageRatio, 'auto'>, readonly [number, number]> = {
  '1:1': [1024, 1024],
  '16:9': [1280, 720],
  '9:16': [720, 1280],
  '4:3': [1024, 768],
  '3:4': [768, 1024],
  '3:2': [1152, 768],
  '2:3': [768, 1152],
  '21:9': [1344, 576],
  '5:4': [1152, 928],
  '4:5': [928, 1152],
  '3:1': [1536, 512],
  '1:3': [512, 1536],
  '1:4': [512, 2048],
  '4:1': [2048, 512],
  '1:8': [384, 3072],
  '8:1': [3072, 384],
}

const GEMINI_BASE_IMAGE_SIZES: Record<Exclude<ImageRatio, 'auto'>, readonly [number, number]> = {
  '1:1': [1024, 1024],
  '16:9': [1376, 768],
  '9:16': [768, 1376],
  '4:3': [1200, 896],
  '3:4': [896, 1200],
  '3:2': [1264, 848],
  '2:3': [848, 1264],
  '21:9': [1584, 672],
  '5:4': [1152, 928],
  '4:5': [928, 1152],
  '3:1': [1536, 512],
  '1:3': [512, 1536],
  '1:4': [512, 2048],
  '4:1': [2048, 512],
  '1:8': [384, 3072],
  '8:1': [3072, 384],
}

const RESOLUTION_MULTIPLIERS: Record<Exclude<ImageResolution, 'auto'>, number> = {
  '512': 0.5,
  '1K': 1,
  '2K': 2,
  '3K': 3,
  '4K': 4,
  '8K': 8,
}

export const IMAGE_RATIOS: ImageRatio[] = [
  'auto',
  '1:1',
  '16:9',
  '9:16',
  '4:3',
  '3:4',
  '3:2',
  '2:3',
  '21:9',
  '5:4',
  '4:5',
  '3:1',
  '1:3',
  '1:4',
  '4:1',
  '1:8',
  '8:1',
]

export const IMAGE_RESOLUTIONS: ImageResolution[] = ['auto', '1K', '2K', '4K']

export function constrainImageDimensions(
  width: number,
  height: number,
  maxEdge = MAX_IMAGE_EDGE,
  maxPixels = MAX_IMAGE_PIXELS,
) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Image dimensions must be positive numbers')
  }
  const scale = Math.min(
    1,
    maxEdge / Math.max(width, height),
    Math.sqrt(maxPixels / (width * height)),
  )
  const constrainedWidth = Math.max(1, Math.floor(width * scale))
  const constrainedHeight = Math.max(1, Math.floor(height * scale))
  return {
    width: constrainedWidth,
    height: constrainedHeight,
    limited: scale < 1,
  }
}

export function constrainImageSizeValue(
  value: string,
  maxEdge = STANDARD_OPENAI_MAX_EDGE,
  maxPixels = STANDARD_OPENAI_MAX_PIXELS,
): string {
  const normalized = String(value || '').trim()
  if (!normalized || normalized === 'auto') return ''
  const match = normalized.match(/^(\d+)\s*[xX×]\s*(\d+)$/)
  if (!match) return normalized
  const constrained = constrainImageDimensions(Number(match[1]), Number(match[2]), maxEdge, maxPixels)
  return `${constrained.width}x${constrained.height}`
}

export function imageSizeFor(
  ratio: ImageRatio,
  resolution: ImageResolution,
  allowHighRes = false,
): ImageSizePreset {
  if (ratio === 'auto' || resolution === 'auto') {
    return { value: 'auto', ratio: 'auto', resolution: 'auto' }
  }
  const base = BASE_1K_SIZES[ratio] || BASE_1K_SIZES['1:1']
  const mult = RESOLUTION_MULTIPLIERS[resolution] || 1
  const targetWidth = Math.round(base[0] * mult)
  const targetHeight = Math.round(base[1] * mult)
  const maxE = allowHighRes || resolution === '8K' || resolution === '3K' ? MAX_IMAGE_EDGE : STANDARD_OPENAI_MAX_EDGE
  const maxP = allowHighRes || resolution === '8K' || resolution === '3K' ? MAX_IMAGE_PIXELS : STANDARD_OPENAI_MAX_PIXELS
  const constrained = constrainImageDimensions(targetWidth, targetHeight, maxE, maxP)
  return {
    value: `${constrained.width}x${constrained.height}`,
    ratio,
    resolution,
    ...constrained,
  }
}

export const IMAGE_SIZE_PRESETS: ImageSizePreset[] = [
  imageSizeFor('auto', 'auto'),
  ...IMAGE_RATIOS.slice(1).flatMap((ratio) => (
    (['512', '1K', '2K', '3K', '4K', '8K'] as ImageResolution[]).map((resolution) => imageSizeFor(ratio, resolution, true))
  )),
]

export function imageSizePreset(value: string): ImageSizePreset {
  return IMAGE_SIZE_PRESETS.find((item) => item.value === value) || IMAGE_SIZE_PRESETS[0]
}

export function imageSizeLabel(value: string): string {
  if (!value || value === 'auto') return '自动尺寸'
  const selected = IMAGE_SIZE_PRESETS.find((item) => item.value === value)
  if (!selected) return value
  return `${selected.ratio} / ${selected.resolution} / ${selected.width}x${selected.height}${selected.limited ? ' (上限)' : ''}`
}

export function geminiImageSizePixels(ratio: ImageRatio, resolution: ImageResolution): string {
  if (ratio === 'auto' || resolution === 'auto') return ''
  const [width, height] = GEMINI_BASE_IMAGE_SIZES[ratio] || GEMINI_BASE_IMAGE_SIZES['1:1']
  const multiplier = RESOLUTION_MULTIPLIERS[resolution] || 1
  return `${Math.round(width * multiplier)}x${Math.round(height * multiplier)}`
}
