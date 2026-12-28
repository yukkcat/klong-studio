import type { ImageRatio, ImageResolution } from './imageSizes'

export type ImageModelProtocol = 'openai' | 'gemini'
export type ConnectionImageProtocol =
  | 'auto'
  | 'async-tasks'
  | 'openai-images'
  | 'gemini-native'
  | 'openai-chat'
  | 'openai-responses'
export type ConnectionChatProtocol =
  | 'auto'
  | 'openai-chat'
  | 'openai-responses'
  | 'gemini-native'
  | 'anthropic-messages'
export type ConnectionVideoProtocol =
  | 'auto'
  | 'openai-videos'
  | 'gemini-predict'

export type ImageQuality = 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type ModelKind = 'image' | 'video' | 'chat'

export type VideoModelSpec = {
  label: string
  resolutions: string[]
  ratios: string[]
  min_seconds: number
  max_seconds: number
  default_seconds: number
  supports_auto_seconds?: boolean
  modes: string[]
  supports_reference_images: boolean
  max_reference_images?: number
  supports_reference_videos?: boolean
  max_reference_videos?: number
  supports_reference_audios?: boolean
  max_reference_audios?: number
  max_total_references?: number
  supports_last_frame?: boolean
  supports_driving_audio?: boolean
  allow_frames_with_references?: boolean
  supports_style?: boolean
  supports_seed?: boolean
  supports_audio_toggle?: boolean
  supports_mute_voice?: boolean
  supports_draft_upgrade?: boolean
  allow_multimodal_in_edit?: boolean
  cap_ref_video_res_720p?: boolean
  requires_auto_ratio_for_last_frame?: boolean
  first_frame_only_for_single_image?: boolean
  billing?: 'per_second' | 'per_request'
}

export type CatalogModelEntry = {
  id: string
  kind: ModelKind
  protocol: string
  groups: string[]
  endpoints: string[]
  tags: string[]
  description: string
  video_spec?: VideoModelSpec
  quota_type?: number
  model_price?: number
  model_ratio?: number
  completion_ratio?: number
  billing_mode?: string
  billing_expr?: string
}

// Universal model ID pattern: supports org/model (OpenRouter/HF/SiliconFlow), model:tag (Ollama), and (high)/(low) aliases
export const MODEL_ID_PATTERN = /^[a-z0-9\u4e00-\u9fff][a-z0-9._\-/:()@+\u4e00-\u9fff]{0,159}$/i

const STANDARD_RATIOS: ImageRatio[] = [
  'auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9', '5:4', '4:5', '3:1', '1:3',
]
const EXTENDED_14_RATIOS: ImageRatio[] = [
  'auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9', '5:4', '4:5', '1:4', '4:1', '1:8', '8:1',
]

export const VIDEO_FAMILY_PREFIXES = [
  'seedance',
  'grok-imagine-video',
  'wan-',
  'wan2',
  'happywan',
  'magi',
  'minimax-h',
  'hailuo',
  'muse-video',
  'pixverse',
  'gemini-omni-',
  'sora',
  'veo',
  'kling',
  'vidu',
  'luma',
  'runway',
  'cogvideo',
  'hunyuan-video',
  '视频超分',
  'video-upscale',
]

const IMAGE_FAMILY_KEYWORDS = [
  'gpt-image',
  'dall-e',
  'nano-banana',
  'nana-banana',
  'banana-',
  'banana2',
  'banana3',
  'seedream',
  'grok-imagine-image',
  'midjourney',
  'mj-',
  'flux',
  'imagen',
  'stable-diffusion',
  'sdxl',
  'sd3',
  'ideogram',
  'recraft',
  'kolors',
  'qwen-image',
]

const PERMISSIVE_DEFAULT_VIDEO_SPEC: VideoModelSpec = {
  label: '通用视频模型',
  resolutions: ['480p', '720p', '1080p', '2k', '4k'],
  ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
  min_seconds: 1,
  max_seconds: 60,
  default_seconds: 5,
  modes: ['generate', 'edit', 'extend'],
  supports_reference_images: true,
  max_reference_images: 16,
  supports_reference_videos: true,
  max_reference_videos: 5,
  supports_reference_audios: true,
  max_reference_audios: 5,
  max_total_references: 26,
  supports_last_frame: true,
  supports_seed: true,
  allow_multimodal_in_edit: true,
}

export const BUILTIN_VIDEO_SPECS: Record<string, VideoModelSpec> = {
  'seedance2.6': {
    label: 'Seedance 2.6',
    resolutions: ['720p', '1080p', '4k'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 30,
    default_seconds: 5,
    modes: ['generate', 'edit', 'extend'],
    supports_reference_images: true,
    max_reference_images: 30,
    supports_reference_videos: true,
    max_reference_videos: 10,
    supports_reference_audios: true,
    max_reference_audios: 10,
    max_total_references: 50,
    supports_last_frame: true,
    allow_multimodal_in_edit: true,
    cap_ref_video_res_720p: false,
    billing: 'per_second',
  },
  'seedance2.6-flash': {
    label: 'Seedance 2.6 Flash',
    resolutions: ['480p', '720p', '1080p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 30,
    default_seconds: 5,
    modes: ['generate', 'edit', 'extend'],
    supports_reference_images: true,
    max_reference_images: 10,
    supports_reference_videos: true,
    max_reference_videos: 5,
    supports_reference_audios: true,
    max_reference_audios: 5,
    max_total_references: 20,
    supports_last_frame: true,
    allow_multimodal_in_edit: true,
    cap_ref_video_res_720p: false,
    billing: 'per_second',
  },
  'seedance2.5': {
    label: 'Seedance 2.5',
    resolutions: ['480p', '720p', '1080p', '4k'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 30,
    default_seconds: 5,
    modes: ['generate', 'edit', 'extend'],
    supports_reference_images: true,
    max_reference_images: 30,
    supports_reference_videos: true,
    max_reference_videos: 10,
    supports_reference_audios: true,
    max_reference_audios: 10,
    max_total_references: 50,
    supports_last_frame: true,
    cap_ref_video_res_720p: true,
    billing: 'per_second',
  },
  'seedance2.5-flash': {
    label: 'Seedance 2.5 Flash',
    resolutions: ['480p', '720p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 30,
    default_seconds: 5,
    modes: ['generate', 'edit', 'extend'],
    supports_reference_images: true,
    max_reference_images: 30,
    supports_reference_videos: true,
    max_reference_videos: 10,
    supports_reference_audios: true,
    max_reference_audios: 10,
    max_total_references: 50,
    cap_ref_video_res_720p: true,
    billing: 'per_second',
  },
  'seedance2.0': {
    label: 'Seedance 2.0',
    resolutions: ['480p', '720p', '1080p', '4k'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 15,
    default_seconds: 5,
    modes: ['generate', 'edit', 'extend'],
    supports_reference_images: true,
    max_reference_images: 9,
    supports_reference_videos: true,
    max_reference_videos: 3,
    supports_reference_audios: true,
    max_reference_audios: 3,
    max_total_references: 12,
    supports_last_frame: true,
    cap_ref_video_res_720p: true,
    requires_auto_ratio_for_last_frame: true,
    billing: 'per_second',
  },
  'kling-4.5': {
    label: 'Kling 4.5',
    resolutions: ['1080p', '480p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 45,
    default_seconds: 5,
    modes: ['generate'],
    supports_reference_images: true,
    max_reference_images: 1,
    supports_reference_videos: false,
    max_reference_videos: 0,
    supports_reference_audios: false,
    max_reference_audios: 0,
    max_total_references: 1,
    supports_last_frame: true,
    supports_audio_toggle: true,
    supports_draft_upgrade: true,
    first_frame_only_for_single_image: true,
    billing: 'per_second',
  },
  'pixverse-v7': {
    label: 'PixVerse V7',
    resolutions: ['480p', '720p', '1080p', '2k'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 60,
    default_seconds: 5,
    modes: ['generate'],
    supports_reference_images: true,
    max_reference_images: 30,
    supports_reference_videos: true,
    max_reference_videos: 5,
    supports_reference_audios: true,
    max_reference_audios: 5,
    max_total_references: 40,
    supports_last_frame: false,
    billing: 'per_second',
  },
  'gemini-omni-1.2-flash': {
    label: 'Gemini Omni 1.2 Flash',
    resolutions: ['360p', '720p', '1080p', '4k'],
    ratios: ['16:9', '9:16'],
    min_seconds: 3,
    max_seconds: 15,
    default_seconds: 5,
    modes: ['generate'],
    supports_reference_images: true,
    max_reference_images: 7,
    supports_reference_videos: false,
    max_reference_videos: 0,
    supports_reference_audios: false,
    max_reference_audios: 0,
    max_total_references: 7,
    supports_last_frame: false,
    billing: 'per_second',
  },
  'happywan': {
    label: 'HappyWan',
    resolutions: ['480p', '720p', '1080p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 45,
    default_seconds: 5,
    supports_auto_seconds: true,
    modes: ['generate', 'edit', 'extend'],
    supports_reference_images: true,
    max_reference_images: 50,
    supports_reference_videos: true,
    max_reference_videos: 10,
    supports_reference_audios: true,
    max_reference_audios: 10,
    max_total_references: 70,
    supports_last_frame: true,
    allow_multimodal_in_edit: true,
    billing: 'per_second',
  },
  'grok-imagine-video-1.5': {
    label: 'Grok Imagine Video 1.5',
    resolutions: ['480p', '720p', '1080p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3'],
    min_seconds: 1,
    max_seconds: 15,
    default_seconds: 6,
    modes: ['generate'],
    supports_reference_images: true,
    max_reference_images: 14,
    supports_reference_videos: false,
    max_reference_videos: 0,
    supports_reference_audios: false,
    max_reference_audios: 0,
    max_total_references: 14,
    supports_last_frame: true,
    billing: 'per_second',
  },
  'wan-3.0': {
    label: 'Wan 3.0',
    resolutions: ['480p', '720p', '1080p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 2,
    max_seconds: 30,
    default_seconds: 5,
    modes: ['generate'],
    supports_reference_images: true,
    max_reference_images: 10,
    supports_reference_videos: true,
    max_reference_videos: 5,
    supports_reference_audios: true,
    max_reference_audios: 5,
    max_total_references: 20,
    billing: 'per_second',
  },
  'magi2': {
    label: 'MAGI-2',
    resolutions: ['1080p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    min_seconds: 4,
    max_seconds: 30,
    default_seconds: 5,
    modes: ['generate'],
    supports_reference_images: true,
    max_reference_images: 10,
    supports_reference_videos: false,
    max_reference_videos: 0,
    supports_reference_audios: true,
    max_reference_audios: 5,
    max_total_references: 15,
    billing: 'per_request',
  },
  'minimax-h3': {
    label: 'MiniMax H3',
    resolutions: ['480p', '768p', '1088p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    min_seconds: 2,
    max_seconds: 30,
    default_seconds: 5,
    modes: ['generate'],
    supports_reference_images: true,
    max_reference_images: 9,
    supports_reference_videos: true,
    max_reference_videos: 3,
    supports_reference_audios: true,
    max_reference_audios: 3,
    max_total_references: 16,
    supports_last_frame: true,
    supports_driving_audio: true,
    allow_frames_with_references: true,
    supports_seed: true,
    billing: 'per_second',
  },
  'muse-video': {
    label: 'Muse 2.0 Video',
    resolutions: ['720p', '1080p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 30,
    default_seconds: 5,
    modes: ['generate', 'extend'],
    supports_reference_images: true,
    max_reference_images: 16,
    supports_reference_videos: true,
    max_reference_videos: 3,
    supports_reference_audios: false,
    max_reference_audios: 0,
    max_total_references: 19,
    supports_last_frame: true,
    supports_mute_voice: true,
    supports_seed: true,
    billing: 'per_second',
  },
  '视频超分': {
    label: '2× 视频超分',
    resolutions: ['2x'],
    ratios: ['16:9'],
    min_seconds: 1,
    max_seconds: 300,
    default_seconds: 5,
    modes: ['upscale'],
    supports_reference_images: false,
    max_reference_images: 0,
    supports_reference_videos: true,
    max_reference_videos: 1,
    supports_reference_audios: false,
    max_reference_audios: 0,
    max_total_references: 1,
    billing: 'per_second',
  },
}

const dynamicCatalog = new Map<string, CatalogModelEntry>()

export function updateDynamicModelCatalog(entries: CatalogModelEntry[]) {
  dynamicCatalog.clear()
  for (const entry of entries) {
    if (entry?.id) dynamicCatalog.set(entry.id.toLocaleLowerCase(), entry)
  }
}

export function getCatalogModel(value: unknown): CatalogModelEntry | undefined {
  const key = String(value || '').trim().toLocaleLowerCase()
  return key ? dynamicCatalog.get(key) : undefined
}

function baseName(value: unknown): string {
  const raw = String(value || '').trim().toLocaleLowerCase()
  const slashIdx = raw.lastIndexOf('/')
  return slashIdx >= 0 ? raw.slice(slashIdx + 1) : raw
}

export function classifyModelKind(value: unknown): ModelKind | null {
  const full = String(value || '').trim().toLocaleLowerCase()
  if (!MODEL_ID_PATTERN.test(full)) return null
  const model = baseName(full)
  if (model.startsWith('gpt-') && !model.startsWith('gpt-image-')) return 'chat'
  const catalogHit = dynamicCatalog.get(full) || dynamicCatalog.get(model)
  if (catalogHit) return catalogHit.kind
  if (
    full in BUILTIN_VIDEO_SPECS
    || model in BUILTIN_VIDEO_SPECS
    || VIDEO_FAMILY_PREFIXES.some((p) => model.startsWith(p) || full.includes(`/${p}`))
    || (model.includes('video') && !model.includes('vision'))
  ) {
    return 'video'
  }
  if (model.startsWith('gpt-image-') && !model.includes('-codex')) return 'image'
  if (IMAGE_FAMILY_KEYWORDS.some((kw) => model.startsWith(kw) || model.includes(kw))) return 'image'
  if (model.startsWith('gemini-') && (model.includes('image') || model.includes('banana'))) return 'image'
  return 'chat'
}

export function imageModelProtocol(value: unknown): ImageModelProtocol | null {
  const full = String(value || '').trim().toLocaleLowerCase()
  if (!MODEL_ID_PATTERN.test(full)) return null
  const model = baseName(full)
  const catalogHit = dynamicCatalog.get(full) || dynamicCatalog.get(model)
  if (catalogHit && catalogHit.kind === 'image') {
    return catalogHit.protocol === 'gemini' ? 'gemini' : 'openai'
  }
  if (model.startsWith('gemini-') && (model.includes('image') || model.includes('banana'))) return 'gemini'
  if (classifyModelKind(full) === 'image') return 'openai'
  return 'openai'
}

export function videoModelSpec(value: unknown): VideoModelSpec {
  const raw = String(value || '').trim()
  const full = raw.toLocaleLowerCase()
  const model = baseName(full)
  if (full in BUILTIN_VIDEO_SPECS) return BUILTIN_VIDEO_SPECS[full]
  if (model in BUILTIN_VIDEO_SPECS) return BUILTIN_VIDEO_SPECS[model]
  const catalogHit = dynamicCatalog.get(full) || dynamicCatalog.get(model)
  if (catalogHit?.video_spec) return catalogHit.video_spec

  const isFixed = model.endsWith('-fixed')
  if (model === 'video-upscale' || model.includes('upscale') || model.includes('视频超分')) {
    return BUILTIN_VIDEO_SPECS['视频超分']
  }
  if (model.startsWith('seedance')) {
    let baseSpec = BUILTIN_VIDEO_SPECS['seedance2.0']
    if (model.startsWith('seedance2.6-flash')) baseSpec = BUILTIN_VIDEO_SPECS['seedance2.6-flash']
    else if (model.startsWith('seedance2.6')) baseSpec = BUILTIN_VIDEO_SPECS['seedance2.6']
    else if (model.startsWith('seedance2.5-flash')) baseSpec = BUILTIN_VIDEO_SPECS['seedance2.5-flash']
    else if (model.startsWith('seedance2.5')) baseSpec = BUILTIN_VIDEO_SPECS['seedance2.5']

    if (isFixed) {
      const fixedRes = model.startsWith('seedance2.6-flash') || model === 'seedance2.5-fixed'
        ? ['720p']
        : model.includes('fast') || model.includes('flash')
          ? ['480p', '720p']
          : ['480p', '720p', '1080p', '4k']
      return {
        ...baseSpec,
        label: raw,
        resolutions: fixedRes,
        modes: ['generate'],
        supports_last_frame: false,
        billing: 'per_request',
      }
    }
    const noLastFrame = model.includes('2.0-fast') || model.includes('2.0-mini') || model.includes('2.5-flash')
    const twoZeroFastRes = model.includes('2.0-fast') || model.includes('2.0-mini') ? ['480p', '720p'] : baseSpec.resolutions
    return {
      ...baseSpec,
      label: raw,
      resolutions: twoZeroFastRes,
      supports_last_frame: !noLastFrame,
    }
  }
  if (model.startsWith('kling')) return { ...BUILTIN_VIDEO_SPECS['kling-4.5'], label: raw }
  if (model.startsWith('pixverse')) return { ...BUILTIN_VIDEO_SPECS['pixverse-v7'], label: raw }
  if (model.startsWith('gemini-omni-') || model.startsWith('veo')) return { ...BUILTIN_VIDEO_SPECS['gemini-omni-1.2-flash'], label: raw }
  if (model.startsWith('happywan')) {
    if (isFixed) {
      return {
        ...BUILTIN_VIDEO_SPECS['happywan'],
        label: raw,
        resolutions: ['480p', '720p'],
        min_seconds: 5,
        supports_auto_seconds: false,
        modes: ['generate'],
        billing: 'per_request',
      }
    }
    return { ...BUILTIN_VIDEO_SPECS['happywan'], label: raw }
  }
  if (model.startsWith('wan-') || model.startsWith('wan2')) return { ...BUILTIN_VIDEO_SPECS['wan-3.0'], label: raw }
  if (model.startsWith('grok-imagine-video')) return { ...BUILTIN_VIDEO_SPECS['grok-imagine-video-1.5'], label: raw }
  if (model.startsWith('minimax') || model.startsWith('hailuo')) return { ...BUILTIN_VIDEO_SPECS['minimax-h3'], label: raw }
  if (model.startsWith('magi')) return { ...BUILTIN_VIDEO_SPECS['magi2'], label: raw }
  if (model.startsWith('muse')) return { ...BUILTIN_VIDEO_SPECS['muse-video'], label: raw }

  return {
    ...PERMISSIVE_DEFAULT_VIDEO_SPEC,
    label: raw || 'Video Model',
  }
}

export function fallbackModelGroups(value: unknown): string[] {
  const full = String(value || '').trim().toLocaleLowerCase()
  if (!full) return []
  const model = baseName(full)
  const hit = dynamicCatalog.get(full) || dynamicCatalog.get(model)
  if (hit?.groups?.length) return hit.groups
  const kind = classifyModelKind(full)
  if (kind === 'video') return ['Video']
  if (kind === 'image') return ['Image']
  if (model.startsWith('claude-')) return ['Claude']
  if (model.startsWith('gemini-')) return ['Gemini']
  if (model.startsWith('gpt-') || model.startsWith('o1') || model.startsWith('o3') || model.startsWith('o4')) return ['OpenAI']
  return []
}

export function inferDetectedGroups(rawModels: string[]): string[] {
  const groupVotes = new Map<string, number>()
  const groupTotals = new Map<string, number>()

  for (const entry of dynamicCatalog.values()) {
    for (const g of entry.groups || []) {
      groupTotals.set(g, (groupTotals.get(g) || 0) + 1)
    }
  }

  const seen = new Set<string>()
  const validModels: string[] = []
  let knownCatalogCount = 0
  for (const raw of rawModels) {
    const model = String(raw || '').trim()
    if (!model || seen.has(model)) continue
    seen.add(model)
    validModels.push(model)
    const hit = dynamicCatalog.get(model.toLocaleLowerCase())
    if (hit) knownCatalogCount += 1
    const groups = hit?.groups?.length ? hit.groups : []
    for (const g of groups) {
      groupVotes.set(g, (groupVotes.get(g) || 0) + 1)
    }
  }

  const exactMatches: Array<{ jaccard: number; hits: number; name: string }> = []
  if (knownCatalogCount > 0 && groupTotals.size > 0) {
    for (const [name, hits] of groupVotes.entries()) {
      const gTotal = groupTotals.get(name) || 0
      if (!gTotal) continue
      const union = gTotal + knownCatalogCount - hits
      const jaccard = union > 0 ? hits / union : 0
      if (jaccard >= 0.88) {
        exactMatches.push({ jaccard, hits, name })
      }
    }
  }
  if (exactMatches.length) {
    exactMatches.sort((a, b) => (b.jaccard - a.jaccard) || (b.hits - a.hits) || a.name.localeCompare(b.name, 'zh-CN'))
    return exactMatches.slice(0, 4).map((s) => s.name)
  }

  const scored: Array<{ coverage: number; hits: number; name: string }> = []
  for (const [name, hits] of groupVotes.entries()) {
    const total = Math.max(1, groupTotals.get(name) || validModels.length || 1)
    const coverage = hits / total
    if (coverage >= 0.45 || (hits >= 2 && hits >= validModels.length * 0.5)) {
      scored.push({ coverage, hits, name })
    }
  }
  scored.sort((a, b) => (b.coverage - a.coverage) || (b.hits - a.hits) || a.name.localeCompare(b.name, 'zh-CN'))
  const detected = scored.slice(0, 4).map((s) => s.name)
  if (!detected.length && groupVotes.size) {
    let bestName = ''
    let bestHits = -1
    for (const [name, hits] of groupVotes.entries()) {
      if (hits > bestHits) {
        bestHits = hits
        bestName = name
      }
    }
    if (bestName) detected.push(bestName)
  }
  return detected
}

export function partitionModels(items: unknown[]) {
  const image_models: string[] = []
  const video_models: string[] = []
  const chat_models: string[] = []
  const all_models: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const rawObj = item as Record<string, unknown> | null
    const model = String(
      typeof item === 'string'
        ? item
        : (rawObj?.id || String(rawObj?.name || '').replace(/^models\//i, '') || ''),
    ).trim()
    if (!model || seen.has(model)) continue
    const kind = classifyModelKind(model)
    if (!kind) continue
    seen.add(model)
    all_models.push(model)
    if (kind === 'image') image_models.push(model)
    else if (kind === 'video') video_models.push(model)
    else chat_models.push(model)
  }
  const detected_groups = inferDetectedGroups(all_models)
  return { all_models, image_models, video_models, chat_models, detected_groups }
}

export function imageModelIds(items: unknown[]): string[] {
  return partitionModels(items).image_models
}

export function isExactImageModel(value: unknown): boolean {
  const model = baseName(value)
  return model.startsWith('gpt-image-') && model.endsWith('-exact')
}

export function isGptImageModel(value: unknown): boolean {
  const model = baseName(value)
  return (model.startsWith('gpt-image-') || model.startsWith('dall-e')) && !model.includes('-codex')
}

export function isGptImage26Model(value: unknown): boolean {
  const model = baseName(value)
  return model.startsWith('gpt-image-2.6') && !model.includes('-codex')
}

export function isNanoBananaModel(value: unknown): boolean {
  const model = baseName(value)
  return model.includes('banana')
}

export function isGeminiImageFamily(value: unknown): boolean {
  const model = baseName(value)
  return model.includes('banana') || (model.startsWith('gemini-') && model.includes('image')) || model.startsWith('imagen')
}

export function isBanana3Family(value: unknown): boolean {
  const model = baseName(value)
  return /banana-?3\b/i.test(model)
}

export function isSeedreamFamily(value: unknown): boolean {
  const model = baseName(value)
  return model.startsWith('seedream')
}

export function isMidjourneyFamily(value: unknown): boolean {
  const model = baseName(value)
  return model.startsWith('midjourney') || model.startsWith('mj-')
}

export function supportsMultimodalDocVideoImageInput(value: unknown): boolean {
  const model = baseName(value)
  if (isBanana3Family(model)) return true
  if (/banana-?2(?:\.1|-lite)?\b/i.test(model)) return true
  if (model.startsWith('gemini-3.1-') && model.includes('image')) return true
  return false
}

export function supportsTransparentBackground(value: unknown): boolean {
  return isBanana3Family(value) || isGptImageModel(value)
}

export function supportsImageMask(value: unknown): boolean {
  return isBanana3Family(value) || isGptImageModel(value)
}

export function supportsSvgOutput(value: unknown): boolean {
  return isBanana3Family(value) || isGptImage26Model(value)
}

export function supportsGifOutput(value: unknown): boolean {
  return isGptImage26Model(value)
}

export function modelResolutionOptions(value: unknown): ImageResolution[] {
  const model = baseName(value)
  if (isBanana3Family(model)) return ['auto', '1K', '2K', '4K', '8K']
  if (isSeedreamFamily(model)) return ['auto', '1K', '2K', '3K', '4K']
  if (/banana-?2\b/i.test(model) && !model.includes('2.1') && !model.includes('lite')) {
    return ['auto', '512', '1K', '2K', '4K']
  }
  if (model.startsWith('gemini-3.1-flash-image')) return ['auto', '512', '1K', '2K', '4K']
  if (model.includes('2-lite') || model === 'nano-banana' || model.startsWith('gemini-2.5-flash-image') || model.startsWith('gemini-3.1-flash-lite-image')) {
    return ['auto', '1K']
  }
  return ['auto', '1K', '2K', '4K']
}

export function modelRatioOptions(value: unknown): ImageRatio[] {
  const model = baseName(value)
  if (isBanana3Family(model) || /banana-?2(?:\.1)?\b/i.test(model) || model.startsWith('gemini-3.1-flash-image')) {
    return EXTENDED_14_RATIOS
  }
  return STANDARD_RATIOS
}

export function normalizeNanoBananaSize(value: unknown): string {
  const size = String(value || '').trim()
  if (!size || size.toLowerCase() === 'auto') return ''
  if (size === '512' || /^512px$/i.test(size) || /^0\.5k$/i.test(size)) return '512'
  const dimensions = size.match(/^(\d+)\s*[xX×]\s*(\d+)$/)
  if (dimensions && !/^0+$/.test(dimensions[1]) && !/^0+$/.test(dimensions[2])) {
    return `${dimensions[1].replace(/^0+(?=\d)/, '')}x${dimensions[2].replace(/^0+(?=\d)/, '')}`
  }
  const ratio = size.match(/^(\d+)\s*:\s*(\d+)$/)
  if (ratio && !/^0+$/.test(ratio[1]) && !/^0+$/.test(ratio[2])) {
    return `${ratio[1].replace(/^0+(?=\d)/, '')}:${ratio[2].replace(/^0+(?=\d)/, '')}`
  }
  const tier = size.match(/^([12348])K$/i)
  if (tier) return `${tier[1].toUpperCase()}K`
  return size
}

export function modelQualityOptions(value: unknown): readonly ImageQuality[] {
  const model = baseName(value)
  if (model.startsWith('gpt-image-2.5') || model.startsWith('gpt-image-2.6')) {
    return ['auto', 'low', 'medium', 'high', 'xhigh', 'max']
  }
  if (model.startsWith('gpt-image-')) {
    return ['auto', 'low', 'medium', 'high']
  }
  if (model.startsWith('seedream')) {
    return ['auto', 'high']
  }
  return []
}
