import { openDB, type IDBPDatabase } from 'idb'
import JSZip from 'jszip'
import {
  BUILTIN_VIDEO_SPECS,
  classifyModelKind,
  imageModelProtocol,
  inferDetectedGroups,
  isBanana3Family,
  isExactImageModel,
  isNanoBananaModel,
  modelQualityOptions,
  normalizeNanoBananaSize,
  partitionModels,
  updateDynamicModelCatalog,
  videoModelSpec,
  type CatalogModelEntry,
  type ConnectionChatProtocol,
  type ConnectionImageProtocol,
  type ConnectionVideoProtocol,
} from './imageModels'
import {
  IMAGE_RATIOS,
  IMAGE_RESOLUTIONS,
  constrainImageSizeValue,
  imageSizeFor,
  imageSizePreset,
  type ImageRatio,
  type ImageResolution,
} from './imageSizes'

export type RuntimeMode = 'local' | 'browser'

export type AgentStreamEvent = {
  type: 'message_patch' | 'full_session' | 'stream_error'
  session_id: string
  session_status?: string
  message_id?: string
  patch?: Record<string, any>
  session?: Record<string, any>
}

export interface StudioRuntime {
  readonly mode: RuntimeMode
  readonly bridged?: boolean
  readonly bridgeUrl?: string
  request(path: string, options?: RequestInit): Promise<any>
  subscribeAgentSession(sessionId: string, onEvent: (ev: AgentStreamEvent) => void): () => void
  archive(payload: Record<string, unknown>): Promise<Blob>
  exportBackup(): Promise<Blob>
  importBackup(file: File): Promise<{ imported: number; skipped: number }>
  promptPreview(item: { id: string; preview?: string }): string
  downloadUrl(url: string): string
  dispose(): void
}

export type LocalBridgeConfig = {
  url: string
  token: string
}

const LOCAL_BRIDGE_STORAGE_KEY = 'klong-studio-local-bridge-v1'

export function normalizeLocalBridgeUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '') || 'http://127.0.0.1:8765'
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('本机桥接地址格式不正确，例如 http://127.0.0.1:8765')
  }
  const host = parsed.hostname.toLowerCase()
  if (parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(host)) {
    throw new Error('本机桥接仅允许连接本机回环地址 (http://127.0.0.1 或 http://localhost)')
  }
  return `${parsed.protocol}//${parsed.host}`
}

export function getSavedLocalBridge(): LocalBridgeConfig | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_BRIDGE_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    const url = normalizeLocalBridgeUrl(String(parsed?.url || ''))
    const token = String(parsed?.token || '').trim()
    return url && token ? { url, token } : null
  } catch {
    return null
  }
}

export async function verifyAndSaveLocalBridge(rawUrl: string, rawToken: string): Promise<{ url: string; version: string }> {
  const url = normalizeLocalBridgeUrl(rawUrl)
  const token = String(rawToken || '').trim()
  if (!token) throw new Error('请粘贴本机启动终端打印的网页远程联动令牌')
  let healthRes: Response
  try {
    healthRes = await fetch(`${url}/api/health`, { cache: 'no-store' })
  } catch {
    throw new Error(`无法连接 ${url}，请先在本机运行 python3 skills/klong-image/scripts/prompt_studio.py`)
  }
  if (!healthRes.ok) throw new Error(`本机服务状态异常 (HTTP ${healthRes.status})`)
  const health = await healthRes.json().catch(() => ({}))
  const authRes = await fetch(`${url}/api/agent/runtimes`, {
    headers: { 'X-Klong-Token': token },
    cache: 'no-store',
  })
  if (!authRes.ok) {
    const err = await authRes.json().catch(() => ({}))
    throw new Error(err?.error || '本机联动令牌校验失败，请核对终端输出的最新令牌')
  }
  window.localStorage.setItem(LOCAL_BRIDGE_STORAGE_KEY, JSON.stringify({ url, token }))
  return { url, version: String(health?.version || '') }
}

export function clearSavedLocalBridge(): void {
  try {
    window.localStorage.removeItem(LOCAL_BRIDGE_STORAGE_KEY)
  } catch {}
}

function rewriteBridgeApiUrls<T>(value: T, baseOrigin: string): T {
  if (!baseOrigin || value === null || value === undefined) return value
  if (typeof value === 'string') {
    if (value.startsWith('/api/')) return `${baseOrigin}${value}` as unknown as T
    return value
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewriteBridgeApiUrls(item, baseOrigin)) as unknown as T
  }
  if (typeof value === 'object') {
    const out: Record<string, any> = {}
    for (const [k, v] of Object.entries(value as Record<string, any>)) {
      out[k] = rewriteBridgeApiUrls(v, baseOrigin)
    }
    return out as T
  }
  return value
}

type ServerPresetEntry = {
  id: string
  name: string
  proxy_base: string
  display_url: string
  allowed_models: string[]
  max_concurrency: number
}

type HydratedPreset = ServerPresetEntry & {
  default_model: string
  models: string[]
  video_models: string[]
  chat_models: string[]
  all_models: string[]
  detected_groups: string[]
  models_synced_at: string
}

type StoredConnection = {
  id: string
  name: string
  base_url: string
  default_model: string
  models: string[]
  video_models?: string[]
  chat_models?: string[]
  all_models?: string[]
  detected_groups?: string[]
  image_protocol?: ConnectionImageProtocol
  chat_protocol?: ConnectionChatProtocol
  video_protocol?: ConnectionVideoProtocol
  is_preset?: boolean
  max_concurrency?: number
  models_synced_at: string
  key_hint: string
  key_cipher?: ArrayBuffer
  key_iv?: Uint8Array
  created_at: string
}

type StoredImage = {
  id: string
  media_type?: 'image' | 'video'
  is_reference_only?: boolean
  reference_ids?: string[]
  submitted_aspect_ratio?: string
  submitted_image_size?: string
  name: string
  bytes: number
  created_at: string
  blob: Blob
  prompt: string
  model: string
  protocol: string
  mode: string
  remote_url?: string
  resolution?: string
  aspect_ratio?: string
  seconds?: number
  draft_task_id?: string
  draft_upgrade_expires_at?: string
  last_frame_url?: string
  connection_id?: string
  connection_name?: string
  width?: number
  height?: number
  duration_seconds?: number
  job_id: string
  batch_id?: string
  size?: string
  project_id?: string
  starred?: boolean
}

type AssetMeta = Omit<StoredImage, 'blob'> & {
  has_local_blob: boolean
  has_thumb?: boolean
  expired_remote?: boolean
}

type StoredThumb = {
  id: string
  blob: Blob
}

export type StoredProjectFolder = {
  id: string
  name: string
  created_at: string
  updated_at: string
}

type PromptLibrary = {
  items: Array<Record<string, any>>
  sources: Array<Record<string, any>>
  synced_at: string
  registry?: {
    url?: string
    revision?: string
    generated_at?: string
  }
}

const DB_NAME = 'klong-prompt-studio'
const DB_VERSION = 3
const DEFAULT_BASE_URL = 'https://api.openai.com'
const DEFAULT_MODEL = 'gpt-image-1'
const MAX_INPUT_IMAGES = 16
const MAX_INPUT_BYTES = 30 * 1024 * 1024
const INPUT_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const DIRECT_SYNC_IMAGE_HOSTS = [
  'api.openai.com',
  'googleapis.com',
  'api.x.ai',
  'api.siliconflow.cn',
  'api.siliconflow.com',
  'openrouter.ai',
  'api.together.xyz',
  'api.fireworks.ai',
]
const YOUTUBE_URL_RE = /https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/watch\?[^\s"'<>]+|youtube\.com\/shorts\/[^\s"'<>]+|youtu\.be\/[^\s"'<>]+)/gi
const encoder = new TextEncoder()
const decoder = new TextDecoder()

function isDirectSyncImageHost(baseUrl: unknown): boolean {
  const low = String(baseUrl || '').toLowerCase()
  return DIRECT_SYNC_IMAGE_HOSTS.some((h) => low.includes(h))
}

function nowIso() {
  return new Date().toISOString()
}

function randomId() {
  return crypto.randomUUID().replaceAll('-', '')
}

function sanitizeLocalFilename(rawName: string, fallbackExt = '.png'): string {
  const cleaned = String(rawName || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/^\.+/, '')
    .trim()
  if (!cleaned) return `klong-${randomId().slice(0, 8)}${fallbackExt}`
  return cleaned.includes('.') ? cleaned : `${cleaned}${fallbackExt}`
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || new Error('读取文件失败'))
    reader.readAsDataURL(blob)
  })
}

function inferBackupMediaMime(filename: string): { mediaType: 'image' | 'video'; mime: string } | null {
  const ext = filename.split('.').pop()?.toLowerCase() || ''
  if (ext === 'png') return { mediaType: 'image', mime: 'image/png' }
  if (ext === 'jpg' || ext === 'jpeg') return { mediaType: 'image', mime: 'image/jpeg' }
  if (ext === 'webp') return { mediaType: 'image', mime: 'image/webp' }
  if (ext === 'gif') return { mediaType: 'image', mime: 'image/gif' }
  if (ext === 'svg') return { mediaType: 'image', mime: 'image/svg+xml' }
  if (ext === 'mp4') return { mediaType: 'video', mime: 'video/mp4' }
  if (ext === 'webm') return { mediaType: 'video', mime: 'video/webm' }
  if (ext === 'mov') return { mediaType: 'video', mime: 'video/quicktime' }
  return null
}

async function createWebpThumbnail(blob: Blob, maxEdge = 480): Promise<Blob | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null
  if (!blob || blob.size <= 96_000) return null
  const mime = String(blob.type || '').toLowerCase()
  if (mime.includes('video') || mime.includes('gif') || mime.includes('svg')) return null
  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(blob)
    const w = bitmap.width
    const h = bitmap.height
    if (!w || !h || (Math.max(w, h) <= 520 && blob.size <= 140_000)) return null
    const scale = Math.min(1, maxEdge / Math.max(w, h))
    const tw = Math.max(1, Math.round(w * scale))
    const th = Math.max(1, Math.round(h * scale))
    const canvas = document.createElement('canvas')
    canvas.width = tw
    canvas.height = th
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(bitmap, 0, 0, tw, th)
    const thumb = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.82)
    })
    if (thumb && thumb.size > 0 && thumb.size < blob.size * 0.85) return thumb
    return null
  } catch {
    return null
  } finally {
    try { bitmap?.close() } catch {}
  }
}

async function fetchRemoteMediaWithRelay(
  remoteUrl: string,
  signal?: AbortSignal,
): Promise<{ blob: Blob | null; expired: boolean }> {
  const cleanUrl = String(remoteUrl || '').trim()
  if (!/^https?:\/\//i.test(cleanUrl)) return { blob: null, expired: true }

  const isInvalidPayload = (ctype: string) => {
    const low = ctype.toLowerCase()
    return low.includes('text/html') || low.includes('application/json') || low.includes('application/xml')
  }

  try {
    const directRes = await fetch(cleanUrl, { credentials: 'omit', signal })
    if (directRes.ok) {
      const ctype = directRes.headers.get('Content-Type') || ''
      if (!isInvalidPayload(ctype)) {
        const b = await directRes.blob()
        if (b.size > 0) return { blob: b, expired: false }
      }
    } else if ([403, 404, 410].includes(directRes.status)) {
      return { blob: null, expired: true }
    }
  } catch (err: any) {
    if (signal?.aborted || err?.name === 'AbortError') throw err
  }

  if (/^https:\/\//i.test(cleanUrl) && typeof window !== 'undefined') {
    try {
      const relayRes = await fetch(`/api/media-proxy?url=${encodeURIComponent(cleanUrl)}`, {
        headers: { 'X-Klong-Media-Relay': '1' },
        credentials: 'same-origin',
        signal,
      })
      if (relayRes.ok) {
        const ctype = relayRes.headers.get('Content-Type') || ''
        if (!isInvalidPayload(ctype)) {
          const b = await relayRes.blob()
          if (b.size > 0) return { blob: b, expired: false }
        }
      } else if (relayRes.status === 404) {
        return { blob: null, expired: true }
      }
    } catch (err: any) {
      if (signal?.aborted || err?.name === 'AbortError') throw err
    }
  }

  return { blob: null, expired: false }
}

interface EphemeralMediaEntry {
  blob: Blob
  filename: string
  createdAt: number
}

const EPHEMERAL_MEDIA_TTL_MS = 30 * 60 * 1000
const ephemeralMediaStore = new Map<string, EphemeralMediaEntry>()

export function registerEphemeralMediaBlob(blob: Blob, filename = ''): string {
  const now = Date.now()
  for (const [key, item] of ephemeralMediaStore.entries()) {
    if (now - item.createdAt > EPHEMERAL_MEDIA_TTL_MS) ephemeralMediaStore.delete(key)
  }
  const fallbackName = blob instanceof File && blob.name ? blob.name : 'media.bin'
  const safeName = String(filename || fallbackName).trim().replace(/[^A-Za-z0-9._\-\u4e00-\u9fa5]/g, '_') || 'media.bin'
  const token = `blob-ref:${randomId()}`
  ephemeralMediaStore.set(token, { blob, filename: safeName, createdAt: now })
  return token
}

export function releaseEphemeralMediaRefs(values: Iterable<unknown>) {
  for (const val of values) {
    const token = String(val || '').trim()
    if (token.startsWith('blob-ref:')) ephemeralMediaStore.delete(token)
  }
}

export function deriveSmartJobTitle(prompt: unknown, customFilename: unknown = '', mediaType: 'image' | 'video' = 'image'): string {
  const rawName = String(customFilename || '').trim()
  const generic = new Set(['generated', 'video', 'image', 'output', 'agent-image', 'agent-video', '创作任务', '视频任务', '未命名任务'])
  const isAutoSlug = /^(generated|video|image|output|agent-image|agent-video)(?:[-_][A-Za-z0-9_-]+)+$/i.test(rawName)
  if (rawName && !generic.has(rawName.toLowerCase()) && !isAutoSlug && !/^(创作任务|视频任务|历史任务)\s+[A-Za-z0-9_-]+$/i.test(rawName)) {
    return rawName.slice(0, 48)
  }
  let txt = String(prompt || '').trim()
  txt = txt.replace(/(<Picture\s*\d+>|@图\d+|\*\*|`)/gi, ' ')
  txt = txt.replace(/^(请帮我|帮我|请|麻烦)?(生成|画|制作|创作|渲染|做)(一张|一幅|一个|一段|一组|只|个)?/u, '').trim()
  const firstClause = txt.split(/[\r\n，,。！？!?;；:：—|]+/)[0]?.replace(/\s+/g, ' ').trim() || ''
  if (firstClause) {
    return firstClause.length > 19 ? `${firstClause.slice(0, 18)}…` : firstClause
  }
  return mediaType === 'video' ? '首帧生视频' : '参考图创作'
}

function plainRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeInputImages(payload: Record<string, any>) {
  let values: unknown[]
  if ('input_images' in payload) {
    if (!Array.isArray(payload.input_images)) throw new Error('input_images 必须是数组')
    values = payload.input_images
  } else {
    values = payload.input_image ? [payload.input_image] : []
  }
  if (values.length > MAX_INPUT_IMAGES) throw new Error(`参考图片最多 ${MAX_INPUT_IMAGES} 张`)

  return values.map((value, index) => {
    if (typeof value !== 'string') throw new Error(`第 ${index + 1} 张参考图片不是有效的数据 URL`)
    const comma = value.indexOf(',')
    const header = comma >= 0 ? value.slice(0, comma).toLowerCase() : ''
    const data = comma >= 0 ? value.slice(comma + 1) : ''
    const mimeType = header.match(/^data:(image\/(?:png|jpeg|webp));base64$/)?.[1] || ''
    if (!INPUT_IMAGE_TYPES.has(mimeType) || !data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
      throw new Error(`第 ${index + 1} 张参考图片必须是 PNG、JPEG 或 WebP`)
    }
    const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
    const byteLength = Math.floor(data.length * 3 / 4) - padding
    if (byteLength <= 0 || byteLength > MAX_INPUT_BYTES) {
      throw new Error(`第 ${index + 1} 张参考图片不能超过 ${MAX_INPUT_BYTES / 1024 / 1024} MiB`)
    }
    return value
  })
}

function normalizeGeminiImageConfig(payload: Record<string, any>, size: string) {
  let aspectRatio = String(payload.aspect_ratio || '').trim()
  let imageSize = String(payload.image_size || '').trim().toUpperCase()
  if (aspectRatio.toLowerCase() === 'auto') aspectRatio = ''
  if (imageSize.toLowerCase() === 'auto') imageSize = ''
  if (aspectRatio && !IMAGE_RATIOS.slice(1).includes(aspectRatio as ImageRatio)) {
    throw new Error(`Gemini 不支持 aspect_ratio=${aspectRatio}`)
  }
  if (imageSize && !IMAGE_RESOLUTIONS.slice(1).includes(imageSize as ImageResolution)) {
    throw new Error(`Gemini 不支持 image_size=${imageSize}`)
  }
  const fallback = imageSizePreset(size)
  if (!aspectRatio && fallback.ratio !== 'auto') aspectRatio = fallback.ratio
  if (!imageSize && fallback.resolution !== 'auto') imageSize = fallback.resolution
  return { aspect_ratio: aspectRatio, image_size: imageSize }
}

function parseExtraBodyJson(raw: unknown): Record<string, any> {
  if (!raw) return {}
  if (plainRecord(raw)) return { ...raw }
  const text = String(raw).trim()
  if (!text) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (err: any) {
    throw new Error(`自定义扩展参数 JSON 格式有误：${err?.message || '请检查括号与引号'}`)
  }
  if (!plainRecord(parsed)) {
    throw new Error('自定义扩展参数必须是 JSON 对象，例如 {"seed": 42}')
  }
  return parsed
}

function nonnegativeInteger(value: unknown, fallback = 0) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : fallback
}

function continuationState(job?: Record<string, any>) {
  if (!job) {
    const result = { requested: 0, succeeded: 0, failed: 0, duration_seconds: 0, images: [], failures: [], batches: [] }
    return { result, batches: [] as Array<Record<string, any>> }
  }
  const rawResult = job.result && typeof job.result === 'object' ? structuredClone(job.result) : {}
  const images = Array.isArray(rawResult.images) ? rawResult.images.map((image: any) => ({ ...image })) : []
  const failures = Array.isArray(rawResult.failures) ? rawResult.failures.map((failure: any) => ({ ...failure })) : []
  const requested = nonnegativeInteger(rawResult.requested, nonnegativeInteger(job.count, images.length + failures.length))
  const legacyBatchId = String(job.batch_id || `${job.id || 'legacy'}-initial`)
  images.forEach((image: Record<string, any>, index: number) => {
    image.index ||= index + 1
    image.batch_index ||= index + 1
    image.batch_id ||= legacyBatchId
    image.prompt ??= String(job.prompt || '')
    image.model ??= String(job.model || '')
    image.size ??= String(job.size || '')
    image.mode ??= String(rawResult.mode || job.mode || '')
    image.protocol ??= String(rawResult.protocol || job.protocol || '')
    image.connection_id ??= String(job.connection_id || '')
    image.connection_name ??= String(job.connection_name || '')
    image.created_at ??= String(job.completed_at || job.created_at || '')
  })
  let batches = Array.isArray(rawResult.batches) ? rawResult.batches.map((batch: any) => ({ ...batch })) : []
  if (!batches.length && (requested || images.length || failures.length)) {
    batches = [{
      id: legacyBatchId,
      status: String(job.status || 'completed'),
      created_at: String(job.created_at || ''),
      completed_at: String(job.completed_at || ''),
      prompt: String(job.prompt || ''),
      model: String(job.model || ''),
      size: String(job.size || ''),
      mode: String(rawResult.mode || job.mode || ''),
      protocol: String(rawResult.protocol || job.protocol || ''),
      connection_id: String(job.connection_id || ''),
      connection_name: String(job.connection_name || ''),
      count: requested,
      concurrency: nonnegativeInteger(job.concurrency, 1),
      succeeded: nonnegativeInteger(rawResult.succeeded, images.length),
      failed: nonnegativeInteger(rawResult.failed, failures.length),
      duration_seconds: Number(rawResult.duration_seconds || 0),
    }]
  }
  const result = {
    ...rawResult,
    requested,
    succeeded: nonnegativeInteger(rawResult.succeeded, images.length),
    failed: nonnegativeInteger(rawResult.failed, failures.length),
    duration_seconds: Number(rawResult.duration_seconds || 0),
    images,
    failures,
    batches,
  }
  delete result.current_batch
  return { result, batches }
}

function mergeGenerationBatch(
  previousResult: Record<string, any>,
  previousBatches: Array<Record<string, any>>,
  batch: Record<string, any>,
  batchResult: Record<string, any>,
  status: string,
) {
  const previousImages = Array.isArray(previousResult.images) ? previousResult.images.map((image: any) => ({ ...image })) : []
  const previousFailures = Array.isArray(previousResult.failures) ? previousResult.failures.map((failure: any) => ({ ...failure })) : []
  const offset = previousImages.reduce((maximum: number, image: any) => Math.max(maximum, nonnegativeInteger(image.index)), 0)
  const currentImages = (Array.isArray(batchResult.images) ? batchResult.images : []).map((rawImage: any, index: number) => ({
    ...rawImage,
    index: offset + index + 1,
    batch_index: nonnegativeInteger(rawImage.index, index + 1) || index + 1,
    batch_id: batch.id,
    prompt: batch.prompt,
    model: batch.model,
    size: batch.size,
    mode: batchResult.mode || batch.mode || '',
    protocol: batchResult.protocol || batch.protocol || '',
    connection_id: batch.connection_id || '',
    connection_name: batch.connection_name || '',
    created_at: rawImage.created_at || batch.completed_at || batch.created_at || '',
  }))
  const currentFailures = (Array.isArray(batchResult.failures) ? batchResult.failures : []).map((rawFailure: any, index: number) => ({
    ...rawFailure,
    index: nonnegativeInteger(rawFailure.index, index + 1) || index + 1,
    batch_id: batch.id,
  }))
  const currentSucceeded = nonnegativeInteger(batchResult.succeeded, currentImages.length)
  const currentFailed = nonnegativeInteger(batchResult.failed, currentFailures.length)
  const batchSummary = {
    ...batch,
    status,
    protocol: batchResult.protocol || batch.protocol || '',
    mode: batchResult.mode || batch.mode || '',
    succeeded: currentSucceeded,
    failed: currentFailed,
    duration_seconds: Number(batchResult.duration_seconds || 0),
  }
  return {
    protocol: batchResult.protocol || batch.protocol || previousResult.protocol || '',
    mode: batchResult.mode || batch.mode || previousResult.mode || '',
    model: batch.model,
    requested: nonnegativeInteger(previousResult.requested) + nonnegativeInteger(batch.count),
    concurrency: batch.concurrency || 1,
    succeeded: nonnegativeInteger(previousResult.succeeded, previousImages.length) + currentSucceeded,
    failed: nonnegativeInteger(previousResult.failed, previousFailures.length) + currentFailed,
    duration_seconds: Math.round((Number(previousResult.duration_seconds || 0) + Number(batchResult.duration_seconds || 0)) * 10) / 10,
    images: [...previousImages, ...currentImages],
    failures: [...previousFailures, ...currentFailures],
    batches: [...previousBatches.map((item) => ({ ...item })), batchSummary],
    current_batch: batchSummary,
  }
}

function parseBody(options: RequestInit) {
  if (!options.body) return {}
  if (typeof options.body !== 'string') throw new Error('浏览器运行时只接受 JSON 请求')
  return JSON.parse(options.body)
}

function isPresetProxyUrl(value: unknown): boolean {
  return String(value || '').trim().startsWith('/api/preset/')
}

function authHeaders(baseUrl: unknown, apiKey: string, extra: Record<string, string> = {}): Record<string, string> {
  if (isPresetProxyUrl(baseUrl)) {
    return { 'X-Klong-Preset': '1', ...extra }
  }
  return { Authorization: `Bearer ${apiKey}`, ...extra }
}

function geminiAuthHeaders(baseUrl: unknown, apiKey: string, extra: Record<string, string> = {}): Record<string, string> {
  if (isPresetProxyUrl(baseUrl)) {
    return { 'X-Klong-Preset': '1', ...extra }
  }
  const urlStr = String(baseUrl || '').toLowerCase()
  return {
    'x-goog-api-key': apiKey,
    ...(!urlStr.includes('googleapis.com') ? { Authorization: `Bearer ${apiKey}` } : {}),
    ...extra,
  }
}

function anthropicAuthHeaders(baseUrl: unknown, apiKey: string, extra: Record<string, string> = {}): Record<string, string> {
  if (isPresetProxyUrl(baseUrl)) {
    return { 'X-Klong-Preset': '1', 'anthropic-version': '2023-06-01', ...extra }
  }
  const urlStr = String(baseUrl || '').toLowerCase()
  return {
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
    ...(!urlStr.includes('anthropic.com') ? { Authorization: `Bearer ${apiKey}` } : {}),
    ...extra,
  }
}

function authCredentials(baseUrl: unknown): RequestCredentials {
  return isPresetProxyUrl(baseUrl) ? 'same-origin' : 'omit'
}

function matchesAllowedModels(modelId: string, patterns: string[]): boolean {
  if (!patterns.length) return true
  const target = modelId.trim()
  if (!target) return false
  return patterns.some((rawPat) => {
    const pat = String(rawPat || '').trim()
    if (!pat) return false
    const regexStr = '^' + pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'
    return new RegExp(regexStr, 'i').test(target)
  })
}

function cleanBaseUrl(value: unknown) {
  const raw = String(value || DEFAULT_BASE_URL).trim().replace(/\/+$/, '')
  if (isPresetProxyUrl(raw)) return raw
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error('API 地址格式不正确')
  }
  const localHttp = parsed.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)
  if (parsed.protocol !== 'https:' && !localHttp) throw new Error('API 地址必须使用 HTTPS；本机 localhost 可使用 HTTP')
  if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('API 地址不能包含账号、查询参数或片段')
  return raw.replace(/\/v1$/i, '')
}

function apiUrl(baseUrl: unknown, path: string) {
  if (!path.startsWith('/')) throw new Error('API endpoint path must start with /')
  return `${cleanBaseUrl(baseUrl)}${path}`
}

async function responseError(response: Response) {
  const bytes = new Uint8Array(await response.arrayBuffer())
  const contentType = response.headers.get('Content-Type') || ''
  const charset = contentType.match(/charset\s*=\s*["']?([^;\s"']+)/i)?.[1] || ''
  const encodings = Array.from(new Set([charset, 'utf-8', 'gb18030'].filter(Boolean)))
  let text = ''
  for (const encoding of encodings) {
    try {
      text = new TextDecoder(encoding, { fatal: true }).decode(bytes)
      break
    } catch {}
  }
  if (!text) text = new TextDecoder('utf-8').decode(bytes)
  const body = (() => {
    try { return JSON.parse(text) } catch { return null }
  })()
  const message = body?.error?.message || body?.error || body?.message || `HTTP ${response.status}`
  return new Error(String(message === `HTTP ${response.status}` && text.trim() ? text.trim().slice(0, 1000) : message))
}

async function dataUrlToBlob(value: string) {
  const response = await fetch(value)
  return response.blob()
}

async function inputImageBlob(value: string, index: number) {
  const blob = await dataUrlToBlob(value)
  if (!INPUT_IMAGE_TYPES.has(blob.type) || !blob.size || blob.size > MAX_INPUT_BYTES) {
    throw new Error(`第 ${index + 1} 张参考图片无效或超过 ${MAX_INPUT_BYTES / 1024 / 1024} MiB`)
  }
  return blob
}

function httpUrl(value: unknown) {
  const raw = String(value || '').trim()
  try {
    const parsed = new URL(raw)
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : ''
  } catch {
    return ''
  }
}

type GeminiImageReference =
  | { kind: 'url'; url: string }
  | { kind: 'inline'; data: string; mimeType: string }

function geminiImageReferences(data: any): GeminiImageReference[] {
  const candidates = Array.isArray(data?.candidates) ? data.candidates : []
  const parts = candidates.flatMap((candidate: any) => (
    Array.isArray(candidate?.content?.parts) ? candidate.content.parts : []
  ))
  const found: GeminiImageReference[] = []
  const seenUrls = new Set<string>()

  for (const part of parts) {
    if (part?.thought) continue
    const file = part?.fileData || part?.file_data
    const url = httpUrl(file?.fileUri || file?.file_uri)
    if (url && !seenUrls.has(url)) {
      seenUrls.add(url)
      found.push({ kind: 'url', url })
      continue
    }
    const inline = part?.inlineData || part?.inline_data
    if (inline?.data) {
      found.push({
        kind: 'inline',
        data: String(inline.data).replace(/\s+/g, ''),
        mimeType: String(inline.mimeType || inline.mime_type || 'image/png'),
      })
    }
  }
  if (found.length) return found

  const markdownImage = /!\[[^\]]*\]\(\s*<?(https?:\/\/[^)\s>]+)>?\s*\)/gi
  const bareUrl = /(https?:\/\/[^\s<>"')]+)/gi
  for (const part of parts) {
    if (typeof part?.text !== 'string' || !part.text.trim()) continue
    for (const mdMatch of part.text.matchAll(markdownImage)) {
      const mdUrl = httpUrl(mdMatch[1])
      if (mdUrl && !seenUrls.has(mdUrl)) {
        seenUrls.add(mdUrl)
        found.push({ kind: 'url', url: mdUrl })
      }
    }
    if (!found.length) {
      for (const rawMatch of part.text.matchAll(bareUrl)) {
        const rawUrl = httpUrl(rawMatch[1]?.replace(/[.,;\]]+$/, ''))
        if (rawUrl && !seenUrls.has(rawUrl)) {
          seenUrls.add(rawUrl)
          found.push({ kind: 'url', url: rawUrl })
        }
      }
    }
  }
  return found
}

function extractTextImageReferences(text: string): GeminiImageReference[] {
  const out: GeminiImageReference[] = []
  const seen = new Set<string>()
  for (const dm of text.matchAll(/data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)/gi)) {
    const b64 = dm[2].replace(/\s+/g, '')
    if (b64.length > 32) {
      out.push({ kind: 'inline', mimeType: dm[1].toLowerCase(), data: b64 })
    }
  }
  for (const mm of text.matchAll(/!\[[^\]]*\]\(\s*<?(https?:\/\/[^)\s>]+)>?\s*\)/gi)) {
    const u = httpUrl(mm[1])
    if (u && !seen.has(u)) {
      seen.add(u)
      out.push({ kind: 'url', url: u })
    }
  }
  if (!out.length) {
    for (const bm of text.matchAll(/(https?:\/\/[^\s<>"')]+\.(?:png|jpe?g|webp|gif|svg)(?:\?[^\s<>"')]*)?)/gi)) {
      const u = httpUrl(bm[1])
      if (u && !seen.has(u)) {
        seen.add(u)
        out.push({ kind: 'url', url: u })
      }
    }
  }
  return out
}

function imageMimeFromBytes(bytes: Uint8Array, fallback = '') {
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg'
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp'
  if (bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(String.fromCharCode(...bytes.slice(0, 6)))) return 'image/gif'
  if (bytes.length >= 5) {
    const head = decoder.decode(bytes.slice(0, Math.min(bytes.length, 256))).trimStart().toLowerCase()
    if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml'
  }
  return fallback.startsWith('image/') ? fallback : 'image/png'
}

function blobFromBase64(value: string, mime = '') {
  const cleaned = value.replace(/\s+/g, '')
  const binary = atob(cleaned)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return new Blob([bytes], { type: imageMimeFromBytes(bytes, mime) })
}

async function ensureTypedImageBlob(blob: Blob, fallbackMime = ''): Promise<Blob> {
  if (!blob || !blob.size) return blob
  const low = String(blob.type || '').toLowerCase()
  if (low.startsWith('image/') && !low.includes('octet-stream')) return blob
  const head = new Uint8Array(await blob.slice(0, 256).arrayBuffer())
  const detected = imageMimeFromBytes(head, fallbackMime || low)
  return new Blob([blob], { type: detected })
}

async function imageDimensions(blob: Blob): Promise<{ width?: number; height?: number }> {
  try {
    const bitmap = await createImageBitmap(blob)
    const dimensions = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    return dimensions
  } catch {
    return {}
  }
}

const STANDARD_IMAGE_RATIO_PAIRS: Array<[Exclude<ImageRatio, 'auto'>, number]> = [
  ['1:1', 1],
  ['16:9', 16 / 9],
  ['9:16', 9 / 16],
  ['4:3', 4 / 3],
  ['3:4', 3 / 4],
  ['3:2', 3 / 2],
  ['2:3', 2 / 3],
  ['21:9', 21 / 9],
  ['5:4', 5 / 4],
  ['4:5', 4 / 5],
  ['3:1', 3],
  ['1:3', 1 / 3],
  ['4:1', 4],
  ['1:4', 1 / 4],
  ['8:1', 8],
  ['1:8', 1 / 8],
]

function nearestSupportedImageRatio(width?: number, height?: number): Exclude<ImageRatio, 'auto'> | '' {
  if (!width || !height || width <= 0 || height <= 0) return ''
  const target = width / height
  let best: Exclude<ImageRatio, 'auto'> = '1:1'
  let bestDist = Infinity
  for (const [label, val] of STANDARD_IMAGE_RATIO_PAIRS) {
    const dist = Math.abs(Math.log(target / val))
    if (dist < bestDist) {
      bestDist = dist
      best = label
    }
  }
  return best
}

const FOLLOWUP_IMAGE_EDIT_RE = /(改|换|去掉|去除|擦除|抹掉|删掉|删除|移除|加上|添加|补上|保留|保持|维持|不变|原图|底图|这张|那张|上一张|刚才|上面|图里|图中|画面里|文字|标题|字体|文案|错别字|水印|字幕|背景|配色|颜色|色调|衣服|表情|动作|姿势|微调|修改|精修|重绘|局部|同款|在此基础上|继续改|再改|\bedit\b|\bchange\b|\breplace\b|\bremove\b|\bkeep\b|\bmodify\b)/i
const FRESH_UNRELATED_IMAGE_RE = /(全新画|重新另外画|不参考|不要参考|换个新主题|完全重画一张无关)/
const EXPLICIT_SQUARE_USER_RE = /(1\s*[:：比]\s*1|正方形|方图|方形头像)/

function hasFollowUpImageEditIntent(text: string): boolean {
  const cleaned = String(text || '').trim()
  if (!cleaned || FRESH_UNRELATED_IMAGE_RE.test(cleaned)) return false
  return FOLLOWUP_IMAGE_EDIT_RE.test(cleaned)
}

class LocalRuntime implements StudioRuntime {
  readonly mode = 'local' as const
  readonly bridged: boolean
  readonly bridgeUrl: string

  constructor(private token: string, private baseOrigin = '') {
    this.bridgeUrl = baseOrigin.replace(/\/+$/, '')
    this.bridged = Boolean(this.bridgeUrl)
  }

  private resolveUrl(path: string): string {
    if (!this.bridgeUrl || /^https?:\/\//i.test(path)) return path
    return `${this.bridgeUrl}${path.startsWith('/') ? path : `/${path}`}`
  }

  private async refreshToken(): Promise<boolean> {
    if (this.bridged) return false
    try {
      const res = await fetch('/api/token', { cache: 'no-store' })
      if (res.ok) {
        const data = await res.json()
        if (data?.token) {
          this.token = String(data.token)
          return true
        }
      }
      const htmlRes = await fetch('/', { cache: 'no-store' })
      if (htmlRes.ok) {
        const html = await htmlRes.text()
        const matched = html.match(/name="klong-token"\s+content="([^"]+)"/i)
        if (matched?.[1] && matched[1] !== '__KLONG_TOKEN__') {
          this.token = matched[1]
          return true
        }
      }
    } catch {}
    return false
  }

  async request(path: string, options: RequestInit = {}, retried = false): Promise<any> {
    const response = await fetch(this.resolveUrl(path), {
      ...options,
      headers: { ...(options.headers || {}), 'X-Klong-Token': this.token },
    })
    if (response.status === 403 && !retried && (await this.refreshToken())) {
      return this.request(path, options, true)
    }
    const ctype = (response.headers.get('Content-Type') || '').toLowerCase()
    if (!ctype.includes('application/json')) {
      if (!response.ok) throw await responseError(response)
      const rawText = await response.text()
      try {
        return rewriteBridgeApiUrls(JSON.parse(rawText), this.bridgeUrl)
      } catch {
        throw new Error('本地服务返回了非 JSON 响应，请刷新页面重试')
      }
    }
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
    return rewriteBridgeApiUrls(data, this.bridgeUrl)
  }

  async archive(payload: Record<string, unknown>, retried = false): Promise<Blob> {
    const response = await fetch(this.resolveUrl('/api/gallery/archive'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Klong-Token': this.token },
      body: JSON.stringify(payload),
    })
    if (response.status === 403 && !retried && (await this.refreshToken())) {
      return this.archive(payload, true)
    }
    if (!response.ok) throw await responseError(response)
    return response.blob()
  }

  async exportBackup(): Promise<Blob> {
    return this.archive({ scope: 'query', media_type: 'all', keyword: '', ids: [], exclude_ids: [] })
  }

  async importBackup(file: File): Promise<{ imported: number; skipped: number }> {
    const zip = await JSZip.loadAsync(file)
    let imported = 0
    let skipped = 0
    const entries = Object.values(zip.files).filter((entry) => !entry.dir && !entry.name.startsWith('__MACOSX/'))
    for (const entry of entries) {
      const baseName = entry.name.split('/').pop() || ''
      if (!baseName || baseName.startsWith('.') || baseName === 'klong-manifest.json') continue
      const mediaInfo = inferBackupMediaMime(baseName)
      if (!mediaInfo) continue
      const rawBuf = await entry.async('arraybuffer')
      if (!rawBuf.byteLength) {
        skipped += 1
        continue
      }
      const typedBlob = new Blob([rawBuf], { type: mediaInfo.mime })
      const dataUrl = await blobToDataUrl(typedBlob)
      await this.request('/api/gallery/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: baseName, data_url: dataUrl }),
      })
      imported += 1
    }
    return { imported, skipped }
  }

  promptPreview(item: { id: string; preview?: string }) {
    return item.preview || this.resolveUrl(`/api/preview?id=${encodeURIComponent(item.id)}`)
  }

  downloadUrl(url: string) {
    const resolved = this.resolveUrl(url)
    return `${resolved}${resolved.includes('?') ? '&' : '?'}download=1`
  }

  subscribeAgentSession(sessionId: string, onEvent: (ev: AgentStreamEvent) => void): () => void {
    const ctrl = new AbortController()
    const run = async (retried = false) => {
      try {
        const res = await fetch(this.resolveUrl(`/api/agent/sessions/${encodeURIComponent(sessionId)}/stream`), {
          headers: { 'X-Klong-Token': this.token, Accept: 'text/event-stream' },
          cache: 'no-store',
          signal: ctrl.signal,
        })
        if (res.status === 403 && !retried && (await this.refreshToken())) {
          await run(true)
          return
        }
        if (!res.ok || !res.body) {
          onEvent({ type: 'stream_error', session_id: sessionId })
          return
        }
        const reader = res.body.getReader()
        const dec = new TextDecoder()
        let buf = ''
        while (!ctrl.signal.aborted) {
          const { value, done } = await reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          const lines = buf.split('\n')
          buf = lines.pop() || ''
          for (const rawLine of lines) {
            const line = rawLine.trim()
            if (!line.startsWith('data:')) continue
            const jsonStr = line.slice(5).trim()
            if (!jsonStr) continue
            try {
              const parsed = rewriteBridgeApiUrls(JSON.parse(jsonStr) as AgentStreamEvent, this.bridgeUrl)
              if (parsed && parsed.type) onEvent(parsed)
            } catch {}
          }
        }
      } catch (err: any) {
        if (ctrl.signal.aborted || err?.name === 'AbortError') return
        onEvent({ type: 'stream_error', session_id: sessionId })
      }
    }
    void run()
    return () => ctrl.abort()
  }

  dispose() {}
}

class BrowserRuntime implements StudioRuntime {
  readonly mode = 'browser' as const
  private db!: IDBPDatabase
  private promptLibrary?: PromptLibrary
  private readonly catalogCacheBySite = new Map<string, {
    base_url: string
    fetched_at: number
    groups: Record<string, string>
    group_ratios: Record<string, number>
    models: CatalogModelEntry[]
  }>()
  private readonly catalogInFlightBySite = new Map<string, Promise<any>>()
  private readonly catalogFailCooldownBySite = new Map<string, number>()
  private presetsCache?: { fetched_at: number; items: HydratedPreset[] }
  private presetsInFlight?: Promise<HydratedPreset[]>
  private sessionCleanupPromise?: Promise<void>
  private jobCleanupPromise?: Promise<void>
  private metaMigrationPromise?: Promise<void>
  private backgroundAssetTaskRunning = false
  private readonly objectUrls = new Map<string, string>()
  private readonly thumbUrls = new Map<string, string>()
  private readonly activeJobs = new Set<string>()
  private readonly agentAborters = new Map<string, AbortController>()
  private readonly pendingApprovals = new Map<string, { sessionId: string; resolve: (val: any) => void }>()
  private readonly liveAgentSessions = new Map<string, Record<string, any>>()
  private readonly agentPersistTimers = new Map<string, number>()
  private readonly agentSubscribers = new Map<string, Set<(ev: AgentStreamEvent) => void>>()

  subscribeAgentSession(sessionId: string, onEvent: (ev: AgentStreamEvent) => void): () => void {
    let set = this.agentSubscribers.get(sessionId)
    if (!set) {
      set = new Set()
      this.agentSubscribers.set(sessionId, set)
    }
    set.add(onEvent)
    const live = this.liveAgentSessions.get(sessionId)
    if (live) {
      queueMicrotask(() => {
        if (!set?.has(onEvent)) return
        onEvent({
          type: 'full_session',
          session_id: sessionId,
          session_status: String(live.status || 'idle'),
          session: JSON.parse(JSON.stringify(live)),
        })
      })
    }
    return () => {
      const cur = this.agentSubscribers.get(sessionId)
      if (cur) {
        cur.delete(onEvent)
        if (!cur.size) this.agentSubscribers.delete(sessionId)
      }
    }
  }

  private emitAgentEvent(sessionId: string, ev: AgentStreamEvent) {
    const subs = this.agentSubscribers.get(sessionId)
    if (!subs?.size) return
    for (const cb of subs) {
      try {
        cb(ev)
      } catch {}
    }
  }

  private schedulePersistAgentSession(sessionId: string, session: Record<string, any>, delayMs = 900) {
    this.liveAgentSessions.set(sessionId, session)
    if (this.agentPersistTimers.has(sessionId)) return
    const timer = window.setTimeout(() => {
      this.agentPersistTimers.delete(sessionId)
      const latest = this.liveAgentSessions.get(sessionId) || session
      void this.db.put('agent_sessions', JSON.parse(JSON.stringify(latest))).catch(() => {})
    }, delayMs)
    this.agentPersistTimers.set(sessionId, timer)
  }

  private async flushPersistAgentSession(sessionId: string, session: Record<string, any>, keepLive = false) {
    const timer = this.agentPersistTimers.get(sessionId)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      this.agentPersistTimers.delete(sessionId)
    }
    const cleanCopy = JSON.parse(JSON.stringify(session))
    if (keepLive) this.liveAgentSessions.set(sessionId, session)
    else this.liveAgentSessions.delete(sessionId)
    await this.db.put('agent_sessions', cleanCopy)
    return cleanCopy
  }

  async initialize() {
    this.db = await openDB(DB_NAME, DB_VERSION, {
      upgrade(database) {
        if (!database.objectStoreNames.contains('settings')) database.createObjectStore('settings')
        if (!database.objectStoreNames.contains('connections')) database.createObjectStore('connections', { keyPath: 'id' })
        if (!database.objectStoreNames.contains('jobs')) database.createObjectStore('jobs', { keyPath: 'id' })
        if (!database.objectStoreNames.contains('images')) database.createObjectStore('images', { keyPath: 'id' })
        if (!database.objectStoreNames.contains('asset_meta')) database.createObjectStore('asset_meta', { keyPath: 'id' })
        if (!database.objectStoreNames.contains('asset_thumbs')) database.createObjectStore('asset_thumbs', { keyPath: 'id' })
        if (!database.objectStoreNames.contains('agent_sessions')) database.createObjectStore('agent_sessions', { keyPath: 'id' })
      },
    })
    this.metaMigrationPromise = this.ensureAssetMetaMigrated().catch(() => {})
    this.sessionCleanupPromise = this.failInterruptedSessions().catch(() => {})
    this.jobCleanupPromise = this.failInterruptedJobs().catch(() => {})
    void navigator.storage?.persist?.().catch(() => false)
    window.setTimeout(() => {
      void this.backfillThumbsAndRescueRemotesInBackground()
    }, 800)
    return this
  }

  dispose() {
    for (const url of this.objectUrls.values()) URL.revokeObjectURL(url)
    for (const url of this.thumbUrls.values()) URL.revokeObjectURL(url)
    this.objectUrls.clear()
    this.thumbUrls.clear()
    this.db?.close()
  }

  private toAssetMeta(record: StoredImage, hasThumb = false, expiredRemote = false): AssetMeta {
    const { blob, ...rest } = record
    const hasLocal = Boolean(blob && blob.size > 0)
    return {
      ...rest,
      bytes: Number(record.bytes || blob?.size || 0),
      has_local_blob: hasLocal,
      has_thumb: hasThumb,
      expired_remote: expiredRemote || (!hasLocal && !String(record.remote_url || '').trim()),
    }
  }

  private async ensureAssetMetaMigrated() {
    const done = await this.db.get('settings', 'asset-meta-migrated-v3')
    if (done === '1') return
    const existingImages = await this.db.getAll('images') as StoredImage[]
    if (existingImages.length) {
      const tx = this.db.transaction('asset_meta', 'readwrite')
      for (const rec of existingImages) {
        if (!rec?.id) continue
        tx.store.put(this.toAssetMeta(rec, false))
      }
      await tx.done
    }
    await this.db.put('settings', '1', 'asset-meta-migrated-v3')
  }

  private async putStoredAsset(
    record: StoredImage,
    options: { mirrorToLocalDir?: boolean; skipThumb?: boolean } = {},
  ): Promise<AssetMeta> {
    if (this.metaMigrationPromise) await this.metaMigrationPromise
    const hasLocal = Boolean(record.blob && record.blob.size > 0)
    const isVideo = (record.media_type || 'image') === 'video'
    let thumbBlob: Blob | null = null
    if (hasLocal && !isVideo && !record.is_reference_only && !options.skipThumb) {
      thumbBlob = await createWebpThumbnail(record.blob)
    }
    const meta = this.toAssetMeta(record, Boolean(thumbBlob))
    const stores: Array<'images' | 'asset_meta' | 'asset_thumbs'> = thumbBlob
      ? ['images', 'asset_meta', 'asset_thumbs']
      : ['images', 'asset_meta']
    const tx = this.db.transaction(stores, 'readwrite')
    tx.objectStore('images').put(record)
    tx.objectStore('asset_meta').put(meta)
    if (thumbBlob) {
      tx.objectStore('asset_thumbs').put({ id: record.id, blob: thumbBlob } as StoredThumb)
    }
    await tx.done
    if (options.mirrorToLocalDir && hasLocal && !record.is_reference_only) {
      void this.mirrorBlobToLocalDir(record.name, record.blob)
    }
    return meta
  }

  private async mirrorBlobToLocalDir(rawName: string, blob: Blob): Promise<boolean> {
    if (!blob || !blob.size) return false
    try {
      const dirHandle = await this.db.get('settings', 'local-auto-save-dir-handle') as any
      if (!dirHandle || typeof dirHandle.getFileHandle !== 'function') return false
      const perm = typeof dirHandle.queryPermission === 'function'
        ? await dirHandle.queryPermission({ mode: 'readwrite' })
        : 'granted'
      if (perm !== 'granted') return false
      const safeName = sanitizeLocalFilename(rawName, blob.type.includes('video') ? '.mp4' : '.png')
      const fileHandle = await dirHandle.getFileHandle(safeName, { create: true })
      const writable = await fileHandle.createWritable()
      await writable.write(blob)
      await writable.close()
      return true
    } catch {
      return false
    }
  }

  private async backfillThumbsAndRescueRemotesInBackground() {
    if (this.backgroundAssetTaskRunning || !this.db) return
    this.backgroundAssetTaskRunning = true
    try {
      if (this.metaMigrationPromise) await this.metaMigrationPromise
      const allMeta = await this.db.getAll('asset_meta') as AssetMeta[]
      // 1) Rescue up to 24 legacy 0-byte remote items via same-origin media relay or flag expired
      const remoteOnly = allMeta.filter((m) => !m.is_reference_only && !m.has_local_blob && !m.expired_remote && m.remote_url).slice(0, 24)
      for (const meta of remoteOnly) {
        try {
          const fetched = await fetchRemoteMediaWithRelay(String(meta.remote_url || ''))
          if (fetched.blob && fetched.blob.size > 0) {
            const isVid = (meta.media_type || 'image') === 'video'
            const readyBlob = isVid ? fetched.blob : await ensureTypedImageBlob(fetched.blob)
            const dims = (!isVid && (!meta.width || !meta.height)) ? await imageDimensions(readyBlob) : {}
            const prevUrl = this.objectUrls.get(meta.id)
            if (prevUrl) {
              URL.revokeObjectURL(prevUrl)
              this.objectUrls.delete(meta.id)
            }
            const fullRec: StoredImage = {
              ...(meta as unknown as StoredImage),
              ...dims,
              blob: readyBlob,
              bytes: readyBlob.size,
            }
            delete (fullRec as any).has_local_blob
            delete (fullRec as any).has_thumb
            delete (fullRec as any).expired_remote
            await this.putStoredAsset(fullRec)
          } else if (fetched.expired) {
            await this.db.put('asset_meta', { ...meta, expired_remote: true })
          }
        } catch {}
      }

      // 2) Backfill WebP thumbnails for existing local images (up to 36 per session boot)
      const missingThumbs = allMeta
        .filter((m) => !m.is_reference_only && m.has_local_blob && !m.has_thumb && (m.media_type || 'image') === 'image' && (m.bytes || 0) > 140_000)
        .slice(0, 36)
      for (const meta of missingThumbs) {
        try {
          const rec = await this.db.get('images', meta.id) as StoredImage | undefined
          if (!rec?.blob?.size) continue
          const thumb = await createWebpThumbnail(rec.blob)
          const tx = this.db.transaction(['asset_meta', 'asset_thumbs'], 'readwrite')
          if (thumb) {
            tx.objectStore('asset_thumbs').put({ id: meta.id, blob: thumb } as StoredThumb)
            tx.objectStore('asset_meta').put({ ...meta, has_thumb: true })
          } else {
            tx.objectStore('asset_meta').put({ ...meta, has_thumb: false })
          }
          await tx.done
        } catch {}
      }
    } finally {
      this.backgroundAssetTaskRunning = false
    }
  }

  promptPreview(item: { preview?: string }) {
    return item.preview || ''
  }

  downloadUrl(url: string) {
    return url
  }

  async request(path: string, options: RequestInit = {}) {
    const url = new URL(path, window.location.origin)
    const method = String(options.method || 'GET').toUpperCase()
    const payload = method === 'GET' ? {} : parseBody(options)

    if (method === 'GET' && url.pathname === '/api/health') return { ok: true, mode: 'browser' }
    if (url.pathname === '/api/agent/runtimes') {
      return {
        runtimes: this.browserAgentRuntimes(),
        setup_prompts: this.browserSetupPrompts(),
      }
    }
    if (method === 'GET' && url.pathname === '/api/catalog') {
      const qBase = String(url.searchParams.get('base_url') || '').trim()
      const qForce = url.searchParams.get('refresh') === '1'
      return this.catalogSnapshot(qForce, qBase)
    }
    if (method === 'POST' && url.pathname === '/api/catalog/sync') {
      return this.catalogSnapshot(true, String(payload.base_url || '').trim())
    }
    if (method === 'GET' && url.pathname === '/api/settings') return this.settingsSnapshot()
    if (method === 'POST' && url.pathname === '/api/settings/keyring') return this.setKeyringOptions(payload)
    if (method === 'GET' && url.pathname === '/api/storage') return this.storageSnapshot()
    if (method === 'POST' && url.pathname === '/api/storage') return this.storageAction(payload)
    if (method === 'GET' && url.pathname === '/api/projects') return this.projectsSnapshot()
    if (method === 'POST' && url.pathname === '/api/projects') return this.mutateProjects(payload)
    if (method === 'GET' && url.pathname === '/api/library') return this.librarySnapshot()
    if (method === 'GET' && url.pathname === '/api/prompts') return this.promptPage(url.searchParams)
    if (method === 'POST' && url.pathname === '/api/refresh') return this.refreshLibrary()
    if (method === 'POST' && url.pathname === '/api/settings/test') return this.testConnection(payload)
    if (method === 'POST' && url.pathname === '/api/connections/sync-all') return this.syncAllConnections()
    if (method === 'POST' && url.pathname === '/api/connections') return this.saveConnection('', payload)
    if (method === 'GET' && url.pathname === '/api/gallery') return this.galleryPage(url.searchParams)
    if (method === 'POST' && url.pathname === '/api/gallery/upload') return this.uploadGalleryImage(payload)
    if (method === 'POST' && url.pathname === '/api/gallery/action') return this.galleryAction(payload)
    if (method === 'GET' && url.pathname === '/api/jobs') return this.jobHistory(url.searchParams)
    if (method === 'POST' && url.pathname === '/api/jobs') return this.createJob(payload)
    if (method === 'GET' && url.pathname === '/api/agent/sessions') return this.agentSessions()
    if (method === 'POST' && url.pathname === '/api/agent/chat') return this.agentChat(payload)

    const agentMatch = url.pathname.match(/^\/api\/agent\/sessions\/([A-Za-z0-9_-]+)(?:\/(delete|cancel|approve|mutate))?$/)
    if (method === 'GET' && agentMatch && !agentMatch[2]) return this.getAgentSession(agentMatch[1])
    if (method === 'POST' && agentMatch?.[2] === 'delete') return this.deleteAgentSession(agentMatch[1])
    if (method === 'POST' && agentMatch?.[2] === 'cancel') return this.cancelAgentSession(agentMatch[1])
    if (method === 'POST' && agentMatch?.[2] === 'approve') return this.approveAgentSession(agentMatch[1], payload)
    if (method === 'POST' && agentMatch?.[2] === 'mutate') return this.mutateAgentSession(agentMatch[1], payload)

    const connectionMatch = url.pathname.match(/^\/api\/connections\/([A-Za-z0-9_-]+)(?:\/(activate|delete))?$/)
    if (method === 'POST' && connectionMatch) {
      const [, connectionId, action] = connectionMatch
      if (action === 'activate') return this.activateConnection(connectionId)
      if (action === 'delete') return this.deleteConnection(connectionId)
      return this.saveConnection(connectionId, payload)
    }
    const jobMatch = url.pathname.match(/^\/api\/jobs\/([A-Za-z0-9_-]+)(?:\/(delete))?$/)
    if (method === 'GET' && jobMatch && !jobMatch[2]) return this.getJob(jobMatch[1])
    if (method === 'POST' && jobMatch?.[2] === 'delete') return this.deleteJobHistory(jobMatch[1])

    throw new Error(`浏览器运行时不支持 ${method} ${url.pathname}`)
  }

  private async catalogSnapshot(force = false, requestedBaseUrl = '') {
    const stored = await this.db.getAll('connections') as StoredConnection[]
    const rawCandidate = requestedBaseUrl || stored[0]?.base_url || DEFAULT_BASE_URL
    const baseUrl = isPresetProxyUrl(rawCandidate) ? DEFAULT_BASE_URL : cleanBaseUrl(rawCandidate)
    const fallbackCatalog = () => {
      const fallbackModels: CatalogModelEntry[] = Object.entries(BUILTIN_VIDEO_SPECS).map(([id, spec]) => ({
        id,
        kind: 'video',
        protocol: 'openai-video',
        groups: ['视频模型'],
        endpoints: ['openai'],
        tags: ['文生视频', '图生视频'],
        description: spec.label,
        video_spec: spec,
      }))
      return { base_url: baseUrl, fetched_at: 0, groups: {}, group_ratios: {}, models: fallbackModels, video_specs: BUILTIN_VIDEO_SPECS }
    }
    if ((!requestedBaseUrl && !stored.length) || isDirectSyncImageHost(baseUrl) || baseUrl.toLowerCase().includes('anthropic.com')) {
      return fallbackCatalog()
    }
    const cached = this.catalogCacheBySite.get(baseUrl)
    if (cached && !force && Date.now() - cached.fetched_at < 3600_000) {
      return { ...cached, video_specs: BUILTIN_VIDEO_SPECS }
    }
    const failTs = this.catalogFailCooldownBySite.get(baseUrl) || 0
    if (!force && failTs && Date.now() - failTs < 180_000) {
      return cached ? { ...cached, video_specs: BUILTIN_VIDEO_SPECS } : fallbackCatalog()
    }
    const inflight = !force ? this.catalogInFlightBySite.get(baseUrl) : undefined
    if (inflight) return inflight

    const runFetch = (async () => {
      const ctrl = new AbortController()
      const timer = window.setTimeout(() => ctrl.abort(), 4000)
      try {
        const resp = await fetch(`${baseUrl}/api/pricing`, {
          credentials: 'omit',
          headers: { Accept: 'application/json' },
          signal: ctrl.signal,
        })
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
        const raw = await resp.json()
        const groups: Record<string, string> = {}
        if (plainRecord(raw?.usable_group)) {
          for (const [k, v] of Object.entries(raw.usable_group)) {
            if (k && k.toLowerCase() !== 'auto') groups[k.trim()] = String(v || '').trim()
          }
        }
        const group_ratios: Record<string, number> = {}
        if (plainRecord(raw?.group_ratio)) {
          for (const [k, v] of Object.entries(raw.group_ratio)) {
            const num = Number(v)
            if (k && Number.isFinite(num)) group_ratios[k.trim()] = num
          }
        }
        const models: CatalogModelEntry[] = []
        for (const item of Array.isArray(raw?.data) ? raw.data : []) {
          if (!plainRecord(item) || !item.model_name) continue
          const id = String(item.model_name).trim()
          const tags = String(item.tags || '').split(/[,，/]+/).map((s) => s.trim()).filter(Boolean)
          const endpoints = Array.isArray(item.supported_endpoint_types) ? item.supported_endpoint_types.map((s: any) => String(s).toLowerCase()) : []
          const enableGroups = Array.isArray(item.enable_groups) ? item.enable_groups.map((s: any) => String(s).trim()).filter(Boolean) : []
          for (const g of enableGroups) if (!(g in groups)) groups[g] = ''
          const desc = String(item.description || '').trim()
          const lowerId = id.toLowerCase()
          const textOnly = desc.includes('仅支持文本') || (lowerId.startsWith('gpt-') && !lowerId.startsWith('gpt-image-') && !endpoints.includes('image-generation'))
          const isVideo = tags.some((t) => t.includes('视频')) || enableGroups.some((g) => g.includes('视频')) || classifyModelKind(id) === 'video'
          const isImage = !isVideo && !textOnly && (tags.some((t) => t.includes('画图')) || endpoints.includes('image-generation') || classifyModelKind(id) === 'image')
          const kind = isVideo ? 'video' : isImage ? 'image' : 'chat'
          const forceOpenai = desc.toLowerCase().includes('仅支持 openai') || lowerId.includes('banana')
          const protocol = isVideo
            ? 'openai-video'
            : isImage
              ? (!forceOpenai && lowerId.startsWith('gemini-') ? 'gemini' : 'openai')
              : (endpoints.includes('anthropic') && !endpoints.includes('openai') ? 'anthropic' : 'openai')
          const variants = Array.isArray(item.billing_plugin_variants)
            ? item.billing_plugin_variants
                .filter((v: any) => plainRecord(v) && v.billing_expr)
                .slice(0, 4)
                .map((v: any) => ({
                  plugin_key: String(v.plugin_key || '').trim(),
                  plugin_name: String(v.plugin_name || '').trim(),
                  billing_mode: String(v.billing_mode || '').trim(),
                  billing_expr: String(v.billing_expr || '').trim(),
                }))
            : undefined
          models.push({
            id,
            kind,
            protocol,
            groups: enableGroups,
            endpoints,
            tags,
            description: String(item.description || '').trim(),
            quota_type: Number(item.quota_type || 0),
            model_price: Number(item.model_price || 0),
            model_ratio: Number(item.model_ratio || 0),
            completion_ratio: Number(item.completion_ratio || 0),
            billing_mode: String(item.billing_mode || '').trim(),
            billing_expr: String(item.billing_expr || '').trim(),
            ...(variants?.length ? { billing_plugin_variants: variants } : {}),
            ...(isVideo ? { video_spec: videoModelSpec(id) } : {}),
          })
        }
        updateDynamicModelCatalog(models)
        const entry = { base_url: baseUrl, fetched_at: Date.now(), groups, group_ratios, models }
        this.catalogCacheBySite.set(baseUrl, entry)
        this.catalogFailCooldownBySite.delete(baseUrl)
        return { ...entry, video_specs: BUILTIN_VIDEO_SPECS }
      } catch {
        this.catalogFailCooldownBySite.set(baseUrl, Date.now())
        return cached ? { ...cached, video_specs: BUILTIN_VIDEO_SPECS } : fallbackCatalog()
      } finally {
        window.clearTimeout(timer)
        this.catalogInFlightBySite.delete(baseUrl)
      }
    })()

    this.catalogInFlightBySite.set(baseUrl, runFetch)
    return runFetch
  }

  async archive(payload: Record<string, unknown>) {
    const selected = await this.selectedImages(payload)
    const zip = new JSZip()
    const names = new Set<string>()
    for (const meta of selected) {
      const rec = await this.db.get('images', meta.id) as StoredImage | undefined
      let blob = rec?.blob && rec.blob.size > 0 ? rec.blob : null
      if (!blob && meta.remote_url) {
        const fetched = await fetchRemoteMediaWithRelay(meta.remote_url)
        blob = fetched.blob
      }
      if (!blob || !blob.size) continue
      let name = meta.name
      let sequence = 2
      while (names.has(name.toLocaleLowerCase())) {
        const dot = meta.name.lastIndexOf('.')
        const stem = dot > 0 ? meta.name.slice(0, dot) : meta.name
        const suffix = dot > 0 ? meta.name.slice(dot) : ''
        name = `${stem}-${sequence}${suffix}`
        sequence += 1
      }
      names.add(name.toLocaleLowerCase())
      zip.file(name, blob)
    }
    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } })
  }

  async exportBackup(): Promise<Blob> {
    if (this.metaMigrationPromise) await this.metaMigrationPromise
    const allMeta = (await this.db.getAll('asset_meta') as AssetMeta[])
      .filter((m) => !m.is_reference_only)
      .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
    const folders = await this.storedProjectFolders()
    const zip = new JSZip()
    const usedNames = new Set<string>()
    const manifestItems: Array<Record<string, any>> = []

    for (const meta of allMeta) {
      const rec = await this.db.get('images', meta.id) as StoredImage | undefined
      let blob = rec?.blob && rec.blob.size > 0 ? rec.blob : null
      if (!blob && meta.remote_url && !meta.expired_remote) {
        const rescued = await fetchRemoteMediaWithRelay(meta.remote_url)
        blob = rescued.blob
      }
      if (!blob || !blob.size) continue

      const baseSafe = sanitizeLocalFilename(meta.name, (meta.media_type === 'video' ? '.mp4' : '.png'))
      let fileName = baseSafe
      let seq = 2
      while (usedNames.has(fileName.toLowerCase())) {
        const dot = baseSafe.lastIndexOf('.')
        const stem = dot > 0 ? baseSafe.slice(0, dot) : baseSafe
        const ext = dot > 0 ? baseSafe.slice(dot) : ''
        fileName = `${stem}-${seq}${ext}`
        seq += 1
      }
      usedNames.add(fileName.toLowerCase())
      const zipPath = `artworks/${fileName}`
      zip.file(zipPath, blob)
      manifestItems.push({
        id: meta.id,
        file: zipPath,
        media_type: meta.media_type || 'image',
        name: meta.name,
        created_at: meta.created_at,
        prompt: meta.prompt || '',
        model: meta.model || '',
        protocol: meta.protocol || '',
        mode: meta.mode || 'upload',
        aspect_ratio: meta.aspect_ratio || '',
        submitted_aspect_ratio: meta.submitted_aspect_ratio || '',
        submitted_image_size: meta.submitted_image_size || '',
        resolution: meta.resolution || '',
        seconds: meta.seconds,
        width: meta.width,
        height: meta.height,
        duration_seconds: meta.duration_seconds,
        project_id: meta.project_id || 'default',
        starred: Boolean(meta.starred),
      })
    }

    if (!manifestItems.length) {
      throw new Error('当前暂无可导出的本地作品文件')
    }

    zip.file(
      'klong-manifest.json',
      JSON.stringify(
        {
          schema: 'klong-backup-v1',
          exported_at: nowIso(),
          project_folders: folders,
          items: manifestItems,
        },
        null,
        2,
      ),
    )
    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } })
  }

  async importBackup(file: File): Promise<{ imported: number; skipped: number }> {
    if (this.metaMigrationPromise) await this.metaMigrationPromise
    const zip = await JSZip.loadAsync(file)
    let imported = 0
    let skipped = 0

    const manifestFile = zip.file('klong-manifest.json')
    if (manifestFile) {
      const parsed = JSON.parse(await manifestFile.async('string'))
      if (Array.isArray(parsed?.project_folders) && parsed.project_folders.length) {
        const curFolders = await this.storedProjectFolders()
        const existingIds = new Set(curFolders.map((f) => f.id))
        let addedFolder = false
        for (const pf of parsed.project_folders) {
          if (plainRecord(pf) && typeof pf.id === 'string' && pf.id !== 'default' && !existingIds.has(pf.id) && typeof pf.name === 'string') {
            curFolders.push({
              id: pf.id,
              name: String(pf.name).trim().slice(0, 36),
              created_at: String(pf.created_at || nowIso()),
              updated_at: String(pf.updated_at || nowIso()),
            })
            existingIds.add(pf.id)
            addedFolder = true
          }
        }
        if (addedFolder) await this.db.put('settings', curFolders, 'project-folders')
      }

      const items = Array.isArray(parsed?.items) ? parsed.items : []
      for (const item of items) {
        if (!plainRecord(item) || !item.file) continue
        const entry = zip.file(String(item.file))
        if (!entry) {
          skipped += 1
          continue
        }
        const id = String(item.id || randomId()).trim()
        const existingMeta = await this.db.get('asset_meta', id) as AssetMeta | undefined
        if (existingMeta?.has_local_blob) {
          skipped += 1
          continue
        }
        const rawBuf = await entry.async('arraybuffer')
        if (!rawBuf.byteLength) {
          skipped += 1
          continue
        }
        const mediaInfo = inferBackupMediaMime(String(item.name || item.file))
        const isVideo = item.media_type === 'video' || mediaInfo?.mediaType === 'video'
        const rawBlob = new Blob([rawBuf], { type: mediaInfo?.mime || (isVideo ? 'video/mp4' : 'image/png') })
        const readyBlob = isVideo ? rawBlob : await ensureTypedImageBlob(rawBlob)
        const dims = (!isVideo && (!item.width || !item.height)) ? await imageDimensions(readyBlob) : {}
        const record: StoredImage = {
          id,
          media_type: isVideo ? 'video' : 'image',
          project_id: String(item.project_id || 'default'),
          starred: Boolean(item.starred),
          name: String(item.name || String(item.file).split('/').pop() || `restored-${id.slice(0, 6)}.png`),
          bytes: readyBlob.size,
          created_at: String(item.created_at || nowIso()),
          blob: readyBlob,
          prompt: String(item.prompt || ''),
          model: String(item.model || ''),
          protocol: String(item.protocol || ''),
          mode: String(item.mode || 'upload'),
          aspect_ratio: String(item.aspect_ratio || ''),
          submitted_aspect_ratio: String(item.submitted_aspect_ratio || ''),
          submitted_image_size: String(item.submitted_image_size || ''),
          resolution: String(item.resolution || ''),
          ...(item.seconds ? { seconds: Number(item.seconds) } : {}),
          ...(item.width ? { width: Number(item.width) } : {}),
          ...(item.height ? { height: Number(item.height) } : {}),
          ...dims,
          ...(item.duration_seconds ? { duration_seconds: Number(item.duration_seconds) } : {}),
          job_id: '',
        }
        await this.putStoredAsset(record)
        imported += 1
      }
      return { imported, skipped }
    }

    // Fallback: import any plain ZIP containing image/video files
    const entries = Object.values(zip.files).filter((e) => !e.dir && !e.name.startsWith('__MACOSX/'))
    for (const entry of entries) {
      const baseName = entry.name.split('/').pop() || ''
      if (!baseName || baseName.startsWith('.')) continue
      const mediaInfo = inferBackupMediaMime(baseName)
      if (!mediaInfo) continue
      const rawBuf = await entry.async('arraybuffer')
      if (!rawBuf.byteLength) {
        skipped += 1
        continue
      }
      const isVideo = mediaInfo.mediaType === 'video'
      const rawBlob = new Blob([rawBuf], { type: mediaInfo.mime })
      const readyBlob = isVideo ? rawBlob : await ensureTypedImageBlob(rawBlob)
      const dims = isVideo ? {} : await imageDimensions(readyBlob)
      const id = randomId()
      await this.putStoredAsset({
        id,
        media_type: mediaInfo.mediaType,
        project_id: 'default',
        starred: false,
        name: baseName,
        bytes: readyBlob.size,
        created_at: nowIso(),
        blob: readyBlob,
        prompt: '',
        model: '',
        protocol: '',
        mode: 'upload',
        job_id: '',
        ...dims,
      })
      imported += 1
    }
    return { imported, skipped }
  }

  private async cryptoKey() {
    let key = await this.db.get('settings', 'crypto-key') as CryptoKey | undefined
    if (!key) {
      key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
      await this.db.put('settings', key, 'crypto-key')
    }
    return key
  }

  private async encryptKey(value: string) {
    const key = await this.cryptoKey()
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(value))
    return { key_cipher: cipher, key_iv: iv, key_hint: `••••${value.slice(-4)}` }
  }

  private async decryptKey(connection: StoredConnection) {
    if (!connection.key_cipher || !connection.key_iv) return ''
    try {
      const key = await this.cryptoKey()
      const iv = new Uint8Array(connection.key_iv)
      const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, connection.key_cipher)
      return decoder.decode(clear)
    } catch {
      return ''
    }
  }

  private connectionPublic(connection: StoredConnection) {
    const configured = Boolean(connection.key_cipher && connection.key_iv)
    return {
      id: connection.id,
      name: connection.name,
      base_url: connection.base_url,
      default_model: connection.default_model,
      models: connection.models || [],
      video_models: connection.video_models || [],
      chat_models: connection.chat_models || [],
      all_models: connection.all_models || [],
      detected_groups: connection.detected_groups || [],
      image_protocol: (connection.image_protocol || 'auto') as ConnectionImageProtocol,
      chat_protocol: (connection.chat_protocol || 'auto') as ConnectionChatProtocol,
      video_protocol: (connection.video_protocol || 'auto') as ConnectionVideoProtocol,
      models_synced_at: connection.models_synced_at || '',
      key_configured: configured,
      key_source: configured ? 'browser' : 'none',
      key_hint: configured ? connection.key_hint : '',
      persistent_secret_storage: true,
      readonly: false,
    }
  }

  private presetConnectionPublic(preset: HydratedPreset) {
    return {
      id: preset.id,
      name: preset.name,
      base_url: preset.display_url,
      default_model: preset.default_model,
      models: preset.models,
      video_models: preset.video_models,
      chat_models: preset.chat_models,
      all_models: preset.all_models,
      detected_groups: preset.detected_groups,
      image_protocol: 'auto' as ConnectionImageProtocol,
      chat_protocol: 'auto' as ConnectionChatProtocol,
      video_protocol: 'auto' as ConnectionVideoProtocol,
      models_synced_at: preset.models_synced_at,
      key_configured: preset.all_models.length > 0 || true,
      key_source: 'preset',
      key_hint: '内置通道',
      persistent_secret_storage: true,
      readonly: true,
      is_preset: true,
      max_concurrency: preset.max_concurrency,
    }
  }

  private async loadServerPresets(force = false): Promise<HydratedPreset[]> {
    if (!force && this.presetsCache && Date.now() - this.presetsCache.fetched_at < 900_000) {
      return this.presetsCache.items
    }
    if (!force) {
      try {
        if (window.sessionStorage.getItem('klong-no-server-presets-v1') === '1') {
          this.presetsCache = { fetched_at: Date.now(), items: [] }
          return []
        }
      } catch {}
    }
    if (!force && this.presetsInFlight) return this.presetsInFlight

    const run = (async () => {
      let rawPresets: ServerPresetEntry[] = []
      let nonJsonEndpoint = false
      const ctrl = new AbortController()
      const timer = window.setTimeout(() => ctrl.abort(), 3000)
      try {
        const res = await fetch('/api/presets', {
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
          signal: ctrl.signal,
        })
        const ctype = (res.headers.get('Content-Type') || '').toLowerCase()
        if (res.ok && ctype.includes('json')) {
          const body = await res.json()
          if (Array.isArray(body?.presets)) {
            rawPresets = body.presets
              .filter((p: any) => plainRecord(p) && p.id && p.proxy_base && isPresetProxyUrl(p.proxy_base))
              .map((p: any) => ({
                id: String(p.id).trim(),
                name: String(p.name || '服务端预设').trim(),
                proxy_base: String(p.proxy_base).trim().replace(/\/+$/, ''),
                display_url: String(p.display_url || `${DEFAULT_BASE_URL} (服务端安全托管)`).trim(),
                allowed_models: Array.isArray(p.allowed_models) ? p.allowed_models.map((m: any) => String(m || '').trim()).filter(Boolean) : [],
                max_concurrency: Math.max(1, Math.min(8, Number(p.max_concurrency) || 1)),
              }))
          }
        } else if (res.status === 404 || (res.ok && ctype.includes('text/html'))) {
          nonJsonEndpoint = true
        }
      } catch {
      } finally {
        window.clearTimeout(timer)
      }

      if (!rawPresets.length) {
        if (nonJsonEndpoint) {
          try { window.sessionStorage.setItem('klong-no-server-presets-v1', '1') } catch {}
        }
        this.presetsCache = { fetched_at: Date.now(), items: [] }
        return []
      }
      try { window.sessionStorage.removeItem('klong-no-server-presets-v1') } catch {}

      void this.catalogSnapshot(false).catch(() => null)
      const persistedMap = (!force ? (await this.db.get('settings', 'preset-models-v2') as Record<string, any> | undefined) : undefined) || {}
      const nextPersisted: Record<string, any> = {}
      let needsBackgroundRefresh = false

      const hydrated = await Promise.all(rawPresets.map(async (preset) => {
        const sig = `${preset.id}|${preset.proxy_base}|${preset.allowed_models.join(',')}`
        const cached = persistedMap[sig]
        if (!force && cached && Array.isArray(cached.all_models) && cached.all_models.length) {
          nextPersisted[sig] = cached
          if (typeof cached.ts !== 'number' || Date.now() - cached.ts >= 900_000) {
            needsBackgroundRefresh = true
          }
          return {
            ...preset,
            default_model: cached.default_model || cached.models?.[0] || cached.video_models?.[0] || cached.chat_models?.[0] || DEFAULT_MODEL,
            models: cached.models || [],
            video_models: cached.video_models || [],
            chat_models: cached.chat_models || [],
            all_models: cached.all_models || [],
            detected_groups: cached.detected_groups || [],
            models_synced_at: cached.models_synced_at || nowIso(),
          } as HydratedPreset
        }
        try {
          const bundle = await this.fetchModelsBundle(preset.proxy_base, '__PRESET__', preset.allowed_models)
          const syncedAt = nowIso()
          const defModel = bundle.image_models[0] || bundle.video_models[0] || bundle.chat_models[0] || bundle.all_models[0] || DEFAULT_MODEL
          const snapEntry = {
            ts: Date.now(),
            default_model: defModel,
            models: bundle.image_models,
            video_models: bundle.video_models,
            chat_models: bundle.chat_models,
            all_models: bundle.all_models,
            detected_groups: bundle.detected_groups,
            models_synced_at: syncedAt,
          }
          nextPersisted[sig] = snapEntry
          return { ...preset, ...snapEntry } as HydratedPreset
        } catch {
          const fallbackModels = preset.allowed_models.filter((m) => !m.includes('*'))
          const bundle = partitionModels(fallbackModels)
          return {
            ...preset,
            default_model: bundle.image_models[0] || bundle.video_models[0] || bundle.chat_models[0] || DEFAULT_MODEL,
            models: bundle.image_models,
            video_models: bundle.video_models,
            chat_models: bundle.chat_models,
            all_models: bundle.all_models,
            detected_groups: bundle.detected_groups,
            models_synced_at: '',
          } as HydratedPreset
        }
      }))

      await this.db.put('settings', nextPersisted, 'preset-models-v2').catch(() => null)
      this.presetsCache = { fetched_at: Date.now(), items: hydrated }
      if (needsBackgroundRefresh) {
        void this.loadServerPresets(true).catch(() => [])
      }
      return hydrated
    })()

    this.presetsInFlight = run
    try {
      return await run
    } finally {
      if (this.presetsInFlight === run) this.presetsInFlight = undefined
    }
  }

  private async setKeyringOptions(payload: Record<string, any>) {
    if ('auto_route_groups' in payload) {
      await this.db.put('settings', Boolean(payload.auto_route_groups), 'auto-route-groups')
    }
    return this.settingsSnapshot()
  }

  private async settingsSnapshot() {
    void this.catalogSnapshot(false).catch(() => null)
    const stored = (await this.db.getAll('connections') as StoredConnection[])
      .sort((left, right) => left.created_at.localeCompare(right.created_at))

    const usedNames = new Set<string>(
      stored
        .map((c) => String(c.name || '').trim())
        .filter((n) => n && !/^(默认密钥|默认连接|密钥\s*\d+)$/.test(n)),
    )
    for (const rec of stored) {
      let dirty = false
      if (Array.isArray(rec.all_models) && rec.all_models.length) {
        const rep = partitionModels(rec.all_models)
        if (
          rep.video_models.join(',') !== (rec.video_models || []).join(',')
          || rep.image_models.join(',') !== (rec.models || []).join(',')
          || rep.chat_models.join(',') !== (rec.chat_models || []).join(',')
        ) {
          rec.models = rep.image_models
          rec.video_models = rep.video_models
          rec.chat_models = rep.chat_models
          if (rep.detected_groups.length) rec.detected_groups = rep.detected_groups
          dirty = true
        }
      }
      const allIds = [...(rec.all_models || []), ...(rec.models || []), ...(rec.video_models || []), ...(rec.chat_models || [])]
      if (!allIds.length) continue
      const inferred = rec.detected_groups?.length ? rec.detected_groups : inferDetectedGroups(allIds)
      if (inferred.length && !(rec.detected_groups?.length)) {
        rec.detected_groups = inferred
        dirty = true
      }
      const trimmedName = String(rec.name || '').trim()
      if (inferred[0] && /^(默认密钥|默认连接|密钥\s*\d+)$/.test(trimmedName)) {
        const baseGroup = inferred[0]
        let candidate = baseGroup
        let seq = 2
        while (usedNames.has(candidate)) {
          candidate = `${baseGroup} ${seq}`
          seq += 1
        }
        rec.name = candidate
        usedNames.add(candidate)
        dirty = true
      } else if (trimmedName) {
        usedNames.add(trimmedName)
      }
      if (dirty) {
        await this.db.put('connections', rec)
      }
    }

    const userConnections = stored.map((connection) => this.connectionPublic(connection))
    const serverPresets = await this.loadServerPresets(false)
    const presetConnections = serverPresets.map((p) => this.presetConnectionPublic(p))
    // User's own keys always precede server presets so personal keys win priority routing
    const connections = [...userConnections, ...presetConnections]
    let activeId = String(await this.db.get('settings', 'active-connection-id') || '')
    const savedAutoRoute = await this.db.get('settings', 'auto-route-groups')
    const autoRoute = savedAutoRoute === undefined ? true : Boolean(savedAutoRoute)
    if (!connections.some((connection) => connection.id === activeId)) {
      activeId = (userConnections.find((c) => c.key_configured) || connections[0])?.id || ''
      if (activeId) await this.db.put('settings', activeId, 'active-connection-id')
    }
    const fallback = {
      id: '', name: '未配置', base_url: DEFAULT_BASE_URL, default_model: DEFAULT_MODEL,
      models: [], video_models: [], chat_models: [], all_models: [], detected_groups: [],
      image_protocol: 'auto' as ConnectionImageProtocol,
      chat_protocol: 'auto' as ConnectionChatProtocol,
      video_protocol: 'auto' as ConnectionVideoProtocol,
      models_synced_at: '', key_configured: false, key_source: 'none', key_hint: '',
      persistent_secret_storage: true, readonly: false,
    }
    const active = connections.find((connection) => connection.id === activeId) || fallback

    const image_models: string[] = []
    const video_models: string[] = []
    const chat_models: string[] = []
    const model_owners: Record<string, { id: string; name: string }> = {}
    for (const c of connections) {
      if (!c.key_configured) continue
      for (const m of c.models || []) {
        if (!image_models.includes(m)) image_models.push(m)
        model_owners[m] ||= { id: c.id, name: c.name }
      }
      for (const m of c.video_models || []) {
        if (!video_models.includes(m)) video_models.push(m)
        model_owners[m] ||= { id: c.id, name: c.name }
      }
      for (const m of c.chat_models || []) {
        if (!chat_models.includes(m)) chat_models.push(m)
        model_owners[m] ||= { id: c.id, name: c.name }
      }
    }

    return {
      schema_version: 3,
      runtime: 'browser',
      auto_route_groups: autoRoute,
      active_connection_id: activeId,
      active_connection: active,
      connections,
      keyring: { image_models, video_models, chat_models, model_owners },
      base_url: active.base_url,
      default_model: active.default_model,
      key_configured: active.key_configured,
      key_source: active.key_source,
      key_hint: active.key_hint,
      persistent_secret_storage: true,
      models: active.models,
    }
  }

  private async saveConnection(connectionId: string, payload: Record<string, any>) {
    if (connectionId.startsWith('preset-')) throw new Error('服务端预设连接不可修改')
    const current = connectionId ? await this.db.get('connections', connectionId) as StoredConnection | undefined : undefined
    const name = String(payload.name || current?.name || '').trim()
    if (!name || name.length > 60) throw new Error('连接名称不能为空且不能超过 60 个字符')
    const defaultModel = String(payload.default_model || current?.default_model || DEFAULT_MODEL).trim()
    if (!defaultModel || defaultModel.length > 120) throw new Error('默认模型不能为空且不能超过 120 个字符')
    const uniq = (v: unknown, fb: string[] = []) => Array.isArray(v) ? [...new Set(v.map(String).filter(Boolean))] : fb
    const allowedImageProtos = new Set<ConnectionImageProtocol>(['auto', 'async-tasks', 'openai-images', 'gemini-native', 'openai-chat', 'openai-responses'])
    const allowedChatProtos = new Set<ConnectionChatProtocol>(['auto', 'openai-chat', 'openai-responses', 'gemini-native', 'anthropic-messages'])
    const allowedVideoProtos = new Set<ConnectionVideoProtocol>(['auto', 'openai-videos', 'gemini-predict'])
    const reqImgProto = String(payload.image_protocol ?? current?.image_protocol ?? 'auto').toLowerCase() as ConnectionImageProtocol
    const reqChatProto = String(payload.chat_protocol ?? current?.chat_protocol ?? 'auto').toLowerCase() as ConnectionChatProtocol
    const reqVidProto = String(payload.video_protocol ?? current?.video_protocol ?? 'auto').toLowerCase() as ConnectionVideoProtocol
    const record: StoredConnection = {
      id: current?.id || randomId().slice(0, 12),
      name,
      base_url: cleanBaseUrl(payload.base_url || current?.base_url),
      default_model: defaultModel,
      models: uniq(payload.models, current?.models || []),
      video_models: uniq(payload.video_models, current?.video_models || []),
      chat_models: uniq(payload.chat_models, current?.chat_models || []),
      all_models: uniq(payload.all_models, current?.all_models || []),
      detected_groups: uniq(payload.detected_groups, current?.detected_groups || []),
      image_protocol: allowedImageProtos.has(reqImgProto) ? reqImgProto : 'auto',
      chat_protocol: allowedChatProtos.has(reqChatProto) ? reqChatProto : 'auto',
      video_protocol: allowedVideoProtos.has(reqVidProto) ? reqVidProto : 'auto',
      models_synced_at: Array.isArray(payload.models) || Array.isArray(payload.all_models) ? nowIso() : current?.models_synced_at || '',
      key_hint: current?.key_hint || '',
      key_cipher: current?.key_cipher,
      key_iv: current?.key_iv,
      created_at: current?.created_at || nowIso(),
    }
    if (payload.clear_api_key) {
      delete record.key_cipher
      delete record.key_iv
      record.key_hint = ''
    } else if (String(payload.api_key || '').trim()) {
      Object.assign(record, await this.encryptKey(String(payload.api_key).trim()))
    }
    await this.db.put('connections', record)
    if (!connectionId || payload.activate) await this.db.put('settings', record.id, 'active-connection-id')
    return this.settingsSnapshot()
  }

  private async activateConnection(connectionId: string) {
    if (connectionId.startsWith('preset-')) {
      const presets = await this.loadServerPresets(false)
      if (!presets.some((p) => p.id === connectionId)) throw new Error('内置连接不存在')
      await this.db.put('settings', connectionId, 'active-connection-id')
      return this.settingsSnapshot()
    }
    const connection = await this.db.get('connections', connectionId)
    if (!connection) throw new Error('连接不存在')
    await this.db.put('settings', connectionId, 'active-connection-id')
    return this.settingsSnapshot()
  }

  private async deleteConnection(connectionId: string) {
    if (connectionId.startsWith('preset-')) throw new Error('服务端预设连接不可删除')
    await this.db.delete('connections', connectionId)
    const activeId = await this.db.get('settings', 'active-connection-id')
    if (activeId === connectionId) await this.db.delete('settings', 'active-connection-id')
    return this.settingsSnapshot()
  }

  private presetToStoredConnection(preset: HydratedPreset): StoredConnection {
    return {
      id: preset.id,
      name: preset.name,
      base_url: preset.proxy_base,
      default_model: preset.default_model,
      models: preset.models,
      video_models: preset.video_models,
      chat_models: preset.chat_models,
      all_models: preset.all_models,
      detected_groups: preset.detected_groups,
      image_protocol: 'auto',
      chat_protocol: 'auto',
      video_protocol: 'auto',
      is_preset: true,
      max_concurrency: preset.max_concurrency,
      models_synced_at: preset.models_synced_at,
      key_hint: '内置通道',
      created_at: '',
    }
  }

  private async resolveConnection(connectionId: unknown, targetModel = '') {
    const stored = await this.db.getAll('connections') as StoredConnection[]
    const presets = (await this.loadServerPresets(false)).map((p) => this.presetToStoredConnection(p))
    const userReady = stored.filter((c) => Boolean(c.key_cipher && c.key_iv))
    const savedAutoRoute = await this.db.get('settings', 'auto-route-groups')
    const autoRoute = savedAutoRoute === undefined ? true : Boolean(savedAutoRoute)
    const explicitId = String(connectionId || '').trim()
    const activeId = explicitId || String(await this.db.get('settings', 'active-connection-id') || '')

    const allCandidates: StoredConnection[] = [...userReady, ...presets]
    let connection = allCandidates.find((item) => item.id === activeId)
    const lowerTarget = targetModel.trim().toLocaleLowerCase()
    const hasModel = (c: StoredConnection) => {
      const list = [...(c.all_models || []), ...(c.models || []), ...(c.video_models || []), ...(c.chat_models || [])]
      return list.some((m) => m.toLocaleLowerCase() === lowerTarget)
    }
    if (lowerTarget) {
      // If user did NOT force a specific connection (or autoRoute is on and current lacks targetModel),
      // always prefer user's own personal key first, then fall back to built-in server presets.
      const synced = Boolean(connection && ((connection.all_models && connection.all_models.length) || connection.models.length))
      if (!explicitId && connection?.is_preset) {
        const personalMatch = userReady.find((c) => hasModel(c))
        if (personalMatch) connection = personalMatch
      }
      if (autoRoute && (!connection || (synced && !hasModel(connection)))) {
        const matched = userReady.find((c) => hasModel(c)) || presets.find((c) => hasModel(c))
        if (matched) connection = matched
      }
    }
    if (!connection) connection = userReady[0] || presets[0]
    if (!connection) throw new Error('请先配置一个有效连接')
    if (connection.is_preset) {
      return { connection, apiKey: '__PRESET__' }
    }
    const apiKey = await this.decryptKey(connection)
    if (!apiKey) throw new Error('当前连接没有可用的 API Key')
    return { connection, apiKey }
  }

  private async fetchModelsBundle(baseUrl: string, apiKey: string, allowedPatterns: string[] = []) {
    await this.catalogSnapshot(false, baseUrl).catch(() => null)
    const lowerUrl = String(baseUrl || '').toLowerCase()
    const isPreset = isPresetProxyUrl(baseUrl)
    const candidates: Array<{ url: string; headers: Record<string, string> }> = []
    if (!isPreset && lowerUrl.includes('googleapis.com')) {
      candidates.push({ url: apiUrl(baseUrl, '/v1beta/models?pageSize=200'), headers: geminiAuthHeaders(baseUrl, apiKey, { Accept: 'application/json' }) })
      candidates.push({ url: apiUrl(baseUrl, '/v1/models'), headers: authHeaders(baseUrl, apiKey, { Accept: 'application/json' }) })
    } else if (!isPreset && lowerUrl.includes('anthropic.com')) {
      candidates.push({ url: apiUrl(baseUrl, '/v1/models'), headers: anthropicAuthHeaders(baseUrl, apiKey, { Accept: 'application/json' }) })
    } else {
      candidates.push({ url: apiUrl(baseUrl, '/v1/models'), headers: authHeaders(baseUrl, apiKey, { Accept: 'application/json' }) })
      if (!isPreset) {
        candidates.push({ url: apiUrl(baseUrl, '/v1beta/models?pageSize=200'), headers: geminiAuthHeaders(baseUrl, apiKey, { Accept: 'application/json' }) })
        candidates.push({ url: apiUrl(baseUrl, '/v1/models'), headers: anthropicAuthHeaders(baseUrl, apiKey, { Accept: 'application/json' }) })
      }
    }
    let raw: any[] | null = null
    let lastError: Error | null = null
    for (const cand of candidates) {
      try {
        const response = await fetch(cand.url, {
          headers: cand.headers,
          credentials: authCredentials(baseUrl),
        })
        if (!response.ok) {
          lastError = await responseError(response)
          continue
        }
        const data = await response.json()
        const arr = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : null
        if (arr) {
          raw = arr
          break
        }
      } catch (err: any) {
        lastError = err instanceof Error ? err : new Error(String(err))
      }
    }
    if (!raw) throw lastError || new Error('模型接口响应中没有模型数组')
    const filtered = allowedPatterns.length
      ? raw.filter((item: any) => {
          const mid = String(typeof item === 'string' ? item : (item?.id || String(item?.name || '').replace(/^models\//i, '') || '')).trim()
          return mid && matchesAllowedModels(mid, allowedPatterns)
        })
      : raw
    return partitionModels(filtered)
  }

  private async testConnection(payload: Record<string, any>) {
    const connId = String(payload.connection_id || '').trim()
    if (connId.startsWith('preset-')) {
      const presets = await this.loadServerPresets(true)
      const hit = presets.find((p) => p.id === connId)
      if (!hit) throw new Error('服务端预设连接不存在')
      return {
        ok: true,
        models: hit.models,
        video_models: hit.video_models,
        chat_models: hit.chat_models,
        all_models: hit.all_models,
        detected_groups: hit.detected_groups,
        model_count: hit.models.length,
        total_model_count: hit.all_models.length,
        settings: await this.settingsSnapshot(),
      }
    }
    const current = connId ? await this.db.get('connections', connId) as StoredConnection | undefined : undefined
    const key = String(payload.api_key || '').trim() || (current ? await this.decryptKey(current) : '')
    if (!key) throw new Error('请填写 API Key')
    const bundle = await this.fetchModelsBundle(String(payload.base_url || current?.base_url || DEFAULT_BASE_URL), key)
    return {
      ok: true,
      models: bundle.image_models,
      video_models: bundle.video_models,
      chat_models: bundle.chat_models,
      all_models: bundle.all_models,
      detected_groups: bundle.detected_groups,
      model_count: bundle.image_models.length,
      total_model_count: bundle.all_models.length,
    }
  }

  private async syncAllConnections() {
    await this.catalogSnapshot(false).catch(() => null)
    const stored = await this.db.getAll('connections') as StoredConnection[]
    const configured = stored.filter((rec) => !rec.is_preset && Boolean(rec.key_cipher && rec.key_iv))
    if (configured.length) {
      await Promise.allSettled(configured.map(async (rec) => {
        const key = await this.decryptKey(rec)
        if (!key) return
        const bundle = await this.fetchModelsBundle(rec.base_url || DEFAULT_BASE_URL, key)
        if (!bundle.all_models.length) return
        const updated: StoredConnection = {
          ...rec,
          models: bundle.image_models,
          video_models: bundle.video_models,
          chat_models: bundle.chat_models,
          all_models: bundle.all_models,
          detected_groups: bundle.detected_groups.length ? bundle.detected_groups : (rec.detected_groups || []),
          models_synced_at: nowIso(),
        }
        await this.db.put('connections', updated)
      }))
    }
    if (this.presetsCache?.items.length) {
      await this.loadServerPresets(true).catch(() => [])
    }
    return this.settingsSnapshot()
  }

  private async storedProjectFolders(): Promise<StoredProjectFolder[]> {
    const raw = await this.db.get('settings', 'project-folders')
    if (!Array.isArray(raw)) return []
    return raw
      .filter((p) => plainRecord(p) && typeof p.id === 'string' && p.id !== 'default' && typeof p.name === 'string' && p.name.trim())
      .map((p) => ({
        id: String(p.id),
        name: String(p.name).trim().slice(0, 36),
        created_at: String(p.created_at || nowIso()),
        updated_at: String(p.updated_at || p.created_at || nowIso()),
      }))
  }

  private async activeProjectId(): Promise<string> {
    const saved = String(await this.db.get('settings', 'active-project-id') || 'default').trim()
    if (!saved || saved === 'default') return 'default'
    const folders = await this.storedProjectFolders()
    return folders.some((f) => f.id === saved) ? saved : 'default'
  }

  private async projectsSnapshot() {
    if (this.metaMigrationPromise) await this.metaMigrationPromise
    const folders = await this.storedProjectFolders()
    const activeId = await this.activeProjectId()
    const allImages = await this.db.getAll('asset_meta') as AssetMeta[]
    const counts = new Map<string, { img: number; vid: number }>()
    for (const item of allImages) {
      if (item.is_reference_only) continue
      const pid = item.project_id && folders.some((f) => f.id === item.project_id) ? item.project_id : 'default'
      const cur = counts.get(pid) || { img: 0, vid: 0 }
      if (item.media_type === 'video') cur.vid += 1
      else cur.img += 1
      counts.set(pid, cur)
    }
    const defCounts = counts.get('default') || { img: 0, vid: 0 }
    const sorted = [...folders].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    return {
      active_project_id: activeId,
      items: [
        { id: 'default', name: '默认项目', created_at: '', updated_at: '', image_count: defCounts.img, video_count: defCounts.vid },
        ...sorted.map((f) => {
          const c = counts.get(f.id) || { img: 0, vid: 0 }
          return { ...f, image_count: c.img, video_count: c.vid }
        }),
      ],
    }
  }

  private async mutateProjects(payload: Record<string, any>) {
    const action = String(payload.action || '').trim()
    const folders = await this.storedProjectFolders()
    if (action === 'create') {
      const name = String(payload.name || '').trim().slice(0, 36)
      if (!name) throw new Error('请输入文件夹名称')
      const now = nowIso()
      const created: StoredProjectFolder = {
        id: `proj_${randomId().slice(0, 10)}`,
        name,
        created_at: now,
        updated_at: now,
      }
      folders.unshift(created)
      await this.db.put('settings', folders, 'project-folders')
      await this.db.put('settings', created.id, 'active-project-id')
      return { ...(await this.projectsSnapshot()), created }
    }
    if (action === 'select') {
      const targetId = String(payload.id || 'default').trim()
      if (targetId !== 'default' && !folders.some((f) => f.id === targetId)) {
        throw new Error('项目文件夹不存在')
      }
      await this.db.put('settings', targetId, 'active-project-id')
      return this.projectsSnapshot()
    }
    if (action === 'rename') {
      const targetId = String(payload.id || '').trim()
      const name = String(payload.name || '').trim().slice(0, 36)
      if (!targetId || targetId === 'default') throw new Error('默认项目不可重命名')
      if (!name) throw new Error('文件夹名称不能为空')
      const hit = folders.find((f) => f.id === targetId)
      if (!hit) throw new Error('项目文件夹不存在')
      hit.name = name
      hit.updated_at = nowIso()
      await this.db.put('settings', folders, 'project-folders')
      return this.projectsSnapshot()
    }
    if (action === 'delete') {
      const targetId = String(payload.id || '').trim()
      if (!targetId || targetId === 'default') throw new Error('默认项目不可移除')
      const nextFolders = folders.filter((f) => f.id !== targetId)
      await this.db.put('settings', nextFolders, 'project-folders')
      if (this.metaMigrationPromise) await this.metaMigrationPromise
      const allMeta = await this.db.getAll('asset_meta') as AssetMeta[]
      const affectedMeta = allMeta.filter((i) => i.project_id === targetId)
      if (affectedMeta.length) {
        const tx = this.db.transaction(['asset_meta', 'images'], 'readwrite')
        const metaStore = tx.objectStore('asset_meta')
        const imgStore = tx.objectStore('images')
        for (const m of affectedMeta) {
          metaStore.put({ ...m, project_id: 'default' })
          const rec = await imgStore.get(m.id) as StoredImage | undefined
          if (rec) imgStore.put({ ...rec, project_id: 'default' })
        }
        await tx.done
      }
      const allJobs = await this.db.getAll('jobs') as Array<Record<string, any>>
      const affectedJobs = allJobs.filter((j) => j.project_id === targetId)
      if (affectedJobs.length) {
        const jtx = this.db.transaction('jobs', 'readwrite')
        for (const j of affectedJobs) {
          jtx.store.put({ ...j, project_id: 'default' })
        }
        await jtx.done
      }
      if ((await this.activeProjectId()) === targetId) {
        await this.db.put('settings', 'default', 'active-project-id')
      }
      return this.projectsSnapshot()
    }
    throw new Error(`不支持的项目文件夹操作：${action}`)
  }

  private async loadPromptLibrary(force = false) {
    if (!force && this.promptLibrary) return this.promptLibrary
    const response = await fetch(new URL('prompt-showcase.json', document.baseURI), {
      cache: force ? 'reload' : 'default',
    })
    if (!response.ok) throw new Error(`提示词橱窗加载失败：HTTP ${response.status}`)
    const data = await response.json()
    if (!Array.isArray(data.items) || !Array.isArray(data.sources)) throw new Error('提示词橱窗格式不正确')
    for (const item of data.items) {
      if (item) item.locked = false
    }
    this.promptLibrary = data
    return data as PromptLibrary
  }

  private async librarySnapshot() {
    const library = await this.loadPromptLibrary()
    return {
      sources: library.sources,
      syncing: false,
      synced_at: library.synced_at,
      prompt_count: library.items.length,
      encrypted_vault: false,
      registry_revision: library.registry?.revision || 'open-v2',
      registry_generated_at: library.registry?.generated_at || '',
    }
  }

  private async refreshLibrary() {
    await this.loadPromptLibrary(true)
    return { ok: true }
  }

  private async promptPage(params: URLSearchParams) {
    const library = await this.loadPromptLibrary()
    const offset = Math.max(0, Number(params.get('offset') || 0))
    const limit = Math.min(60, Math.max(1, Number(params.get('limit') || 24)))
    const keyword = String(params.get('keyword') || '').trim().toLocaleLowerCase()
    const source = String(params.get('source') || '')
    const category = String(params.get('category') || '')
    const sourceItems = library.items.filter((item) => !source || item.source_id === source)
    const categoryLabel = (item: Record<string, any>) => [item.category, item.sub_category]
      .map((value) => String(value || '').trim())
      .filter(Boolean)
      .join(' / ')
    const categories = [...new Set(sourceItems.map(categoryLabel).filter(Boolean))]
      .sort((left, right) => String(left).localeCompare(String(right), 'zh-CN'))
    const items = sourceItems.filter((item) => {
      const itemCategory = categoryLabel(item)
      if (category && itemCategory !== category) return false
      if (!keyword) return true
      return ['title', 'prompt_teaser', 'prompt', 'category', 'sub_category', 'source_name']
        .map((field) => String(item[field] || ''))
        .concat(Array.isArray(item.tags) ? item.tags.map(String) : [])
        .join(' ')
        .toLocaleLowerCase()
        .includes(keyword)
    })
    return {
      items: items.slice(offset, offset + limit), total: items.length, offset, limit,
      has_more: offset + limit < items.length, categories, encrypted_vault: false,
    }
  }

  private async localMirrorInfo() {
    const supported = typeof window !== 'undefined' && typeof (window as any).showDirectoryPicker === 'function'
    if (!supported) {
      return {
        fs_access_supported: false,
        local_mirror_bound: false,
        local_mirror_name: '',
        local_mirror_permission: 'none',
      }
    }
    try {
      const dirHandle = await this.db.get('settings', 'local-auto-save-dir-handle') as any
      if (!dirHandle) {
        return {
          fs_access_supported: true,
          local_mirror_bound: false,
          local_mirror_name: '',
          local_mirror_permission: 'none',
        }
      }
      const perm = typeof dirHandle.queryPermission === 'function'
        ? await dirHandle.queryPermission({ mode: 'readwrite' }).catch(() => 'prompt')
        : 'granted'
      return {
        fs_access_supported: true,
        local_mirror_bound: true,
        local_mirror_name: String(dirHandle.name || '本地目录'),
        local_mirror_permission: String(perm || 'prompt'),
      }
    } catch {
      return {
        fs_access_supported: true,
        local_mirror_bound: false,
        local_mirror_name: '',
        local_mirror_permission: 'none',
      }
    }
  }

  private async storageSnapshot() {
    if (this.metaMigrationPromise) await this.metaMigrationPromise
    const allMeta = await this.db.getAll('asset_meta') as AssetMeta[]
    const images = allMeta.filter((i) => !i.is_reference_only)
    const estimate: StorageEstimate = await navigator.storage?.estimate?.().catch(() => ({})) || {}
    const persisted = await navigator.storage?.persisted?.().catch(() => false) || false
    const videoCount = images.filter((i) => i.media_type === 'video').length
    const expiredCount = images.filter((i) => i.expired_remote || (!i.has_local_blob && !i.remote_url)).length
    const mirrorInfo = await this.localMirrorInfo()
    return {
      output_dir: '此浏览器 / 小恐龙作品库',
      default_output_dir: '此浏览器 / 小恐龙作品库',
      source: 'browser',
      locked: true,
      image_count: images.length,
      photo_count: images.length - videoCount,
      video_count: videoCount,
      expired_count: expiredCount,
      total_bytes: images.reduce((sum, image) => sum + Number(image.bytes || 0), 0),
      browser_persisted: persisted,
      quota_bytes: Number(estimate.quota || 0),
      usage_bytes: Number(estimate.usage || 0),
      ...mirrorInfo,
    }
  }

  private async deleteAssetIds(idsToDelete: Set<string>) {
    if (!idsToDelete.size) return 0
    const transaction = this.db.transaction(['images', 'asset_meta', 'asset_thumbs', 'jobs'], 'readwrite')
    const imgStore = transaction.objectStore('images')
    const metaStore = transaction.objectStore('asset_meta')
    const thumbStore = transaction.objectStore('asset_thumbs')
    const jobStore = transaction.objectStore('jobs')
    for (const id of idsToDelete) {
      imgStore.delete(id)
      metaStore.delete(id)
      thumbStore.delete(id)
    }
    const allJobs = await jobStore.getAll() as Array<Record<string, any>>
    for (const jb of allJobs) {
      let changed = false
      if (Array.isArray(jb?.result?.images)) {
        const nextImgs = jb.result.images.filter((it: any) => !idsToDelete.has(String(it?.id || '')))
        if (nextImgs.length !== jb.result.images.length) {
          jb.result.images = nextImgs
          changed = true
        }
      }
      if (Array.isArray(jb?.result?.videos)) {
        const nextVids = jb.result.videos.filter((it: any) => !idsToDelete.has(String(it?.id || '')))
        if (nextVids.length !== jb.result.videos.length) {
          jb.result.videos = nextVids
          changed = true
        }
      }
      if (changed) jobStore.put(jb)
    }
    await transaction.done
    for (const id of idsToDelete) {
      const u1 = this.objectUrls.get(id)
      if (u1) URL.revokeObjectURL(u1)
      this.objectUrls.delete(id)
      const u2 = this.thumbUrls.get(id)
      if (u2) URL.revokeObjectURL(u2)
      this.thumbUrls.delete(id)
    }
    return idsToDelete.size
  }

  private async storageAction(payload: Record<string, any>) {
    if (this.metaMigrationPromise) await this.metaMigrationPromise
    const action = String(payload.action || '').trim()
    if (action === 'persist') {
      const persisted = await navigator.storage?.persist?.().catch(() => false) || false
      return { ...(await this.storageSnapshot()), browser_persisted: persisted }
    }
    if (action === 'clear') {
      const transaction = this.db.transaction(['jobs', 'images', 'asset_meta', 'asset_thumbs'], 'readwrite')
      await Promise.all([
        transaction.objectStore('jobs').clear(),
        transaction.objectStore('images').clear(),
        transaction.objectStore('asset_meta').clear(),
        transaction.objectStore('asset_thumbs').clear(),
        transaction.done,
      ])
      for (const url of this.objectUrls.values()) URL.revokeObjectURL(url)
      for (const url of this.thumbUrls.values()) URL.revokeObjectURL(url)
      this.objectUrls.clear()
      this.thumbUrls.clear()
      return this.storageSnapshot()
    }
    if (action === 'mark_expired') {
      const ids = Array.isArray(payload.ids) ? payload.ids.map((x: any) => String(x || '').trim()).filter(Boolean) : []
      if (ids.length) {
        const tx = this.db.transaction('asset_meta', 'readwrite')
        for (const id of ids) {
          const cur = await tx.store.get(id) as AssetMeta | undefined
          if (cur && !cur.has_local_blob) {
            tx.store.put({ ...cur, expired_remote: true })
          }
        }
        await tx.done
      }
      return this.storageSnapshot()
    }
    if (action === 'cleanup_expired') {
      const extraIds = new Set<string>(
        Array.isArray(payload.extra_ids) ? payload.extra_ids.map((x: any) => String(x || '').trim()).filter(Boolean) : [],
      )
      const allMeta = await this.db.getAll('asset_meta') as AssetMeta[]
      const deadIds = new Set<string>(extraIds)
      let rescuedCount = 0
      for (const meta of allMeta) {
        if (meta.is_reference_only) continue
        if (meta.expired_remote || (!meta.has_local_blob && !meta.remote_url)) {
          deadIds.add(meta.id)
          continue
        }
        if (!meta.has_local_blob && meta.remote_url) {
          const fetched = await fetchRemoteMediaWithRelay(meta.remote_url)
          if (fetched.blob && fetched.blob.size > 0) {
            const isVid = (meta.media_type || 'image') === 'video'
            const readyBlob = isVid ? fetched.blob : await ensureTypedImageBlob(fetched.blob)
            const dims = (!isVid && (!meta.width || !meta.height)) ? await imageDimensions(readyBlob) : {}
            const fullRec: StoredImage = {
              ...(meta as unknown as StoredImage),
              ...dims,
              blob: readyBlob,
              bytes: readyBlob.size,
            }
            delete (fullRec as any).has_local_blob
            delete (fullRec as any).has_thumb
            delete (fullRec as any).expired_remote
            await this.putStoredAsset(fullRec)
            rescuedCount += 1
          } else {
            deadIds.add(meta.id)
          }
        }
      }
      const cleanedCount = await this.deleteAssetIds(deadIds)
      return { ...(await this.storageSnapshot()), cleaned_count: cleanedCount, rescued_count: rescuedCount }
    }
    if (action === 'bind_local_dir') {
      if (typeof window === 'undefined' || typeof (window as any).showDirectoryPicker !== 'function') {
        throw new Error('当前浏览器不支持网页直写本地目录，请使用桌面版 Chrome 或 Edge')
      }
      const dirHandle = await (window as any).showDirectoryPicker({
        id: 'klong-studio-autosave',
        mode: 'readwrite',
      })
      await this.db.put('settings', dirHandle, 'local-auto-save-dir-handle')
      return this.storageSnapshot()
    }
    if (action === 'regrant_local_dir') {
      const dirHandle = await this.db.get('settings', 'local-auto-save-dir-handle') as any
      if (!dirHandle || typeof dirHandle.requestPermission !== 'function') {
        throw new Error('尚未绑定本地保存目录')
      }
      const perm = await dirHandle.requestPermission({ mode: 'readwrite' })
      if (perm !== 'granted') throw new Error('未获得文件夹写入授权')
      return this.storageSnapshot()
    }
    if (action === 'unbind_local_dir') {
      await this.db.delete('settings', 'local-auto-save-dir-handle')
      return this.storageSnapshot()
    }
    if (action === 'sync_all_to_local_dir') {
      const dirHandle = await this.db.get('settings', 'local-auto-save-dir-handle') as any
      if (!dirHandle || typeof dirHandle.getFileHandle !== 'function') {
        throw new Error('请先选择要绑定的本地电脑文件夹')
      }
      let perm = typeof dirHandle.queryPermission === 'function'
        ? await dirHandle.queryPermission({ mode: 'readwrite' })
        : 'granted'
      if (perm !== 'granted' && typeof dirHandle.requestPermission === 'function') {
        perm = await dirHandle.requestPermission({ mode: 'readwrite' })
      }
      if (perm !== 'granted') throw new Error('需要授予本地文件夹写入权限')

      const allMeta = (await this.db.getAll('asset_meta') as AssetMeta[])
        .filter((m) => !m.is_reference_only && m.has_local_blob)
      let syncedCount = 0
      let skippedCount = 0
      for (const meta of allMeta) {
        const rec = await this.db.get('images', meta.id) as StoredImage | undefined
        if (!rec?.blob?.size) continue
        const safeName = sanitizeLocalFilename(meta.name, meta.media_type === 'video' ? '.mp4' : '.png')
        try {
          const existingFh = await dirHandle.getFileHandle(safeName, { create: false })
          const existingFile = await existingFh.getFile()
          if (existingFile.size === rec.blob.size) {
            skippedCount += 1
            continue
          }
        } catch {}
        const fh = await dirHandle.getFileHandle(safeName, { create: true })
        const writable = await fh.createWritable()
        await writable.write(rec.blob)
        await writable.close()
        syncedCount += 1
      }
      return { ...(await this.storageSnapshot()), synced_count: syncedCount, skipped_count: skippedCount }
    }
    throw new Error('浏览器作品库不支持该目录操作')
  }

  private async thumbUrl(imageId: string): Promise<string> {
    const existing = this.thumbUrls.get(imageId)
    if (existing) return existing
    const thumbRec = await this.db.get('asset_thumbs', imageId) as StoredThumb | undefined
    if (!thumbRec?.blob?.size) return ''
    const url = URL.createObjectURL(thumbRec.blob)
    this.thumbUrls.set(imageId, url)
    return url
  }

  private async imageUrl(imageId: string, knownMeta?: AssetMeta) {
    const existing = this.objectUrls.get(imageId)
    if (existing) return existing
    if (knownMeta && !knownMeta.has_local_blob) {
      return knownMeta.remote_url || ''
    }
    const image = await this.db.get('images', imageId) as StoredImage | undefined
    if (!image) return knownMeta?.remote_url || ''
    if (!image.blob || !image.blob.size) return image.remote_url || ''
    const readyBlob = image.media_type === 'video' ? image.blob : await ensureTypedImageBlob(image.blob)
    const url = URL.createObjectURL(readyBlob)
    this.objectUrls.set(imageId, url)
    return url
  }

  private async persistReferenceBlobs(blobs: Blob[]): Promise<string[]> {
    if (!blobs.length) return []
    const ids: string[] = []
    const createdAt = nowIso()
    for (let idx = 0; idx < blobs.length; idx += 1) {
      const blob = blobs[idx]
      const buf = await blob.arrayBuffer()
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buf))
      const hex = Array.from(digest.slice(0, 10)).map((b) => b.toString(16).padStart(2, '0')).join('')
      const id = `ref_${hex}`
      const existing = await this.db.get('images', id) as StoredImage | undefined
      if (!existing) {
        const ext = blob.type.includes('webp') ? '.webp' : blob.type.includes('jpeg') ? '.jpg' : '.png'
        await this.putStoredAsset({
          id,
          media_type: 'image',
          is_reference_only: true,
          name: `参考图-${idx + 1}${ext}`,
          bytes: blob.size,
          created_at: createdAt,
          blob,
          prompt: '',
          model: '',
          protocol: '',
          mode: 'reference',
          job_id: '',
        } as StoredImage, { skipThumb: true })
      }
      ids.push(id)
    }
    return ids
  }

  private async hydrateReferences(refIds: unknown): Promise<Array<{ id: string; name: string; url: string }>> {
    if (!Array.isArray(refIds) || !refIds.length) return []
    const out: Array<{ id: string; name: string; url: string }> = []
    for (let i = 0; i < refIds.length; i += 1) {
      const rid = String(refIds[i] || '').trim()
      if (!rid) continue
      const url = await this.imageUrl(rid)
      if (url) out.push({ id: rid, name: `参考图 ${out.length + 1}`, url })
    }
    return out
  }

  private imagePublic(
    meta: AssetMeta,
    url: string,
    thumbUrl = '',
    references: Array<{ id: string; name: string; url: string }> = [],
  ) {
    const { job_id: _jobId, is_reference_only: _refOnly, ...publicImage } = meta
    return {
      ...publicImage,
      media_type: meta.media_type || 'image',
      project_id: meta.project_id || 'default',
      starred: Boolean(meta.starred),
      relative_path: meta.name,
      url,
      thumb_url: thumbUrl || url,
      ...(references.length ? { references, reference_count: references.length } : {}),
    }
  }

  private async galleryRecords(keyword = '', mediaType = 'all', projectId = 'all', starredOnly = false): Promise<AssetMeta[]> {
    if (this.metaMigrationPromise) await this.metaMigrationPromise
    const value = keyword.trim().toLocaleLowerCase()
    const folders = await this.storedProjectFolders()
    const validIds = new Set(folders.map((f) => f.id))
    const metas = await this.db.getAll('asset_meta') as AssetMeta[]
    return metas.filter((image) => {
      if (image.is_reference_only) return false
      const kind = image.media_type || 'image'
      if (mediaType === 'image' && kind !== 'image') return false
      if (mediaType === 'video' && kind !== 'video') return false
      if (starredOnly && !image.starred) return false
      const itemProj = image.project_id && validIds.has(image.project_id) ? image.project_id : 'default'
      if (projectId && projectId !== 'all' && itemProj !== projectId) return false
      return !value || `${image.name} ${image.prompt} ${image.model}`.toLocaleLowerCase().includes(value)
    })
  }

  private async galleryPage(params: URLSearchParams) {
    const offset = Math.max(0, Number(params.get('offset') || 0))
    const limit = Math.min(80, Math.max(1, Number(params.get('limit') || 24)))
    const sort = String(params.get('sort') || 'created_desc')
    const mediaType = String(params.get('media_type') || 'all')
    const projectId = String(params.get('project_id') || 'all')
    const starredOnly = params.get('starred') === '1' || params.get('starred') === 'true'
    const records = await this.galleryRecords(String(params.get('keyword') || ''), mediaType, projectId, starredOnly)
    records.sort((left, right) => {
      let result = 0
      if (sort.startsWith('name_')) result = left.name.localeCompare(right.name, 'zh-CN')
      else if (sort.startsWith('size_')) result = left.bytes - right.bytes
      else result = left.created_at.localeCompare(right.created_at)
      return sort.endsWith('_desc') ? -result : result
    })
    const safeOffset = records.length && offset >= records.length ? Math.floor((records.length - 1) / limit) * limit : offset
    const pageRecords = records.slice(safeOffset, safeOffset + limit)
    const items = await Promise.all(pageRecords.map(async (meta) => {
      const fullUrl = await this.imageUrl(meta.id, meta)
      const tUrl = meta.has_thumb ? await this.thumbUrl(meta.id) : ''
      return this.imagePublic(meta, fullUrl, tUrl || fullUrl, await this.hydrateReferences(meta.reference_ids))
    }))
    return {
      items, total: records.length, offset: safeOffset, limit,
      page: Math.floor(safeOffset / limit) + 1,
      page_count: Math.max(1, Math.ceil(records.length / limit)),
      has_previous: safeOffset > 0,
      has_more: safeOffset + items.length < records.length,
      sort,
      media_type: mediaType,
    }
  }

  private async selectedImages(payload: Record<string, any>) {
    const scope = String(payload.scope || 'ids')
    const mediaType = scope === 'query' ? String(payload.media_type || 'all') : 'all'
    const records = await this.galleryRecords(scope === 'query' ? String(payload.keyword || '') : '', mediaType)
    const ids = new Set(Array.isArray(payload.ids) ? payload.ids.map(String) : [])
    const excluded = new Set(Array.isArray(payload.exclude_ids) ? payload.exclude_ids.map(String) : [])
    const selected = scope === 'query' ? records.filter((image) => !excluded.has(image.id)) : records.filter((image) => ids.has(image.id))
    if (!selected.length) throw new Error('没有选中任何作品')
    if (selected.length > 1000) throw new Error('单次操作最多处理 1000 个作品')
    return selected
  }

  private async uploadGalleryImage(payload: Record<string, any>) {
    const dataUrl = String(payload.data_url || '').trim()
    const isVideo = dataUrl.startsWith('data:video/')
    if (!dataUrl.startsWith('data:image/') && !isVideo) {
      throw new Error('仅支持上传 PNG、JPEG、WebP 图片或 MP4 / WebM / MOV 视频')
    }
    const resp = await fetch(dataUrl)
    const rawBlob = await resp.blob()
    const maxBytes = isVideo ? 64 * 1024 * 1024 : MAX_INPUT_BYTES
    if (!rawBlob.size || rawBlob.size > maxBytes) {
      throw new Error(`上传文件不能为空且不能超过 ${Math.round(maxBytes / 1024 / 1024)} MiB`)
    }
    const blob = isVideo ? rawBlob : await ensureTypedImageBlob(rawBlob)
    const dimensions = isVideo ? {} : await imageDimensions(blob)
    const id = randomId()
    const ext = isVideo
      ? (blob.type.includes('webm') ? '.webm' : blob.type.includes('quicktime') ? '.mov' : '.mp4')
      : (blob.type === 'image/webp' ? '.webp' : blob.type === 'image/jpeg' ? '.jpg' : '.png')
    const rawName = String(payload.name || 'reference').replace(/\.[^.]+$/, '').slice(0, 40) || 'reference'
    const name = `${rawName}-${id.slice(0, 6)}${ext}`
    const createdAt = nowIso()
    const projectId = String(payload.project_id || await this.activeProjectId() || 'default')
    const record: StoredImage = {
      id,
      media_type: isVideo ? 'video' : 'image',
      project_id: projectId,
      starred: false,
      name,
      bytes: blob.size,
      created_at: createdAt,
      blob,
      prompt: '',
      model: '',
      protocol: '',
      mode: 'upload',
      job_id: '',
      ...dimensions,
    }
    const meta = await this.putStoredAsset(record)
    let url = this.objectUrls.get(id)
    if (!url) {
      url = URL.createObjectURL(blob)
      this.objectUrls.set(id, url)
    }
    const tUrl = meta.has_thumb ? await this.thumbUrl(id) : ''
    return {
      id,
      media_type: isVideo ? 'video' : 'image',
      project_id: projectId,
      starred: false,
      name,
      bytes: blob.size,
      has_local_blob: true,
      ...dimensions,
      created_at: createdAt,
      url,
      thumb_url: tUrl || url,
    }
  }

  private async galleryAction(payload: Record<string, any>) {
    if (this.metaMigrationPromise) await this.metaMigrationPromise
    const action = String(payload.action || '')
    if (action === 'star') {
      const images = await this.selectedImages(payload)
      const nextStar = payload.starred === undefined ? !images[0]?.starred : Boolean(payload.starred)
      const tx = this.db.transaction(['asset_meta', 'images'], 'readwrite')
      const metaStore = tx.objectStore('asset_meta')
      const imgStore = tx.objectStore('images')
      for (const meta of images) {
        metaStore.put({ ...meta, starred: nextStar })
        const rec = await imgStore.get(meta.id) as StoredImage | undefined
        if (rec) imgStore.put({ ...rec, starred: nextStar })
      }
      await tx.done
      return { action: 'star', affected: images.length, starred: nextStar }
    }
    if (action === 'move_project') {
      const targetProj = String(payload.project_id || 'default').trim() || 'default'
      const images = await this.selectedImages(payload)
      const tx = this.db.transaction(['asset_meta', 'images'], 'readwrite')
      const metaStore = tx.objectStore('asset_meta')
      const imgStore = tx.objectStore('images')
      for (const meta of images) {
        metaStore.put({ ...meta, project_id: targetProj })
        const rec = await imgStore.get(meta.id) as StoredImage | undefined
        if (rec) imgStore.put({ ...rec, project_id: targetProj })
      }
      await tx.done
      return { action: 'move_project', affected: images.length, project_id: targetProj }
    }
    if (action !== 'delete') throw new Error('不支持的作品库操作')
    const images = await this.selectedImages(payload)
    const deletedIds = new Set(images.map((img) => String(img.id)))
    await this.deleteAssetIds(deletedIds)
    return { action: 'delete', affected: images.length, failed: 0, failures: [] }
  }

  private async failInterruptedJobs() {
    const jobs = await this.db.getAll('jobs') as Array<Record<string, any>>
    const interrupted = jobs.filter((job) => ['queued', 'running'].includes(job.status))
    const resumable: Array<Record<string, any>> = []
    if (interrupted.length) {
      const transaction = this.db.transaction('jobs', 'readwrite')
      for (const job of interrupted) {
        const remoteId = String(job.remote_task_id || '').trim()
        if (remoteId && (job.media_type === 'video' || job.protocol === 'async-tasks')) {
          resumable.push(job)
          continue
        }
        const completedAt = nowIso()
        transaction.store.put({
          ...job,
          status: 'failed',
          updated_at: completedAt,
          completed_at: completedAt,
          error: '页面在同步请求完成前关闭；建议使用异步任务接口以支持刷新续传。',
        })
      }
      await transaction.done
    }
    for (const rJob of resumable) {
      this.activeJobs.add(String(rJob.id))
      void this.resumeRemoteAsyncJob(rJob).finally(() => this.activeJobs.delete(String(rJob.id)))
    }
  }

  private async failInterruptedSessions() {
    const sessions = await this.db.getAll('agent_sessions') as Array<Record<string, any>>
    const staleSessions = sessions.filter((s) => (
      ['running', 'awaiting_approval'].includes(String(s.status || ''))
      || (Array.isArray(s.messages) && s.messages.some((m: any) => m?.status === 'streaming'))
    ))
    if (staleSessions.length) {
      const sessTx = this.db.transaction('agent_sessions', 'readwrite')
      for (const s of staleSessions) {
        s.status = 'idle'
        s.updated_at = nowIso()
        for (const m of Array.isArray(s.messages) ? s.messages : []) {
          if (m?.status === 'streaming') {
            m.status = 'done'
            m.thinking_done = true
            if (!m.content && !(m.jobs?.length)) {
              m.content = '上次对话因页面刷新已中断，可重新发送或继续提问。'
            }
          }
          for (const tc of Array.isArray(m?.tool_calls) ? m.tool_calls : []) {
            if (tc?.status === 'running' || tc?.status === 'awaiting_approval') {
              tc.status = 'error'
              tc.output = tc.output || { error: '页面刷新中断了本次工具调用' }
            }
          }
        }
        sessTx.store.put(s)
      }
      await sessTx.done
    }
  }

  private async hydrateJob(job: Record<string, any>) {
    const result = job.result ? { ...job.result } : job.result
    const jobRefs = await this.hydrateReferences(job.reference_ids)
    if (result?.images) {
      result.images = await Promise.all(result.images.map(async (image: Record<string, any>) => {
        const itemRefs = Array.isArray(image.reference_ids) && image.reference_ids.length
          ? await this.hydrateReferences(image.reference_ids)
          : jobRefs
        return {
          ...image,
          url: image.id ? await this.imageUrl(image.id) : '',
          ...(itemRefs.length ? { references: itemRefs, reference_count: itemRefs.length } : {}),
        }
      }))
    }
    if (result?.videos) {
      result.videos = await Promise.all(result.videos.map(async (video: Record<string, any>) => ({
        ...video,
        url: video.id ? await this.imageUrl(video.id) : '',
      })))
    }
    return {
      ...job,
      result,
      references: jobRefs,
      reference_count: jobRefs.length,
    }
  }

  private summary(job: Record<string, any>) {
    const result = job.result || {}
    const mediaType = job.media_type || result.media_type || (result.videos?.length ? 'video' : 'image')
    const image = result.images?.[0]
    const video = result.videos?.[0]
    const refCount = Array.isArray(job.references)
      ? job.references.length
      : (Array.isArray(job.reference_ids) ? job.reference_ids.length : 0)
    return {
      id: job.id,
      media_type: mediaType,
      project_id: job.project_id || 'default',
      name: job.name,
      status: job.status,
      created_at: job.created_at,
      updated_at: job.updated_at || job.completed_at || job.created_at,
      completed_at: job.completed_at || '',
      model: job.model,
      prompt: String(job.prompt || '').slice(0, 140),
      full_prompt: String(job.prompt || ''),
      connection_id: job.connection_id,
      connection_name: job.connection_name,
      submitted_aspect_ratio: String(job.submitted_aspect_ratio || job.aspect_ratio || ''),
      submitted_image_size: String(job.submitted_image_size || job.image_size || ''),
      reference_count: refCount,
      count: result.requested || job.count,
      concurrency: job.concurrency,
      succeeded: result.succeeded || 0,
      failed: result.failed || 0,
      duration_seconds: result.duration_seconds || 0,
      thumbnail_url: image?.url || '',
      video_url: video?.url || '',
      draft_task_id: String(job.draft_task_id || result.draft_task_id || ''),
      last_frame_url: String(job.last_frame_url || result.last_frame_url || ''),
      error: String(job.error || '').slice(0, 240),
    }
  }

  private async jobHistory(params: URLSearchParams) {
    if (this.jobCleanupPromise) await this.jobCleanupPromise
    const limit = Math.min(100, Math.max(1, Number(params.get('limit') || 50)))
    const mediaType = String(params.get('media_type') || 'all')
    const projectId = String(params.get('project_id') || 'all')
    let jobs = await this.db.getAll('jobs') as Array<Record<string, any>>
    if (mediaType === 'image' || mediaType === 'video') {
      jobs = jobs.filter((j) => (j.media_type || 'image') === mediaType)
    }
    if (projectId && projectId !== 'all') {
      jobs = jobs.filter((j) => (j.project_id || 'default') === projectId)
    }
    jobs.sort((left, right) => String(right.updated_at || right.created_at).localeCompare(String(left.updated_at || left.created_at)))
    const hydrated = await Promise.all(jobs.slice(0, limit).map((job) => this.hydrateJob(job)))
    return { items: hydrated.map((job) => this.summary(job)), total: jobs.length }
  }

  private async getJob(jobId: string) {
    if (this.jobCleanupPromise) await this.jobCleanupPromise
    const job = await this.db.get('jobs', jobId) as Record<string, any> | undefined
    if (!job) throw new Error('任务不存在')
    return this.hydrateJob(job)
  }

  private async deleteJobHistory(jobId: string) {
    const job = await this.db.get('jobs', jobId) as Record<string, any> | undefined
    if (!job) throw new Error('任务不存在')
    if (this.activeJobs.has(jobId) || ['queued', 'running'].includes(String(job.status))) {
      throw new Error('生成中的任务不能删除')
    }
    await this.db.delete('jobs', jobId)
    return { id: jobId, deleted: true, images_preserved: true }
  }

  private async assertPresetConcurrencyAllowed() {
    if (!this.activeJobs.size) return
    for (const activeId of this.activeJobs) {
      const running = await this.db.get('jobs', activeId) as Record<string, any> | undefined
      if (!running || !['queued', 'running'].includes(String(running.status || ''))) continue
      const connId = String(running.connection_id || '')
      if (connId.startsWith('preset-') || running.is_preset) {
        throw new Error('服务端预设连接同时仅限运行 1 个任务（单并发），请等待当前任务完成，或在右上角配置个人密钥解锁多并发并行')
      }
    }
  }

  private async createJob(payload: Record<string, any>): Promise<Record<string, any>> {
    const requestedKind = String(payload.media_type || '').toLowerCase()
    const model = String(payload.model || (requestedKind === 'video' ? 'seedance2.6-flash' : DEFAULT_MODEL)).trim()
    const isVideo = requestedKind === 'video' || classifyModelKind(model) === 'video'
    if (isVideo) return this.createVideoJob(payload, model)

    const taskFlag = String(payload.task || '').trim().toLowerCase()
    const isUpscaleImage = taskFlag === 'upscale'
    const prompt = isUpscaleImage ? '' : String(payload.prompt || '').trim()
    if ((!prompt && !isUpscaleImage) || prompt.length > 100_000) {
      throw new Error('提示词不能为空且不能超过 100,000 个字符')
    }
    const extraBody = parseExtraBodyJson(payload.extra_body)
    const { connection } = await this.resolveConnection(payload.connection_id, model)
    if (connection.is_preset) {
      await this.assertPresetConcurrencyAllowed()
    }
    const rawCount = Number(payload.count || 1)
    const rawConcurrency = Number(payload.concurrency || 1)
    if (!Number.isInteger(rawCount) || rawCount < 1 || rawCount > 100 || !Number.isInteger(rawConcurrency) || rawConcurrency < 1 || rawConcurrency > rawCount) {
      throw new Error('生成数量必须为 1-100，并发数必须在 1 和生成数量之间')
    }
    const count = connection.is_preset ? Math.min(rawCount, 2) : rawCount
    const concurrency = connection.is_preset ? 1 : Math.min(rawConcurrency, count)
    const reqProto = String(payload.protocol || connection.image_protocol || 'auto').trim().toLowerCase()
    const modelProtocol = reqProto === 'openai'
      ? 'openai-images'
      : reqProto === 'gemini'
        ? 'gemini-native'
        : (['auto', 'async-tasks', 'openai-images', 'gemini-native', 'openai-chat', 'openai-responses'].includes(reqProto) ? reqProto : 'auto')
    const quality = String(payload.quality || '')
    const supportedQualities = modelQualityOptions(model)
    if (quality && quality !== 'auto' && supportedQualities.length && !supportedQualities.includes(quality as any)) {
      throw new Error(`${model} 不支持 quality=${quality}`)
    }
    const requestedSize = String(payload.size || '')
    const nativeHint = imageModelProtocol(model)
    const size = isExactImageModel(model) || nativeHint === 'gemini' || modelProtocol === 'gemini-native'
      ? requestedSize
      : isNanoBananaModel(model)
        ? normalizeNanoBananaSize(requestedSize)
        : constrainImageSizeValue(requestedSize)
    const geminiImageConfig = isUpscaleImage
      ? { aspect_ratio: '', image_size: normalizeGeminiImageConfig(payload, size).image_size || '4K' }
      : normalizeGeminiImageConfig(payload, size)
    const continueJobId = String(payload.continue_job_id || '').trim()
    const previousJob = continueJobId ? await this.db.get('jobs', continueJobId) as Record<string, any> | undefined : undefined
    const inputImages = normalizeInputImages(payload)
    const extraRemoteRefs = Array.isArray(payload.reference_images)
      ? payload.reference_images.map((u: unknown) => String(u || '').trim()).filter((u: string) => /^https?:\/\/|^data:image\//i.test(u))
      : []
    const allDirectRefs = [...inputImages, ...extraRemoteRefs].slice(0, MAX_INPUT_IMAGES)
    let inputImageBlobs = await Promise.all(allDirectRefs.map(inputImageBlob))
    let referenceIds: string[] = []
    if (Array.isArray(payload.reference_asset_ids) && payload.reference_asset_ids.length) {
      const fromAssets: Blob[] = []
      for (const aid of payload.reference_asset_ids.slice(0, MAX_INPUT_IMAGES)) {
        const rec = await this.db.get('images', String(aid)) as StoredImage | undefined
        if (!rec || rec.media_type === 'video') continue
        if (rec.blob && rec.blob.size) {
          fromAssets.push(await ensureTypedImageBlob(rec.blob))
          referenceIds.push(rec.id)
        } else if (rec.remote_url) {
          try {
            const fetched = await inputImageBlob(rec.remote_url, fromAssets.length)
            fromAssets.push(fetched)
            referenceIds.push(rec.id)
          } catch {}
        }
      }
      if (inputImageBlobs.length) {
        const persistedExtra = await this.persistReferenceBlobs(inputImageBlobs)
        inputImageBlobs = [...fromAssets, ...inputImageBlobs].slice(0, MAX_INPUT_IMAGES)
        referenceIds = [...referenceIds, ...persistedExtra].slice(0, MAX_INPUT_IMAGES)
      } else {
        inputImageBlobs = fromAssets
      }
    } else if (inputImageBlobs.length) {
      referenceIds = await this.persistReferenceBlobs(inputImageBlobs)
    } else if (previousJob && Array.isArray(previousJob.reference_ids) && previousJob.reference_ids.length) {
      const inheritedBlobs: Blob[] = []
      for (const rid of previousJob.reference_ids) {
        const rec = await this.db.get('images', String(rid)) as StoredImage | undefined
        if (rec?.blob && rec.blob.size) {
          inheritedBlobs.push(rec.blob)
          referenceIds.push(rec.id)
        }
      }
      inputImageBlobs = inheritedBlobs
    }
    const inferredPreset = imageSizePreset(requestedSize || size || 'auto')
    const submittedAspectRatio = String(
      payload.submitted_aspect_ratio
      || payload.aspect_ratio
      || geminiImageConfig.aspect_ratio
      || previousJob?.submitted_aspect_ratio
      || (inferredPreset.ratio !== 'auto' ? inferredPreset.ratio : '')
      || '',
    ).trim()
    const submittedImageSize = String(
      payload.submitted_image_size
      || payload.image_size
      || geminiImageConfig.image_size
      || previousJob?.submitted_image_size
      || (inferredPreset.resolution !== 'auto' ? inferredPreset.resolution : '')
      || '',
    ).trim()
    const normalizedInputDataUrls = inputImages.length
      ? inputImages
      : (inputImageBlobs.length ? await Promise.all(inputImageBlobs.map((b) => this.blobToDataUrl(b))) : [])
    const extraInputVideoDataUrls: string[] = []
    if (Array.isArray(payload.input_videos)) {
      for (const v of payload.input_videos.slice(0, 2)) {
        const s = String(v || '').trim()
        if (s) extraInputVideoDataUrls.push(s)
      }
    } else if (payload.input_video) {
      extraInputVideoDataUrls.push(String(payload.input_video).trim())
    }
    if (Array.isArray(payload.reference_video_asset_ids)) {
      for (const vaid of payload.reference_video_asset_ids.slice(0, 2)) {
        const vRec = await this.db.get('images', String(vaid)) as StoredImage | undefined
        if (vRec?.media_type === 'video' && vRec.blob && vRec.blob.size <= 35 * 1024 * 1024) {
          extraInputVideoDataUrls.push(await this.blobToDataUrl(vRec.blob))
        }
      }
    }
    const normalizedPayload: Record<string, any> = {
      ...payload,
      prompt,
      protocol: modelProtocol,
      size: modelProtocol === 'gemini-native' ? '' : size,
      ...geminiImageConfig,
      submitted_aspect_ratio: isUpscaleImage ? '' : submittedAspectRatio,
      submitted_image_size: submittedImageSize,
      input_images: normalizedInputDataUrls,
      input_image_blobs: inputImageBlobs,
      input_videos: extraInputVideoDataUrls,
      _extra_body: extraBody,
    }
    delete normalizedPayload.input_image
    const { result: previousResult, batches: previousBatches } = continuationState(previousJob)
    const createdAt = nowIso()
    const batch = {
      id: randomId().slice(0, 16),
      status: 'queued',
      created_at: createdAt,
      completed_at: '',
      prompt,
      model,
      size: normalizedPayload.size,
      ...geminiImageConfig,
      submitted_aspect_ratio: submittedAspectRatio,
      submitted_image_size: submittedImageSize,
      reference_ids: referenceIds,
      mode: inputImageBlobs.length ? 'image-to-image' : 'text-to-image',
      protocol: modelProtocol,
      connection_id: connection.id,
      connection_name: connection.name,
      count,
      concurrency,
    }
    const projectId = String(payload.project_id || previousJob?.project_id || await this.activeProjectId() || 'default')
    const job = {
      id: continueJobId || randomId().slice(0, 16),
      media_type: 'image',
      project_id: projectId,
      batch_id: batch.id,
      name: previousJob
        ? deriveSmartJobTitle(prompt, previousJob.name, 'image')
        : deriveSmartJobTitle(prompt, payload.filename, 'image'),
      status: 'queued',
      created_at: previousJob?.created_at || createdAt,
      updated_at: createdAt,
      completed_at: '',
      prompt,
      model,
      connection_id: connection.id,
      connection_name: connection.name,
      is_preset: Boolean(connection.is_preset),
      protocol: modelProtocol,
      mode: batch.mode,
      size: normalizedPayload.size,
      ...geminiImageConfig,
      submitted_aspect_ratio: submittedAspectRatio,
      submitted_image_size: submittedImageSize,
      reference_ids: referenceIds,
      count,
      concurrency,
      progress: [],
      result: mergeGenerationBatch(previousResult, previousBatches, batch, {}, 'queued'),
      error: '',
    }
    await this.db.put('jobs', job)
    this.activeJobs.add(job.id)
    void this.runJob(job.id, normalizedPayload, previousResult, previousBatches, batch).finally(() => this.activeJobs.delete(job.id))
    return this.hydrateJob(job)
  }

  private buildVideoSubmitBody(opts: {
    model: string
    prompt: string
    seconds: number
    resolution: string
    aspectRatio: string
    taskMode: string
    refImages: string[]
    refVideos: string[]
    refAudios: string[]
    lastFrame: string
    drivingAudio?: string
    extraBody?: Record<string, any>
    grokRefMode?: string
    style?: number
    seed?: number | null
    generateAudio?: boolean
    muteVoice?: boolean
    draftTaskId?: string
  }): { body: Record<string, any>; effectiveRes: string; effectiveRatio: string; effectiveMode: string } {
    const spec = videoModelSpec(opts.model)
    const lowerModel = String(opts.model || '').trim().toLowerCase()
    const isSeedance = lowerModel.startsWith('seedance')
    const isKling = lowerModel.startsWith('kling')
    const isHappyWan = lowerModel.startsWith('happywan')
    const isMuse = lowerModel.startsWith('muse')
    const isMiniMax = lowerModel.startsWith('minimax')
    const isUpscale = opts.model === '视频超分' || spec.modes?.[0] === 'upscale'
    const draftTaskId = String(opts.draftTaskId || '').trim()

    if (draftTaskId) {
      if (!isKling || !draftTaskId.startsWith('kd_')) {
        throw new Error('样片一键转 1080P 正片仅支持 Kling 系列且需传入有效的 draft_task_id（以 kd_ 开头）')
      }
      return {
        body: {
          model: opts.model,
          draft_task_id: draftTaskId,
          resolution: '1080p',
          return_last_frame: true,
          ...(opts.extraBody || {}),
        },
        effectiveRes: '1080p',
        effectiveRatio: opts.aspectRatio || '16:9',
        effectiveMode: 'draft-upgrade',
      }
    }

    const refImages = opts.refImages || []
    const refVideos = opts.refVideos || []
    const refAudios = opts.refAudios || []
    const drivingAudio = spec.supports_driving_audio ? String(opts.drivingAudio || '').trim() : ''
    const safeLastFrame = spec.supports_last_frame ? String(opts.lastFrame || '').trim() : ''

    if (isUpscale) {
      if (refVideos.length !== 1 || refImages.length || refAudios.length) {
        throw new Error('视频超分模式请选择或上传 1 段待超分视频（最大 200 MB）')
      }
      return {
        body: { model: opts.model, ...(opts.extraBody || {}) },
        effectiveRes: '2x',
        effectiveRatio: opts.aspectRatio || '16:9',
        effectiveMode: 'upscale',
      }
    }

    const supportedModes = Array.isArray(spec.modes) && spec.modes.length ? spec.modes : ['generate']
    const requestedMode = String(opts.taskMode || 'generate').trim().toLowerCase() || 'generate'
    if (requestedMode !== 'generate' && !supportedModes.includes(requestedMode)) {
      throw new Error(`模型 ${opts.model} 不支持 ${requestedMode} 模式（支持 ${supportedModes.join(' / ')}）`)
    }
    const effTaskMode = supportedModes.includes(requestedMode) ? requestedMode : 'generate'

    const maxImgs = spec.max_reference_images ?? 10
    const maxVids = spec.max_reference_videos ?? 0
    const maxAuds = spec.max_reference_audios ?? 0
    const maxTotal = spec.max_total_references ?? 20

    if (refVideos.length && !spec.supports_reference_videos) {
      throw new Error(`模型 ${opts.model} 当前规格未启用参考视频`)
    }
    if (refAudios.length && !spec.supports_reference_audios) {
      throw new Error(`模型 ${opts.model} 当前规格未启用参考音频`)
    }
    if (maxImgs && refImages.length > maxImgs) {
      throw new Error(`模型 ${opts.model} 最多支持 ${maxImgs} 张参考图片（当前传入 ${refImages.length} 张）`)
    }
    if (maxVids && refVideos.length > maxVids) {
      throw new Error(`模型 ${opts.model} 最多支持 ${maxVids} 段参考视频（当前传入 ${refVideos.length} 段）`)
    }
    if (maxAuds && refAudios.length > maxAuds) {
      throw new Error(`模型 ${opts.model} 最多支持 ${maxAuds} 段参考音频（当前传入 ${refAudios.length} 段）`)
    }
    if ((refImages.length + refVideos.length + refAudios.length) > maxTotal) {
      throw new Error(`模型 ${opts.model} 单次最多支持 ${maxTotal} 个多模态参考素材`)
    }
    if (lowerModel === 'seedance2.5-flash' && refVideos.length > 0) {
      if (refImages.length > 10 || refVideos.length > 5 || refAudios.length > 5 || (refImages.length + refVideos.length + refAudios.length) > 20) {
        throw new Error('seedance2.5-flash 携带参考视频时，最多支持 10 张参考图 + 5 段参考视频 + 5 段参考音频（合计不超过 20 项）')
      }
    }
    if (isHappyWan && refAudios.length > 0 && !refImages.length && !refVideos.length) {
      throw new Error('HappyWan 传入参考音频时，需至少同时附带 1 张参考图或 1 段参考视频')
    }

    let effectiveRes = String(opts.resolution || spec.resolutions?.[0] || '720p').toLowerCase()
    let effectiveRatio = String(opts.aspectRatio || spec.ratios?.[0] || '16:9')

    if ((isSeedance || isHappyWan) && (effTaskMode === 'edit' || effTaskMode === 'extend')) {
      if (safeLastFrame) {
        throw new Error('视频编辑与续拍延长模式不支持同时设置尾帧')
      }
      if (spec.allow_multimodal_in_edit) {
        if (refVideos.length < 1) {
          throw new Error(`模型 ${opts.model} 视频编辑与续拍延长模式至少需要传入 1 段源视频`)
        }
      } else {
        if (refVideos.length !== 1 || refImages.length || refAudios.length) {
          throw new Error(`模型 ${opts.model} 视频编辑与续拍延长模式仅支持传入 1 段源视频，不可混传图片或音频`)
        }
      }
      if (spec.cap_ref_video_res_720p && (effectiveRes === '1080p' || effectiveRes === '4k')) {
        effectiveRes = '720p'
      }
    } else if (isSeedance && refVideos.length && spec.cap_ref_video_res_720p && (effectiveRes === '1080p' || effectiveRes === '4k')) {
      effectiveRes = '720p'
    }

    if (isMuse && effTaskMode === 'extend') {
      if (refVideos.length !== 1 || refImages.length || refAudios.length || safeLastFrame) {
        throw new Error('Muse 续拍延长（extend）模式请传入 1 段续写源视频，不要混传其他素材')
      }
    }

    const isGrok = lowerModel.startsWith('grok-imagine-video')
    const grokRefMode = String(opts.grokRefMode || 'auto').toLowerCase()
    const grokSingleFirst = isGrok && refImages.length === 1 && !safeLastFrame && grokRefMode !== 'reference'
    if (isGrok && effectiveRes === '1080p' && (safeLastFrame || refImages.length > 1 || (refImages.length === 1 && grokRefMode === 'reference'))) {
      effectiveRes = '720p'
    }

    if (spec.requires_auto_ratio_for_last_frame && safeLastFrame) {
      effectiveRatio = 'Auto'
    }

    const cleanPrompt = String(opts.prompt || '').trim()
    if (!cleanPrompt && !grokSingleFirst && !Object.keys(opts.extraBody || {}).length) {
      throw new Error('请输入视频提示词')
    }

    const hasValidSeed = opts.seed !== undefined && opts.seed !== null && Number.isInteger(Number(opts.seed)) && Number(opts.seed) >= 0 && Number(opts.seed) <= 2147483647

    const body: Record<string, any> = {
      model: opts.model,
      ...(cleanPrompt ? { prompt: cleanPrompt } : {}),
      seconds: opts.seconds,
      resolution: effectiveRes,
      aspect_ratio: effectiveRatio,
    }
    const finalize = (mode: string) => {
      if (opts.extraBody && Object.keys(opts.extraBody).length) {
        for (const [k, v] of Object.entries(opts.extraBody)) {
          if (k !== 'model' && v !== undefined) body[k] = v
        }
      }
      return { body, effectiveRes, effectiveRatio, effectiveMode: mode }
    }

    if (isKling) {
      if (effectiveRes === '480p') {
        body.draft = true
      }
      body.generate_audio = opts.generateAudio !== false
      body.return_last_frame = true
      if (safeLastFrame && refImages.length !== 1) {
        throw new Error('Kling 使用尾帧（last_frame）过渡时，必须同时传入 1 张首帧图片')
      }
      if (refImages.length === 1) {
        body.first_frame = refImages[0]
      } else if (refImages.length > 1) {
        body.reference_images = refImages
      }
      if (safeLastFrame) {
        body.last_frame = safeLastFrame
      }
      return finalize((refImages.length || safeLastFrame) ? 'image-to-video' : 'text-to-video')
    }

    if (isMuse) {
      if (opts.muteVoice) body.mute_voice = true
      if (hasValidSeed) body.seed = Number(opts.seed)
      if (effTaskMode === 'extend') {
        body.previous_video = refVideos[0]
        return finalize('extend')
      }
      if (safeLastFrame) {
        if (refVideos.length || refAudios.length || refImages.length !== 1) {
          throw new Error('Muse 首尾帧过渡模式请传入 1 张首帧图片 + 1 张尾帧图片，不要混传参考视频或音频')
        }
        body.first_frame = refImages[0]
        body.last_frame = safeLastFrame
        return finalize('image-to-video')
      }
      if (refImages.length) body.reference_images = refImages
      if (refVideos.length) body.reference_videos = refVideos
      if (refAudios.length) body.reference_audios = refAudios
      const effectiveMode = (refVideos.length || (refImages.length && refAudios.length))
        ? 'reference-to-video'
        : refAudios.length
          ? 'audio-to-video'
          : refImages.length
            ? 'image-to-video'
            : 'text-to-video'
      return finalize(effectiveMode)
    }

    if (isMiniMax) {
      const st = Number(opts.style || 0)
      if (st >= 1 && st <= 4) body.style = st
      if (hasValidSeed) body.seed = Number(opts.seed)
      if (drivingAudio) body.driving_audio = drivingAudio
      if (safeLastFrame) {
        body.last_frame = safeLastFrame
        if (refImages.length >= 1) body.first_frame = refImages[0]
        if (refImages.length > 1) body.reference_images = refImages.slice(1)
      } else if (refImages.length) {
        body.reference_images = refImages
      }
      if (refVideos.length) body.reference_videos = refVideos
      if (refAudios.length) body.reference_audios = refAudios
      const effectiveMode = (refVideos.length || drivingAudio || (refImages.length && refAudios.length))
        ? 'reference-to-video'
        : refAudios.length
          ? 'audio-to-video'
          : (refImages.length || safeLastFrame)
            ? 'image-to-video'
            : 'text-to-video'
      return finalize(effectiveMode)
    }

    if (isGrok) {
      if (safeLastFrame) {
        body.last_frame = safeLastFrame
        if (refImages.length === 1) {
          body.input_reference = refImages[0]
        } else if (refImages.length > 1) {
          body.input_reference = refImages[0]
          body.reference_images = refImages.slice(1)
        }
      } else if (grokSingleFirst) {
        body.input_reference = refImages[0]
      } else if (refImages.length) {
        body.reference_images = refImages
      }
      return finalize((refImages.length || safeLastFrame) ? 'image-to-video' : 'text-to-video')
    }

    if (isSeedance || isHappyWan) {
      if (spec.supports_audio_toggle && opts.generateAudio === false) {
        body.generate_audio = false
      }
      if (spec.supports_seed && hasValidSeed) {
        body.seed = Number(opts.seed)
      }
      if (effTaskMode === 'edit' || effTaskMode === 'extend') {
        body.task_mode = effTaskMode
        body.references = [
          ...refImages.map((source) => ({ type: 'image', role: 'reference', source })),
          ...refVideos.map((source) => ({ type: 'video', role: 'reference', source })),
          ...refAudios.map((source) => ({ type: 'audio', role: 'reference', source })),
        ]
        return finalize(effTaskMode)
      }
      if (safeLastFrame) {
        if (refVideos.length || refAudios.length) {
          throw new Error(`${opts.model} 首尾帧过渡控制不能同时混传参考视频或参考音频`)
        }
        if (refImages.length !== 1) {
          throw new Error(`${opts.model} 使用尾帧（last_frame）过渡控制时，必须同时传入 1 张首帧图片`)
        }
        body.first_frame = refImages[0]
        body.last_frame = safeLastFrame
        return finalize('image-to-video')
      }
      if (isSeedance && (refVideos.length || refAudios.length)) {
        body.references = [
          ...refImages.map((source) => ({ type: 'image', role: 'reference', source })),
          ...refVideos.map((source) => ({ type: 'video', role: 'reference', source })),
          ...refAudios.map((source) => ({ type: 'audio', role: 'reference', source })),
        ]
        return finalize('reference-to-video')
      }
      if (isSeedance && refImages.length) {
        body.reference_images = refImages
        return finalize('image-to-video')
      }
      if (isSeedance) {
        return finalize('text-to-video')
      }
    }

    if (safeLastFrame) {
      body.last_frame = safeLastFrame
      if (refImages.length >= 1) body.first_frame = refImages[0]
      if (refImages.length > 1) body.reference_images = refImages.slice(1)
    }

    const activeModalities = (refImages.length ? 1 : 0) + (refVideos.length ? 1 : 0) + (refAudios.length ? 1 : 0)
    if (activeModalities >= 2) {
      body.references = [
        ...refImages.map((source) => ({ type: 'image', source })),
        ...refVideos.map((source) => ({ type: 'video', source })),
        ...refAudios.map((source) => ({ type: 'audio', source })),
      ]
      return finalize('reference-to-video')
    }
    if (refVideos.length) {
      body.reference_videos = refVideos
      return finalize('reference-to-video')
    }
    if (refAudios.length) {
      body.reference_audios = refAudios
      return finalize('audio-to-video')
    }
    if (refImages.length && !safeLastFrame) {
      body.reference_images = refImages
      return finalize('image-to-video')
    }
    return finalize(safeLastFrame ? 'image-to-video' : 'text-to-video')
  }

  private parseDataUrlBlob(value: string, fallbackPrefix = 'item'): { blob: Blob; filename: string } | null {
    const raw = String(value || '').trim()
    if (raw.startsWith('blob-ref:')) {
      const hit = ephemeralMediaStore.get(raw)
      if (!hit) throw new Error('本地媒体文件句柄已失效，请重新选择文件后提交')
      return { blob: hit.blob, filename: hit.filename || `${fallbackPrefix}.bin` }
    }
    const match = raw.match(/^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)(?:;[^,]*)?;base64,([\s\S]+)$/i)
    if (!match) return null
    const mime = match[1].toLowerCase()
    const bin = atob(match[2].replace(/\s+/g, ''))
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
    let ext = 'bin'
    if (mime.includes('jpeg') || mime.includes('jpg')) ext = 'jpg'
    else if (mime.includes('webp')) ext = 'webp'
    else if (mime.includes('gif')) ext = 'gif'
    else if (mime.startsWith('image/')) ext = 'png'
    else if (mime.includes('quicktime')) ext = 'mov'
    else if (mime.includes('webm')) ext = 'webm'
    else if (mime.startsWith('video/')) ext = 'mp4'
    else if (mime.includes('wav')) ext = 'wav'
    else if (mime.includes('m4a') || mime === 'audio/mp4') ext = 'm4a'
    else if (mime.includes('aac')) ext = 'aac'
    else if (mime.includes('ogg')) ext = 'ogg'
    else if (mime.includes('flac')) ext = 'flac'
    else if (mime.startsWith('audio/')) ext = 'mp3'
    else if (mime.includes('pdf')) ext = 'pdf'
    return {
      blob: new Blob([bytes], { type: mime }),
      filename: `${fallbackPrefix}.${ext}`,
    }
  }

  private async tryBuildVideoMultipartFormData(opts: {
    model: string
    prompt: string
    seconds: number
    effectiveRes: string
    aspectRatio: string
    taskMode: string
    refImages: string[]
    refVideos: string[]
    refAudios: string[]
    lastFrame: string
    drivingAudio?: string
    extraBody?: Record<string, any>
    grokRefMode?: string
    style?: number
    seed?: number | null
    generateAudio?: boolean
    muteVoice?: boolean
    draftTaskId?: string
  }): Promise<FormData | null> {
    if (opts.draftTaskId) return null
    const spec = videoModelSpec(opts.model)
    const lowerModel = String(opts.model || '').trim().toLowerCase()
    const isUpscale = opts.model === '视频超分' || spec.modes?.[0] === 'upscale'

    const allRefs = [
      ...opts.refImages,
      ...opts.refVideos,
      ...opts.refAudios,
      ...(opts.lastFrame ? [opts.lastFrame] : []),
      ...(opts.drivingAudio ? [opts.drivingAudio] : []),
    ]
    const hasBinaryMedia = allRefs.some((v) => {
      const s = String(v || '').trim().toLowerCase()
      return s.startsWith('data:') || s.startsWith('blob-ref:')
    })
    if (!isUpscale && !hasBinaryMedia) return null

    const form = new FormData()
    form.append('model', opts.model)
    const applyExtraFields = () => {
      if (opts.extraBody) {
        for (const [k, v] of Object.entries(opts.extraBody)) {
          if (k !== 'model' && v !== undefined && v !== null && !form.has(k)) {
            form.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
          }
        }
      }
      return form
    }

    const appendMediaItem = async (field: string, val: string, prefix: string, requireBinary = false): Promise<boolean> => {
      const parsed = this.parseDataUrlBlob(val, prefix)
      if (parsed) {
        form.append(field, parsed.blob, parsed.filename)
        return true
      }
      if (/^https?:\/\//i.test(val)) {
        try {
          const ctrl = new AbortController()
          const timer = window.setTimeout(() => ctrl.abort(), requireBinary ? 45000 : 12000)
          const res = await fetch(val, { signal: ctrl.signal, credentials: 'omit' }).finally(() => window.clearTimeout(timer))
          if (res.ok) {
            const b = await res.blob()
            if (b.size > 0) {
              const ext = (b.type.split('/')[1] || 'mp4').split(';')[0].replace(/[^a-z0-9]/gi, '') || 'mp4'
              form.append(field, b, `${prefix}.${ext}`)
              return true
            }
          }
        } catch {}
        if (requireBinary) return false
        form.append(field, val)
        return true
      }
      return false
    }

    if (isUpscale) {
      if (!opts.refVideos.length || !(await appendMediaItem('video', opts.refVideos[0], 'source-video', true))) {
        throw new Error('视频超分需要上传本地视频文件（远程链接因跨域无法直接读取，请先下载视频到本地后再上传超分）')
      }
      return applyExtraFields()
    }

    const isSeedance = lowerModel.startsWith('seedance')
    const isKling = lowerModel.startsWith('kling')
    const isMuse = lowerModel.startsWith('muse')
    const isHappyWan = lowerModel.startsWith('happywan')
    const isMiniMax = lowerModel.startsWith('minimax')
    const isGrok = lowerModel.startsWith('grok-imagine-video')
    const supportedModes = Array.isArray(spec.modes) && spec.modes.length ? spec.modes : ['generate']
    const effTaskMode = supportedModes.includes(opts.taskMode) ? opts.taskMode : 'generate'
    const safeLastFrame = spec.supports_last_frame ? String(opts.lastFrame || '').trim() : ''
    const safeDrivingAudio = spec.supports_driving_audio ? String(opts.drivingAudio || '').trim() : ''
    const grokRefMode = String(opts.grokRefMode || 'auto').toLowerCase()
    const grokSingleFirst = isGrok && opts.refImages.length === 1 && !safeLastFrame && grokRefMode !== 'reference'
    const effectiveRatio = (spec.requires_auto_ratio_for_last_frame && safeLastFrame) ? 'Auto' : opts.aspectRatio
    const hasValidSeed = opts.seed !== undefined && opts.seed !== null && Number.isInteger(Number(opts.seed)) && Number(opts.seed) >= 0 && Number(opts.seed) <= 2147483647

    const cleanPrompt = String(opts.prompt || '').trim()
    if (cleanPrompt) form.append('prompt', cleanPrompt)
    form.append('seconds', String(opts.seconds))
    form.append('resolution', opts.effectiveRes)
    form.append('aspect_ratio', effectiveRatio)

    if ((isSeedance || isHappyWan) && (effTaskMode === 'edit' || effTaskMode === 'extend')) {
      form.append('task_mode', effTaskMode)
    }
    if (spec.supports_audio_toggle && opts.generateAudio === false) {
      form.append('generate_audio', 'false')
    }
    if (spec.supports_seed && hasValidSeed) {
      form.append('seed', String(opts.seed))
    }
    if (isMiniMax) {
      const st = Number(opts.style || 0)
      if (st >= 1 && st <= 4) form.append('style', String(st))
      if (hasValidSeed && !form.has('seed')) form.append('seed', String(opts.seed))
      if (safeDrivingAudio) {
        if (!(await appendMediaItem('driving_audio', safeDrivingAudio, 'driving-audio'))) return null
      }
      if (safeLastFrame) {
        if (!(await appendMediaItem('last_frame', safeLastFrame, 'last-frame'))) return null
        if (opts.refImages.length >= 1) {
          if (!(await appendMediaItem('first_frame', opts.refImages[0], 'first-frame'))) return null
        }
        for (let i = 1; i < opts.refImages.length; i += 1) {
          if (!(await appendMediaItem('reference_images', opts.refImages[i], `ref-image-${i}`))) return null
        }
      } else {
        for (let i = 0; i < opts.refImages.length; i += 1) {
          if (!(await appendMediaItem('reference_images', opts.refImages[i], `ref-image-${i + 1}`))) return null
        }
      }
      for (let i = 0; i < opts.refVideos.length; i += 1) {
        if (!(await appendMediaItem('reference_videos', opts.refVideos[i], `ref-video-${i + 1}`))) return null
      }
      for (let i = 0; i < opts.refAudios.length; i += 1) {
        if (!(await appendMediaItem('reference_audios', opts.refAudios[i], `ref-audio-${i + 1}`))) return null
      }
      return applyExtraFields()
    }

    if (isKling) {
      if (opts.effectiveRes === '480p') form.append('draft', 'true')
      form.append('generate_audio', opts.generateAudio === false ? 'false' : 'true')
      form.append('return_last_frame', 'true')
      if (opts.refImages.length === 1) {
        if (!(await appendMediaItem('first_frame', opts.refImages[0], 'first-frame'))) return null
      } else {
        for (let i = 0; i < opts.refImages.length; i += 1) {
          if (!(await appendMediaItem('reference_images', opts.refImages[i], `ref-image-${i + 1}`))) return null
        }
      }
      if (safeLastFrame) {
        if (!(await appendMediaItem('last_frame', safeLastFrame, 'last-frame'))) return null
      }
      return applyExtraFields()
    }

    if (isMuse) {
      if (opts.muteVoice) form.append('mute_voice', 'true')
      if (hasValidSeed && !form.has('seed')) form.append('seed', String(opts.seed))
      if (effTaskMode === 'extend') {
        if (!(await appendMediaItem('previous_video', opts.refVideos[0], 'previous-video'))) return null
        return applyExtraFields()
      }
      if (safeLastFrame) {
        if (opts.refImages.length === 1) {
          if (!(await appendMediaItem('first_frame', opts.refImages[0], 'first-frame'))) return null
        }
        if (!(await appendMediaItem('last_frame', safeLastFrame, 'last-frame'))) return null
        return applyExtraFields()
      }
      for (let i = 0; i < opts.refImages.length; i += 1) {
        if (!(await appendMediaItem('reference_images', opts.refImages[i], `ref-image-${i + 1}`))) return null
      }
      for (let i = 0; i < opts.refVideos.length; i += 1) {
        if (!(await appendMediaItem('reference_videos', opts.refVideos[i], `ref-video-${i + 1}`))) return null
      }
      for (let i = 0; i < opts.refAudios.length; i += 1) {
        if (!(await appendMediaItem('reference_audios', opts.refAudios[i], `ref-audio-${i + 1}`))) return null
      }
      return applyExtraFields()
    }

    if (isGrok) {
      if (safeLastFrame) {
        if (!(await appendMediaItem('last_frame', safeLastFrame, 'last-frame'))) return null
        if (opts.refImages.length >= 1) {
          if (!(await appendMediaItem('input_reference', opts.refImages[0], 'first-frame'))) return null
        }
        for (let i = 1; i < opts.refImages.length; i += 1) {
          if (!(await appendMediaItem('reference_images', opts.refImages[i], `ref-image-${i}`))) return null
        }
      } else if (grokSingleFirst) {
        if (!(await appendMediaItem('input_reference', opts.refImages[0], 'first-frame'))) return null
      } else {
        for (let i = 0; i < opts.refImages.length; i += 1) {
          if (!(await appendMediaItem('reference_images', opts.refImages[i], `ref-image-${i + 1}`))) return null
        }
      }
      return applyExtraFields()
    }

    if ((isSeedance || isHappyWan) && (effTaskMode === 'edit' || effTaskMode === 'extend')) {
      for (let i = 0; i < opts.refImages.length; i += 1) {
        if (!(await appendMediaItem('reference_images', opts.refImages[i], `ref-image-${i + 1}`))) return null
      }
      for (let i = 0; i < opts.refVideos.length; i += 1) {
        if (!(await appendMediaItem('reference_videos', opts.refVideos[i], `source-video-${i + 1}`))) return null
      }
      for (let i = 0; i < opts.refAudios.length; i += 1) {
        if (!(await appendMediaItem('reference_audios', opts.refAudios[i], `ref-audio-${i + 1}`))) return null
      }
      return applyExtraFields()
    }

    if ((isSeedance || isHappyWan) && safeLastFrame) {
      if (!(await appendMediaItem('last_frame', safeLastFrame, 'last-frame'))) return null
      if (opts.refImages.length === 1) {
        if (!(await appendMediaItem('first_frame', opts.refImages[0], 'first-frame'))) return null
      }
      return applyExtraFields()
    }

    if ((lowerModel.startsWith('veo-') || lowerModel.includes('gemini-omni')) && opts.refImages.length === 1 && !opts.refVideos.length && !opts.refAudios.length && !safeLastFrame) {
      if (!(await appendMediaItem('input_reference', opts.refImages[0], 'start-frame'))) return null
      return applyExtraFields()
    }

    if (safeLastFrame) {
      if (!(await appendMediaItem('last_frame', safeLastFrame, 'last-frame'))) return null
      if (opts.refImages.length >= 1) {
        if (!(await appendMediaItem('first_frame', opts.refImages[0], 'first-frame'))) return null
      }
      for (let i = 1; i < opts.refImages.length; i += 1) {
        if (!(await appendMediaItem('reference_images', opts.refImages[i], `ref-image-${i}`))) return null
      }
    } else {
      for (let i = 0; i < opts.refImages.length; i += 1) {
        if (!(await appendMediaItem('reference_images', opts.refImages[i], `ref-image-${i + 1}`))) return null
      }
    }
    for (let i = 0; i < opts.refVideos.length; i += 1) {
      if (!(await appendMediaItem('reference_videos', opts.refVideos[i], `ref-video-${i + 1}`))) return null
    }
    for (let i = 0; i < opts.refAudios.length; i += 1) {
      if (!(await appendMediaItem('reference_audios', opts.refAudios[i], `ref-audio-${i + 1}`))) return null
    }
    return applyExtraFields()
  }

  private async createVideoJob(payload: Record<string, any>, model: string) {
    const spec = videoModelSpec(model)
    const prompt = String(payload.prompt || '').trim()
    const resumeTaskId = String(payload.resume_task_id || '').trim()
    if (resumeTaskId) {
      const resolved = await this.resolveConnection(payload.connection_id, model)
      const projectId = String(payload.project_id || await this.activeProjectId() || 'default')
      const createdAt = nowIso()
      const resumedJob: Record<string, any> = {
        id: randomId().slice(0, 16),
        media_type: 'video',
        project_id: projectId,
        name: deriveSmartJobTitle(prompt, payload.filename, 'video'),
        status: 'running',
        created_at: createdAt,
        updated_at: createdAt,
        started_at: createdAt,
        completed_at: '',
        prompt,
        model,
        connection_id: resolved.connection.id,
        connection_name: resolved.connection.name,
        is_preset: Boolean(resolved.connection.is_preset),
        protocol: resolved.connection.video_protocol === 'gemini-predict' || resumeTaskId.includes('operations/') ? 'gemini-predict' : 'openai-videos',
        mode: 'resume',
        aspect_ratio: String(payload.aspect_ratio || '16:9'),
        resolution: String(payload.resolution || '720p'),
        seconds: Number(payload.seconds || spec.default_seconds || 5),
        remote_task_id: resumeTaskId,
        count: 1,
        concurrency: 1,
        progress: [`[resuming] task_id=${resumeTaskId}`],
        result: { media_type: 'video', model, requested: 1, succeeded: 0, failed: 0, videos: [], images: [], failures: [] },
        error: '',
      }
      await this.db.put('jobs', resumedJob)
      this.activeJobs.add(resumedJob.id)
      void this.resumeRemoteAsyncJob(resumedJob).finally(() => this.activeJobs.delete(resumedJob.id))
      return resumedJob
    }

    const extraBody = parseExtraBodyJson(payload.extra_body)
    let lastFrame = String(payload.last_frame || '').trim()
    const drivingAudio = String(payload.driving_audio || '').trim()
    const internalBlobRefs: string[] = []
    if (drivingAudio.startsWith('blob-ref:')) internalBlobRefs.push(drivingAudio)
    if (!lastFrame && payload.last_frame_asset_id) {
      const lfAsset = await this.db.get('images', String(payload.last_frame_asset_id)) as StoredImage | undefined
      if (lfAsset?.blob) {
        lastFrame = registerEphemeralMediaBlob(lfAsset.blob, lfAsset.name || 'last-frame.png')
        internalBlobRefs.push(lastFrame)
      } else if (lfAsset?.remote_url) {
        lastFrame = lfAsset.remote_url
      }
    }
    const refs: string[] = []
    if (Array.isArray(payload.ordered_reference_images) && payload.ordered_reference_images.length) {
      for (const entry of payload.ordered_reference_images) {
        if (!plainRecord(entry)) continue
        const kindTag = String(entry.kind || '').toLowerCase()
        const rawVal = String(entry.value || '').trim()
        if (!rawVal) continue
        if (kindTag === 'asset') {
          const asset = await this.db.get('images', rawVal) as StoredImage | undefined
          if (!asset || asset.media_type === 'video') continue
          if (asset.blob) {
            const refToken = registerEphemeralMediaBlob(asset.blob, asset.name || 'ref-image.png')
            internalBlobRefs.push(refToken)
            refs.push(refToken)
          } else if (asset.remote_url) {
            refs.push(asset.remote_url)
          }
        } else {
          refs.push(rawVal)
        }
      }
    } else {
      if (Array.isArray(payload.reference_images)) {
        refs.push(...payload.reference_images.map(String).filter(Boolean))
      }
      if (Array.isArray(payload.reference_asset_ids)) {
        for (const id of payload.reference_asset_ids) {
          const asset = await this.db.get('images', String(id)) as StoredImage | undefined
          if (!asset || asset.media_type === 'video') continue
          if (asset.blob) {
            const refToken = registerEphemeralMediaBlob(asset.blob, asset.name || 'ref-image.png')
            internalBlobRefs.push(refToken)
            refs.push(refToken)
          } else if (asset.remote_url) {
            refs.push(asset.remote_url)
          }
        }
      }
    }

    const refVideos: string[] = []
    if (Array.isArray(payload.ordered_reference_videos) && payload.ordered_reference_videos.length) {
      for (const entry of payload.ordered_reference_videos) {
        if (!plainRecord(entry)) continue
        const kindTag = String(entry.kind || '').toLowerCase()
        const rawVal = String(entry.value || '').trim()
        if (!rawVal) continue
        if (kindTag === 'asset') {
          const asset = await this.db.get('images', rawVal) as StoredImage | undefined
          if (!asset || asset.media_type !== 'video') continue
          if (asset.blob) {
            const vidToken = registerEphemeralMediaBlob(asset.blob, asset.name || 'ref-video.mp4')
            internalBlobRefs.push(vidToken)
            refVideos.push(vidToken)
          } else if (asset.remote_url) {
            refVideos.push(asset.remote_url)
          }
        } else {
          refVideos.push(rawVal)
        }
      }
    } else {
      if (Array.isArray(payload.reference_videos)) {
        refVideos.push(...payload.reference_videos.map(String).filter(Boolean))
      }
      if (Array.isArray(payload.reference_video_asset_ids)) {
        for (const id of payload.reference_video_asset_ids) {
          const asset = await this.db.get('images', String(id)) as StoredImage | undefined
          if (!asset || asset.media_type !== 'video') continue
          if (asset.blob) {
            const vidToken = registerEphemeralMediaBlob(asset.blob, asset.name || 'ref-video.mp4')
            internalBlobRefs.push(vidToken)
            refVideos.push(vidToken)
          } else if (asset.remote_url) {
            refVideos.push(asset.remote_url)
          }
        }
      }
    }
    const refAudios: string[] = Array.isArray(payload.reference_audios) ? payload.reference_audios.map(String).filter(Boolean) : []
    const grokRefMode = String(payload.grok_ref_mode || 'auto').toLowerCase()
    const rawSecNum = Number(payload.seconds ?? spec.default_seconds ?? 5)
    const seconds = (rawSecNum === -1 && spec.supports_auto_seconds)
      ? -1
      : Math.max(spec.min_seconds || 1, Math.min(spec.max_seconds || 30, rawSecNum || spec.default_seconds || 5))
    const rawRes = String(payload.resolution || spec.resolutions?.[0] || '720p').toLowerCase()
    const allowedRes = (spec.resolutions || ['720p']).map((r) => r.toLowerCase())
    const normalizedRes = allowedRes.includes(rawRes)
      ? rawRes
      : (rawRes === '720p' && allowedRes.includes('768p')
          ? '768p'
          : (allowedRes.includes('720p') ? '720p' : allowedRes[0]))
    const allowedRatios = spec.ratios || ['16:9']
    const rawRatio = String(payload.aspect_ratio || allowedRatios[0] || '16:9')
    const aspectRatio = allowedRatios.includes(rawRatio) ? rawRatio : allowedRatios[0]
    const supportedModes = Array.isArray(spec.modes) && spec.modes.length ? spec.modes : ['generate']
    const rawTaskMode = String(payload.task_mode || (supportedModes[0] === 'upscale' ? 'upscale' : 'generate')).toLowerCase()
    const taskMode = supportedModes.includes(rawTaskMode) ? rawTaskMode : (supportedModes[0] || 'generate')
    const h3Style = Number(payload.style || 0)
    const generateAudio = payload.generate_audio === undefined ? true : Boolean(payload.generate_audio)
    const muteVoice = Boolean(payload.mute_voice)
    const draftTaskId = String(payload.draft_task_id || '').trim()
    const rawSeed = payload.seed
    const parsedSeed = (rawSeed !== undefined && rawSeed !== null && String(rawSeed).trim() !== '')
      ? Number(rawSeed)
      : null
    const seedVal = (parsedSeed !== null && Number.isInteger(parsedSeed) && parsedSeed >= 0 && parsedSeed <= 2147483647)
      ? parsedSeed
      : null

    let built: { body: Record<string, any>; effectiveRes: string; effectiveRatio: string; effectiveMode: string }
    let connection: StoredConnection
    let apiKey: string
    try {
      built = this.buildVideoSubmitBody({
        model,
        prompt,
        seconds,
        resolution: normalizedRes,
        aspectRatio,
        taskMode,
        refImages: refs,
        refVideos,
        refAudios,
        lastFrame,
        drivingAudio,
        extraBody,
        grokRefMode,
        style: h3Style,
        seed: seedVal,
        generateAudio,
        muteVoice,
        draftTaskId,
      })
      const resolved = await this.resolveConnection(payload.connection_id, model)
      connection = resolved.connection
      apiKey = resolved.apiKey
      if (connection.is_preset) {
        await this.assertPresetConcurrencyAllowed()
      }
    } catch (err) {
      releaseEphemeralMediaRefs(internalBlobRefs)
      throw err
    }

    const reqVidProto = String(payload.protocol || connection.video_protocol || 'auto').toLowerCase()
    const lowerBase = String(connection.base_url || '').toLowerCase()
    const effectiveVideoProto = reqVidProto === 'gemini-predict'
      || (reqVidProto === 'auto' && !isPresetProxyUrl(connection.base_url) && lowerBase.includes('googleapis.com'))
      ? 'gemini-predict'
      : 'openai-videos'

    const projectId = String(payload.project_id || await this.activeProjectId() || 'default')
    const createdAt = nowIso()
    const fallbackJobTitle = draftTaskId
      ? '可灵 1080P 正片转正'
      : (built.effectiveMode === 'upscale' ? '2× 视频超分' : payload.filename)
    const job: Record<string, any> = {
      id: randomId().slice(0, 16),
      media_type: 'video',
      project_id: projectId,
      name: deriveSmartJobTitle(prompt, fallbackJobTitle, 'video'),
      status: 'queued',
      created_at: createdAt,
      updated_at: createdAt,
      completed_at: '',
      prompt,
      model,
      connection_id: connection.id,
      connection_name: connection.name,
      is_preset: Boolean(connection.is_preset),
      protocol: effectiveVideoProto,
      mode: built.effectiveMode,
      task_mode: taskMode,
      aspect_ratio: built.effectiveRatio,
      resolution: built.effectiveRes,
      seconds,
      ...(h3Style >= 1 && h3Style <= 4 ? { style: h3Style } : {}),
      ...(seedVal !== null ? { seed: seedVal } : {}),
      ...(spec.supports_audio_toggle ? { generate_audio: generateAudio } : {}),
      ...(spec.supports_mute_voice && muteVoice ? { mute_voice: true } : {}),
      ...(draftTaskId ? { upgraded_from_draft_id: draftTaskId } : {}),
      count: 1,
      concurrency: 1,
      progress: [],
      result: { media_type: 'video', model, requested: 1, succeeded: 0, failed: 0, videos: [], images: [], failures: [] },
      error: '',
    }
    await this.db.put('jobs', job)
    this.activeJobs.add(job.id)
    const multipartCandidate = {
      model,
      prompt,
      seconds,
      effectiveRes: built.effectiveRes,
      aspectRatio: built.effectiveRatio,
      taskMode,
      refImages: refs,
      refVideos,
      refAudios,
      lastFrame,
      drivingAudio,
      extraBody,
      grokRefMode,
      style: h3Style,
      seed: seedVal,
      generateAudio,
      muteVoice,
      draftTaskId,
    }
    void this.runVideoJob(job.id, connection, apiKey, built.body, multipartCandidate).finally(() => this.activeJobs.delete(job.id))
    return job
  }

  private async resumeRemoteAsyncJob(jobRecord: Record<string, any>) {
    const jobId = String(jobRecord.id || '')
    const taskId = String(jobRecord.remote_task_id || '').trim()
    if (!jobId || !taskId) return
    const started = performance.now()
    try {
      const { connection, apiKey } = await this.resolveConnection(jobRecord.connection_id, jobRecord.model)
      if (jobRecord.media_type === 'video') {
        await this.pollAndFinalizeVideoTask(jobId, connection, apiKey, taskId, null, started, jobRecord.protocol === 'gemini-predict' || taskId.includes('operations/'))
        return
      }
      const controller = new AbortController()
      const timer = window.setTimeout(() => controller.abort(), 600_000)
      try {
        const items = await this.pollAsyncImageTask(jobId, connection, apiKey, taskId, controller.signal)
        const latestJob = await this.db.get('jobs', jobId) as Record<string, any> | undefined
        if (!latestJob) return
        const { result: previousResult, batches: previousBatches } = continuationState(undefined)
        const batch = latestJob.result?.current_batch || {
          id: latestJob.batch_id || randomId().slice(0, 16),
          status: 'running',
          created_at: latestJob.created_at,
          prompt: latestJob.prompt,
          model: latestJob.model,
          size: latestJob.size || '',
          submitted_aspect_ratio: latestJob.submitted_aspect_ratio || latestJob.aspect_ratio || '',
          submitted_image_size: latestJob.submitted_image_size || latestJob.image_size || '',
          reference_ids: latestJob.reference_ids || [],
          mode: latestJob.mode || 'text-to-image',
          protocol: 'async-tasks',
          connection_id: connection.id,
          connection_name: connection.name,
          count: Math.max(1, items.length),
          concurrency: 1,
        }
        const savedImages: Array<Record<string, any>> = []
        const duration = Math.round((performance.now() - started) / 100) / 10
        for (let i = 0; i < items.length; i += 1) {
          const item = items[i]
          const dimensions = await imageDimensions(item.blob)
          const ext = item.blob.type.includes('gif')
            ? 'gif'
            : item.blob.type.includes('svg')
              ? 'svg'
              : item.blob.type.includes('jpeg')
                ? 'jpg'
                : item.blob.type.includes('webp')
                  ? 'webp'
                  : 'png'
          const name = items.length === 1
            ? `resumed-${String(batch.id).slice(0, 8)}.${ext}`
            : `resumed-${String(batch.id).slice(0, 8)}-${String(i + 1).padStart(2, '0')}.${ext}`
          const imageId = randomId()
          const stored: StoredImage = {
            id: imageId,
            media_type: 'image',
            project_id: latestJob.project_id || 'default',
            starred: false,
            name,
            bytes: item.blob.size,
            created_at: nowIso(),
            blob: item.blob,
            prompt: latestJob.prompt,
            model: latestJob.model,
            protocol: 'async-tasks',
            mode: latestJob.mode || 'text-to-image',
            remote_url: item.remoteUrl || '',
            connection_id: connection.id,
            connection_name: connection.name,
            ...(Array.isArray(batch.reference_ids) && batch.reference_ids.length ? { reference_ids: batch.reference_ids } : {}),
            ...(batch.submitted_aspect_ratio ? { submitted_aspect_ratio: batch.submitted_aspect_ratio, aspect_ratio: batch.submitted_aspect_ratio } : {}),
            ...(batch.submitted_image_size ? { submitted_image_size: batch.submitted_image_size } : {}),
            ...dimensions,
            duration_seconds: duration,
            job_id: jobId,
            batch_id: batch.id,
            size: batch.size,
          }
          await this.putStoredAsset(stored, { mirrorToLocalDir: true })
          savedImages.push({
            index: i + 1,
            status: 'success',
            duration_seconds: duration,
            attempts: 1,
            bytes: stored.bytes,
            width: stored.width,
            height: stored.height,
            remote_url: item.remoteUrl || '',
            output: name,
            id: imageId,
            created_at: stored.created_at,
          })
        }
        const completedAt = nowIso()
        latestJob.status = 'completed'
        latestJob.updated_at = completedAt
        latestJob.completed_at = completedAt
        latestJob.count = Math.max(Number(latestJob.count) || 1, savedImages.length)
        latestJob.result = mergeGenerationBatch(
          previousResult,
          previousBatches,
          { ...batch, status: 'completed', completed_at: completedAt, count: latestJob.count },
          this.batchResult(latestJob, savedImages, [], started),
          'completed',
        )
        await this.db.put('jobs', latestJob)
      } finally {
        window.clearTimeout(timer)
      }
    } catch (err: any) {
      const failedJob = await this.db.get('jobs', jobId) as Record<string, any> | undefined
      if (!failedJob) return
      const completedAt = nowIso()
      failedJob.status = 'failed'
      failedJob.updated_at = completedAt
      failedJob.completed_at = completedAt
      failedJob.error = String(err?.message || err).slice(0, 800)
      await this.db.put('jobs', failedJob)
    }
  }

  private async pollAndFinalizeVideoTask(
    jobId: string,
    connection: StoredConnection,
    apiKey: string,
    taskId: string,
    initialState: any,
    started: number,
    isGeminiPredict = false,
  ) {
    let state = initialState
    let pollErrors = 0
    for (let step = 0; step < 220; step += 1) {
      if (state) {
        if (isGeminiPredict) {
          if (state.error) {
            throw new Error(String(state.error?.message || JSON.stringify(state.error)))
          }
          if (state.done === true) break
        } else {
          const museSt = String(state?.muse_status || '').trim().toLowerCase()
          if (museSt === 'unknown' || museSt === 'needs_review') {
            throw new Error(`视频任务状态待确认 (status=${museSt}, task_id=${taskId})，上游仍在核实中，请勿盲目重复提交`)
          }
          const st = String(state?.status || state?.state || '').toLowerCase()
          if (['completed', 'succeeded', 'success', 'done', 'finished'].includes(st)) break
          if (['failed', 'error', 'cancelled', 'canceled', 'expired', 'rejected'].includes(st)) {
            throw new Error(String(state?.error?.message || state?.error || state?.fail_reason || `视频生成失败 (${st})`))
          }
        }
      }
      if (state !== null || step > 0) {
        await new Promise((r) => window.setTimeout(r, 4000))
      }
      try {
        const pollPath = isGeminiPredict
          ? (taskId.startsWith('/v1beta/') ? taskId : `/v1beta/${taskId.replace(/^\/+/, '')}`)
          : `/v1/videos/${encodeURIComponent(taskId)}`
        const pollHeaders = isGeminiPredict
          ? geminiAuthHeaders(connection.base_url, apiKey, { Accept: 'application/json' })
          : authHeaders(connection.base_url, apiKey, { Accept: 'application/json' })
        const pollRes = await fetch(apiUrl(connection.base_url, pollPath), {
          headers: pollHeaders,
          credentials: authCredentials(connection.base_url),
        })
        if (!pollRes.ok) {
          if (pollRes.status === 429 || pollRes.status >= 500) {
            pollErrors += 1
            if (pollErrors < 10) continue
          }
          throw await responseError(pollRes)
        }
        state = await pollRes.json()
        pollErrors = 0
      } catch (pollErr: any) {
        if (pollErr instanceof TypeError || String(pollErr?.message || '').includes('fetch')) {
          pollErrors += 1
          if (pollErrors < 10) continue
        }
        throw pollErr
      }
      const cur = await this.db.get('jobs', jobId) as Record<string, any>
      if (cur) {
        const pct = typeof state?.progress === 'number' ? ` progress=${state.progress}%` : ''
        const statusStr = isGeminiPredict ? (state?.done ? 'done' : 'running') : (state?.status || 'running')
        cur.progress = [...(cur.progress || []).slice(-40), `[polling] task_id=${taskId} status=${statusStr}${pct}`]
        cur.updated_at = nowIso()
        await this.db.put('jobs', cur)
      }
    }

    const job = await this.db.get('jobs', jobId) as Record<string, any>
    const b64Video = state?.response?.videos?.[0]?.bytesBase64Encoded
      || state?.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.bytesBase64Encoded
      || ''
    const directUrl = httpUrl(
      state?.video_url
      || state?.url
      || state?.jm_video_url
      || state?.download_url
      || state?.content_url
      || state?.output?.video_url
      || state?.output?.url
      || state?.data?.[0]?.url
      || state?.data?.[0]?.video_url
      || state?.steps?.[0]?.content?.[0]?.uri
      || state?.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri
      || state?.response?.videos?.[0]?.uri,
    )
    const draftTaskId = String(state?.draft_task_id || state?.draft?.draft_task_id || '').trim()
    const draftUpgradeExpiresAt = String(state?.draft?.upgrade_expires_at || '').trim()
    const lastFrameUrl = httpUrl(state?.last_frame_url)
    const actualSeconds = Math.round(Number(state?.duration_seconds || state?.usage?.seconds || state?.seconds || (job.seconds > 0 ? job.seconds : 5))) || 5

    let blob: Blob
    if (typeof b64Video === 'string' && b64Video.length > 64) {
      const cleaned = b64Video.replace(/\s+/g, '')
      const bin = atob(cleaned)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
      blob = new Blob([bytes], { type: 'video/mp4' })
    } else {
      const contentEndpoint = isGeminiPredict
        ? directUrl
        : apiUrl(connection.base_url, `/v1/videos/${encodeURIComponent(taskId)}/content`)
      if (!directUrl && !contentEndpoint) throw new Error('视频接口未返回可下载的视频地址')
      const presetMode = isPresetProxyUrl(connection.base_url)
      let baseHost = ''
      let directHost = ''
      try { if (!presetMode) baseHost = new URL(connection.base_url).host.toLowerCase() } catch {}
      try { if (directUrl) directHost = new URL(directUrl).host.toLowerCase() } catch {}
      const directNeedsAuth = Boolean(directUrl && ((baseHost && directHost === baseHost) || directUrl.includes('/v1/videos/') || directUrl.includes('googleapis.com')))
      const dlAuthHeaders = isGeminiPredict ? geminiAuthHeaders(connection.base_url, apiKey) : authHeaders(connection.base_url, apiKey)
      let dlRes: Response | null = null
      if (presetMode && (!directUrl || directNeedsAuth)) {
        dlRes = await fetch(contentEndpoint, { headers: dlAuthHeaders, credentials: 'same-origin' })
      } else {
        try {
          dlRes = await fetch(
            directUrl || contentEndpoint,
            {
              headers: (!directUrl || directNeedsAuth) ? dlAuthHeaders : {},
              credentials: (!directUrl || directNeedsAuth) ? authCredentials(connection.base_url) : 'omit',
            },
          )
        } catch {
          dlRes = null
        }
        if ((!dlRes || !dlRes.ok) && contentEndpoint && directUrl && directUrl !== contentEndpoint) {
          try {
            dlRes = await fetch(contentEndpoint, { headers: dlAuthHeaders, credentials: authCredentials(connection.base_url) })
          } catch {
            dlRes = null
          }
        }
      }
      if ((!dlRes || !dlRes.ok) && directUrl && /^https:\/\//i.test(directUrl)) {
        const relayed = await fetchRemoteMediaWithRelay(directUrl)
        if (relayed.blob && relayed.blob.size > 0) {
          blob = relayed.blob
        } else {
          if (!dlRes) throw new Error('下载完成视频失败，请检查网络连接后重试')
          throw await responseError(dlRes)
        }
      } else {
        if (!dlRes) throw new Error('下载完成视频失败，请检查网络连接后重试')
        if (!dlRes.ok) throw await responseError(dlRes)
        blob = await dlRes.blob()
      }
    }

    const duration = Math.round((performance.now() - started) / 100) / 10
    const videoId = randomId()
    const name = `${job.name || 'video'}-${jobId.slice(0, 6)}.mp4`
    const stored: StoredImage = {
      id: videoId,
      media_type: 'video',
      project_id: job.project_id || 'default',
      starred: false,
      name,
      bytes: blob.size,
      created_at: nowIso(),
      blob,
      prompt: job.prompt,
      model: job.model,
      protocol: isGeminiPredict ? 'gemini-predict' : 'openai-videos',
      mode: job.mode,
      remote_url: directUrl,
      resolution: job.resolution,
      aspect_ratio: job.aspect_ratio,
      seconds: actualSeconds,
      ...(draftTaskId ? { draft_task_id: draftTaskId } : {}),
      ...(draftUpgradeExpiresAt ? { draft_upgrade_expires_at: draftUpgradeExpiresAt } : {}),
      ...(lastFrameUrl ? { last_frame_url: lastFrameUrl } : {}),
      connection_id: connection.id,
      connection_name: connection.name,
      duration_seconds: duration,
      job_id: jobId,
    }
    await this.putStoredAsset(stored, { mirrorToLocalDir: true })
    const done = await this.db.get('jobs', jobId) as Record<string, any>
    done.status = 'completed'
    done.completed_at = nowIso()
    done.updated_at = done.completed_at
    done.seconds = actualSeconds
    if (draftTaskId) done.draft_task_id = draftTaskId
    if (draftUpgradeExpiresAt) done.draft_upgrade_expires_at = draftUpgradeExpiresAt
    if (lastFrameUrl) done.last_frame_url = lastFrameUrl
    done.result = {
      media_type: 'video',
      model: job.model,
      requested: 1,
      succeeded: 1,
      failed: 0,
      duration_seconds: duration,
      ...(draftTaskId ? { draft_task_id: draftTaskId } : {}),
      ...(draftUpgradeExpiresAt ? { draft_upgrade_expires_at: draftUpgradeExpiresAt } : {}),
      ...(lastFrameUrl ? { last_frame_url: lastFrameUrl } : {}),
      videos: [{
        index: 1,
        id: videoId,
        bytes: blob.size,
        seconds: actualSeconds,
        resolution: job.resolution,
        duration_seconds: duration,
        remote_url: directUrl,
        ...(draftTaskId ? { draft_task_id: draftTaskId } : {}),
        ...(lastFrameUrl ? { last_frame_url: lastFrameUrl } : {}),
      }],
      images: [],
      failures: [],
    }
    await this.db.put('jobs', done)
  }

  private async runVideoJob(
    jobId: string,
    connection: StoredConnection,
    apiKey: string,
    submitBody: Record<string, any>,
    multipartOpts?: {
      model: string
      prompt: string
      seconds: number
      effectiveRes: string
      aspectRatio: string
      taskMode: string
      refImages: string[]
      refVideos: string[]
      refAudios: string[]
      lastFrame: string
      drivingAudio?: string
      extraBody?: Record<string, any>
      grokRefMode?: string
      style?: number
      seed?: number | null
      generateAudio?: boolean
      muteVoice?: boolean
      draftTaskId?: string
    },
  ) {
    const started = performance.now()
    const job = await this.db.get('jobs', jobId) as Record<string, any>
    job.status = 'running'
    job.started_at = nowIso()
    await this.db.put('jobs', job)
    const isGeminiPredict = job.protocol === 'gemini-predict'
    try {
      let submitRes: Response
      try {
        if (isGeminiPredict) {
          const instance: Record<string, any> = {}
          if (submitBody.prompt) instance.prompt = submitBody.prompt
          const firstRef = multipartOpts?.refImages?.[0] || ''
          if (firstRef) {
            const parsed = this.parseDataUrlBlob(firstRef, 'start-frame')
            if (parsed) {
              const durl = await this.blobToDataUrl(parsed.blob)
              const [hdr, b64] = durl.split(',', 2)
              instance.image = {
                bytesBase64Encoded: b64,
                mimeType: hdr.match(/^data:([^;]+)/)?.[1] || 'image/png',
              }
            }
          }
          const parameters: Record<string, any> = {
            ...(submitBody.aspect_ratio && submitBody.aspect_ratio !== 'Auto' ? { aspectRatio: submitBody.aspect_ratio } : {}),
            ...(Number(submitBody.seconds) > 0 ? { durationSeconds: Number(submitBody.seconds) } : {}),
            ...(submitBody.resolution ? { resolution: submitBody.resolution } : {}),
            ...(multipartOpts?.extraBody || {}),
          }
          submitRes = await fetch(apiUrl(connection.base_url, `/v1beta/models/${encodeURIComponent(job.model)}:predictLongRunning`), {
            method: 'POST',
            headers: geminiAuthHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json' }),
            body: JSON.stringify({ instances: [instance], parameters }),
            credentials: authCredentials(connection.base_url),
          })
        } else {
          const formBody = multipartOpts ? await this.tryBuildVideoMultipartFormData(multipartOpts) : null
          submitRes = await fetch(apiUrl(connection.base_url, '/v1/videos'), {
            method: 'POST',
            headers: formBody
              ? authHeaders(connection.base_url, apiKey)
              : authHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json' }),
            body: formBody || JSON.stringify(submitBody),
            credentials: authCredentials(connection.base_url),
          })
        }
      } finally {
        if (multipartOpts) {
          releaseEphemeralMediaRefs([
            ...multipartOpts.refImages,
            ...multipartOpts.refVideos,
            ...multipartOpts.refAudios,
            multipartOpts.lastFrame,
            multipartOpts.drivingAudio || '',
          ])
        }
      }
      if (!submitRes.ok) throw await responseError(submitRes)
      const state = await submitRes.json()
      const taskId = isGeminiPredict
        ? String(state?.name || state?.id || '')
        : String(state?.id || state?.task_id || state?.data?.id || '')
      if (!taskId) throw new Error('视频接口未返回任务 ID')
      job.remote_task_id = taskId
      job.progress = [`[submitted] task_id=${taskId}`]
      await this.db.put('jobs', job)

      await this.pollAndFinalizeVideoTask(jobId, connection, apiKey, taskId, state, started, isGeminiPredict)
    } catch (error: any) {
      const failedJob = await this.db.get('jobs', jobId) as Record<string, any>
      failedJob.status = 'failed'
      failedJob.completed_at = nowIso()
      failedJob.updated_at = failedJob.completed_at
      failedJob.error = String(error?.message || error).slice(0, 800)
      failedJob.result = { ...failedJob.result, failed: 1, failures: [{ error: failedJob.error }] }
      await this.db.put('jobs', failedJob)
    }
  }

  private async runJob(
    jobId: string,
    payload: Record<string, any>,
    previousResult: Record<string, any>,
    previousBatches: Array<Record<string, any>>,
    batch: Record<string, any>,
  ) {
    const started = performance.now()
    const job = await this.db.get('jobs', jobId) as Record<string, any>
    job.status = 'running'
    job.started_at = nowIso()
    job.updated_at = job.started_at
    if (job.result?.batches?.length) job.result.batches[job.result.batches.length - 1].status = 'running'
    if (job.result?.current_batch) job.result.current_batch.status = 'running'
    await this.db.put('jobs', job)
    const images: Array<Record<string, any>> = []
    const failures: Array<Record<string, any>> = []
    const total = Number(job.count)
    let cursor = 0
    let savedSeq = 0

    const worker = async () => {
      while (cursor < total) {
        const slotIndex = ++cursor
        const requestStarted = performance.now()
        try {
          const generated = await this.generateWithRetry(job, payload, slotIndex)
          const duration = Math.round((performance.now() - requestStarted) / 100) / 10
          const stem = String(payload.filename || 'generated').replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 60) || 'generated'
          const uniqueStem = `${stem}-${String(batch.id).slice(0, 8)}`
          for (let subIdx = 0; subIdx < generated.items.length; subIdx += 1) {
            const item = generated.items[subIdx]
            const imgOutIndex = ++savedSeq
            const dimensions = await imageDimensions(item.blob)
            const extension = item.blob.type.includes('gif')
              ? 'gif'
              : item.blob.type.includes('svg')
                ? 'svg'
                : item.blob.type.includes('jpeg')
                  ? 'jpg'
                  : item.blob.type.includes('webp')
                    ? 'webp'
                    : 'png'
            const isSingleOnly = total === 1 && generated.items.length === 1
            const suffix = generated.items.length > 1
              ? `-${String(slotIndex).padStart(2, '0')}-p${subIdx + 1}`
              : `-${String(slotIndex).padStart(3, '0')}`
            const name = isSingleOnly ? `${uniqueStem}.${extension}` : `${uniqueStem}${suffix}.${extension}`
            const imageId = randomId()
            const stored: StoredImage = {
              id: imageId,
              media_type: 'image',
              project_id: job.project_id || 'default',
              starred: false,
              name,
              bytes: item.blob.size,
              created_at: nowIso(),
              blob: item.blob,
              prompt: job.prompt,
              model: job.model,
              protocol: generated.protocol,
              mode: payload.input_image_blobs?.length ? 'image-to-image' : 'text-to-image',
              remote_url: item.remoteUrl || '',
              connection_id: batch.connection_id,
              connection_name: batch.connection_name,
              ...(Array.isArray(batch.reference_ids) && batch.reference_ids.length ? { reference_ids: batch.reference_ids } : {}),
              ...(batch.submitted_aspect_ratio ? { submitted_aspect_ratio: batch.submitted_aspect_ratio, aspect_ratio: batch.submitted_aspect_ratio } : {}),
              ...(batch.submitted_image_size ? { submitted_image_size: batch.submitted_image_size } : {}),
              ...dimensions,
              duration_seconds: duration,
              job_id: jobId,
              batch_id: batch.id,
              size: batch.size,
            }
            await this.putStoredAsset(stored, { mirrorToLocalDir: true })
            images.push({
              index: imgOutIndex,
              status: 'success',
              duration_seconds: duration,
              attempts: generated.attempts,
              bytes: stored.bytes,
              width: stored.width,
              height: stored.height,
              remote_url: item.remoteUrl || '',
              ...(Array.isArray(batch.reference_ids) && batch.reference_ids.length ? { reference_ids: batch.reference_ids } : {}),
              output: name,
              id: imageId,
              created_at: stored.created_at,
            })
          }
        } catch (error: any) {
          failures.push({
            index: slotIndex,
            status: 'failed',
            duration_seconds: Math.round((performance.now() - requestStarted) / 100) / 10,
            error: String(error?.message || error).slice(0, 1000),
            attempts: Number(error?.attempts || 1),
          })
        }
        const current = await this.db.get('jobs', jobId) as Record<string, any>
        const effectiveCount = Math.max(Number(current.count) || 1, images.length + failures.length)
        current.count = effectiveCount
        const runningBatch = { ...batch, count: effectiveCount, status: 'running' }
        current.result = mergeGenerationBatch(previousResult, previousBatches, runningBatch, this.batchResult(current, images, failures, started), 'running')
        current.updated_at = nowIso()
        await this.db.put('jobs', current)
      }
    }

    try {
      await Promise.all(Array.from({ length: Math.min(job.concurrency, total) }, () => worker()))
      const current = await this.db.get('jobs', jobId) as Record<string, any>
      const status = failures.length && !images.length ? 'failed' : (failures.length ? 'failed' : 'completed')
      const completedAt = nowIso()
      const effectiveCount = Math.max(Number(current.count) || 1, images.length + failures.length)
      current.count = effectiveCount
      const completedBatch = { ...batch, count: effectiveCount, status, completed_at: completedAt }
      current.status = status
      current.updated_at = completedAt
      current.completed_at = completedAt
      current.error = failures.map((failure) => failure.error).join('; ').slice(0, 1000)
      current.result = mergeGenerationBatch(previousResult, previousBatches, completedBatch, this.batchResult(current, images, failures, started), status)
      await this.db.put('jobs', current)
    } catch (error: any) {
      const current = await this.db.get('jobs', jobId) as Record<string, any>
      const completedAt = nowIso()
      const completedBatch = { ...batch, status: 'failed', completed_at: completedAt }
      current.status = 'failed'
      current.updated_at = completedAt
      current.completed_at = completedAt
      current.error = String(error?.message || error).slice(0, 1000)
      const failed = [...failures, { error: current.error }]
      current.result = mergeGenerationBatch(previousResult, previousBatches, completedBatch, this.batchResult(current, images, failed, started), 'failed')
      await this.db.put('jobs', current)
    }
  }

  private batchResult(job: Record<string, any>, images: Array<Record<string, any>>, failures: Array<Record<string, any>>, started: number) {
    return {
      media_type: 'image',
      protocol: job.protocol || imageModelProtocol(job.model) || '',
      mode: job.mode,
      model: job.model,
      requested: Math.max(Number(job.count) || 1, images.length + failures.length),
      concurrency: job.concurrency,
      succeeded: images.length,
      failed: failures.length,
      duration_seconds: Math.round((performance.now() - started) / 100) / 10,
      images: [...images].sort((left, right) => left.index - right.index),
      failures: [...failures].sort((left, right) => left.index - right.index),
    }
  }

  private async generateWithRetry(job: Record<string, any>, payload: Record<string, any>, index: number) {
    const maxRetries = Math.max(0, Math.min(3, Number(payload.retries ?? 0)))
    let lastErr: any = null
    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      try {
        const generated = await this.generateBatchItems(job, payload, index)
        return { ...generated, attempts: attempt, index }
      } catch (err: any) {
        lastErr = err
        err.attempts = attempt
        if (!err?.transient || attempt > maxRetries) throw err
        await new Promise((r) => window.setTimeout(r, 2500 * attempt))
      }
    }
    throw lastErr
  }

  private async resolveImageRefToBlob(ref: GeminiImageReference, signal: AbortSignal): Promise<{ blob: Blob; remoteUrl?: string }> {
    if (ref.kind === 'inline') {
      return { blob: blobFromBase64(ref.data, ref.mimeType) }
    }
    const fetched = await fetchRemoteMediaWithRelay(ref.url, signal)
    if (fetched.blob && fetched.blob.size > 0) {
      return { blob: await ensureTypedImageBlob(fetched.blob), remoteUrl: ref.url }
    }
    if (fetched.expired) {
      throw new Error('上游返回的图片临时链接不可访问或已过期')
    }
    return { blob: new Blob([]), remoteUrl: ref.url }
  }

  private async extractOpenAiImageItems(data: any, signal: AbortSignal): Promise<Array<{ blob: Blob; remoteUrl?: string }>> {
    const rawList = Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data?.images)
        ? data.images
        : Array.isArray(data?.output)
          ? data.output
          : (plainRecord(data?.result) && Array.isArray(data.result.data) ? data.result.data : [])
    const out: Array<{ blob: Blob; remoteUrl?: string }> = []
    const seenUrls = new Set<string>()
    for (const item of rawList) {
      if (typeof item === 'string') {
        const u = httpUrl(item)
        if (u && !seenUrls.has(u)) {
          seenUrls.add(u)
          out.push(await this.resolveImageRefToBlob({ kind: 'url', url: u }, signal))
        }
        continue
      }
      if (!plainRecord(item)) continue
      if (typeof item.b64_json === 'string' && item.b64_json) {
        const rUrl = httpUrl(item.url)
        if (rUrl) seenUrls.add(rUrl)
        out.push({ blob: blobFromBase64(item.b64_json), remoteUrl: rUrl })
        continue
      }
      const u = httpUrl(item.url || item.image_url)
      if (u && !seenUrls.has(u)) {
        seenUrls.add(u)
        out.push(await this.resolveImageRefToBlob({ kind: 'url', url: u }, signal))
      }
    }
    if (!out.length && Array.isArray(data?.candidates)) {
      for (const ref of geminiImageReferences(data)) {
        out.push(await this.resolveImageRefToBlob(ref, signal))
      }
    }
    const gridUrl = httpUrl(data?.grid_image_url)
    if (gridUrl && !seenUrls.has(gridUrl)) {
      try {
        out.push(await this.resolveImageRefToBlob({ kind: 'url', url: gridUrl }, signal))
      } catch {}
    }
    return out
  }

  private async pollAsyncImageTask(
    jobId: string,
    connection: StoredConnection,
    apiKey: string,
    taskId: string,
    signal: AbortSignal,
  ): Promise<Array<{ blob: Blob; remoteUrl?: string }>> {
    const pollInterval = String(connection.default_model || '').toLowerCase().includes('midjourney') ? 3200 : 2200
    let pollErrors = 0
    for (let step = 0; step < 320; step += 1) {
      await new Promise((resolve, reject) => {
        const t = window.setTimeout(resolve, pollInterval)
        signal.addEventListener('abort', () => { window.clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')) }, { once: true })
      })
      let state: any
      try {
        const pollRes = await fetch(apiUrl(connection.base_url, `/v1/images/tasks/${encodeURIComponent(taskId)}`), {
          headers: authHeaders(connection.base_url, apiKey, { Accept: 'application/json' }),
          credentials: authCredentials(connection.base_url),
          signal,
        })
        if (!pollRes.ok) {
          if (pollRes.status === 429 || pollRes.status >= 500) {
            pollErrors += 1
            if (pollErrors < 8) continue
          }
          throw await this.generationError(pollRes)
        }
        state = await pollRes.json()
        pollErrors = 0
      } catch (err: any) {
        if (signal.aborted) throw err
        if (err instanceof TypeError && pollErrors < 8) {
          pollErrors += 1
          continue
        }
        throw err
      }
      const st = String(state?.status || state?.state || '').trim().toLowerCase()
      const prog = state?.progress !== undefined && state?.progress !== null && String(state.progress) !== ''
        ? ` progress=${String(state.progress).replace(/%+$/, '')}%`
        : ''
      if (jobId) {
        const cur = await this.db.get('jobs', jobId) as Record<string, any> | undefined
        if (cur) {
          cur.progress = [...(cur.progress || []).slice(-30), `[polling] task_id=${taskId} status=${st || 'running'}${prog}`]
          cur.updated_at = nowIso()
          await this.db.put('jobs', cur)
        }
      }
      if (['completed', 'succeeded', 'success', 'done', 'finished'].includes(st)) {
        const extracted = await this.extractOpenAiImageItems(state, signal)
        if (!extracted.length) throw new Error('异步生图任务已完成，但响应中没有可读取的图片数据或链接')
        return extracted
      }
      if (['failed', 'error', 'cancelled', 'canceled', 'expired', 'rejected'].includes(st)) {
        const errMsg = plainRecord(state?.error) ? state.error.message : (state?.error || state?.fail_reason || `异步生图任务失败 (${st})`)
        throw new Error(String(errMsg))
      }
    }
    throw new Error(`异步生图任务轮询超时 (task_id=${taskId})`)
  }

  private async generateBatchItems(
    job: Record<string, any>,
    payload: Record<string, any>,
    slotIndex: number,
  ): Promise<{ items: Array<{ blob: Blob; remoteUrl?: string }>; protocol: string }> {
    const { connection, apiKey } = await this.resolveConnection(job.connection_id, job.model)
    const rawProto = String(payload.protocol || connection.image_protocol || 'auto').trim().toLowerCase()
    const delivery = String(payload.delivery || 'auto').toLowerCase()
    const outputFormat = String(payload.output_format || 'auto').toLowerCase()
    const taskFlag = String(payload.task || '').trim().toLowerCase()
    const isUpscale = taskFlag === 'upscale'
    const background = String(payload.background || 'auto').trim().toLowerCase()
    const thinkingLevel = String(payload.thinking_level || 'auto').trim().toLowerCase()
    const googleSearch = Boolean(payload.google_search)
    const imageSearch = Boolean(payload.image_search)
    const youtubeUrl = String(payload.youtube_url || '').trim()
    const extraBody: Record<string, any> = plainRecord(payload._extra_body) ? payload._extra_body : {}

    const timeoutMs = Math.max(120_000, Math.min(1_800_000, Number(payload.timeout || 600) * 1000))
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), timeoutMs)
    try {
      const inputImages = Array.isArray(payload.input_images) ? payload.input_images as string[] : []
      const inputImageBlobs = Array.isArray(payload.input_image_blobs) ? payload.input_image_blobs as Blob[] : []
      const inputFiles = Array.isArray(payload.input_files)
        ? (payload.input_files as string[]).filter(Boolean)
        : (payload.input_file ? [String(payload.input_file)] : [])
      const inputVideos = Array.isArray(payload.input_videos)
        ? (payload.input_videos as string[]).filter(Boolean)
        : (payload.input_video ? [String(payload.input_video)] : [])
      const hasMask = Boolean(payload.mask_image && !['gif', 'svg'].includes(outputFormat))
      const lowerBase = String(connection.base_url || '').toLowerCase()
      const nativeHint = imageModelProtocol(job.model)

      const fallbackSyncProtocol = (): 'gemini-native' | 'openai-images' | 'openai-chat' => {
        if (lowerBase.includes('googleapis.com')) return 'gemini-native'
        if (lowerBase.includes('openrouter.ai')) return 'openai-chat'
        if (nativeHint === 'gemini' || isUpscale || inputFiles.length || inputVideos.length || youtubeUrl || thinkingLevel !== 'auto' || googleSearch || imageSearch) {
          return 'gemini-native'
        }
        return 'openai-images'
      }

      const tryAsyncFirst = rawProto === 'async-tasks' || (rawProto === 'auto' && !isDirectSyncImageHost(connection.base_url))

      if (tryAsyncFirst) {
        try {
          const hasBinary = Boolean(inputImageBlobs.length || hasMask || inputFiles.some((f) => f.startsWith('data:')) || inputVideos.some((v) => v.startsWith('data:')))
          let submitRes: Response
          if (hasBinary) {
            const form = new FormData()
            form.set('model', job.model)
            form.set('n', '1')
            if (!isUpscale && job.prompt) form.set('prompt', job.prompt)
            if (taskFlag) form.set('task', taskFlag)
            if (!isUpscale) {
              if (job.size) form.set('size', String(job.size))
              if (job.aspect_ratio) form.set('aspect_ratio', String(job.aspect_ratio))
            }
            if (job.image_size) form.set('image_size', String(job.image_size))
            if (payload.quality && payload.quality !== 'auto') form.set('quality', String(payload.quality))
            if (background && background !== 'auto') form.set('background', background)
            if (outputFormat !== 'auto') {
              form.set('output_format', outputFormat)
              if (outputFormat === 'gif') {
                if (payload.frame_count) form.set('frame_count', String(payload.frame_count))
                if (payload.frame_duration_ms) form.set('frame_duration_ms', String(payload.frame_duration_ms))
                if (payload.gif_only !== false) form.set('gif_only', 'true')
              }
            }
            if (thinkingLevel && thinkingLevel !== 'auto') form.set('thinking_level', thinkingLevel)
            if (googleSearch) form.set('google_search', 'true')
            if (imageSearch) form.set('image_search', 'true')
            if (youtubeUrl) form.set('youtube_url', youtubeUrl)
            for (const [ek, ev] of Object.entries(extraBody)) {
              if (ek !== 'model' && ev !== undefined && ev !== null && !form.has(ek)) {
                form.set(ek, typeof ev === 'object' ? JSON.stringify(ev) : String(ev))
              }
            }
            inputImageBlobs.forEach((image, idx) => {
              const ext = image.type.includes('webp') ? 'webp' : image.type.includes('png') ? 'png' : 'jpg'
              form.append('image', image, `reference-${idx + 1}.${ext}`)
            })
            if (hasMask) {
              const maskBlob = await inputImageBlob(String(payload.mask_image), 0)
              form.append('mask', maskBlob, 'mask.png')
            }
            for (let fi = 0; fi < inputFiles.length; fi += 1) {
              const parsed = this.parseDataUrlBlob(inputFiles[fi], `document-${fi + 1}`)
              if (parsed) form.append('file', parsed.blob, parsed.filename)
            }
            for (let vi = 0; vi < inputVideos.length; vi += 1) {
              const parsed = this.parseDataUrlBlob(inputVideos[vi], `clip-${vi + 1}`)
              if (parsed) form.append('video', parsed.blob, parsed.filename)
            }
            submitRes = await fetch(apiUrl(connection.base_url, '/v1/images/tasks'), {
              method: 'POST',
              headers: authHeaders(connection.base_url, apiKey),
              body: form,
              credentials: authCredentials(connection.base_url),
              signal: controller.signal,
            })
          } else {
            const asyncBody: Record<string, any> = {
              model: job.model,
              n: 1,
              ...(!isUpscale && job.prompt ? { prompt: job.prompt } : {}),
              ...(taskFlag ? { task: taskFlag } : {}),
              ...(!isUpscale && job.size ? { size: job.size } : {}),
              ...(!isUpscale && job.aspect_ratio ? { aspect_ratio: job.aspect_ratio } : {}),
              ...(job.image_size ? { image_size: job.image_size } : {}),
              ...(payload.quality && payload.quality !== 'auto' ? { quality: payload.quality } : {}),
              ...(background && background !== 'auto' ? { background } : {}),
              ...(outputFormat !== 'auto' ? { output_format: outputFormat } : {}),
              ...(outputFormat === 'gif' ? {
                ...(payload.frame_count ? { frame_count: Number(payload.frame_count) } : {}),
                ...(payload.frame_duration_ms ? { frame_duration_ms: Number(payload.frame_duration_ms) } : {}),
                ...(payload.gif_only !== false ? { gif_only: true } : {}),
              } : {}),
              ...(thinkingLevel && thinkingLevel !== 'auto' ? { thinking_level: thinkingLevel } : {}),
              ...(googleSearch ? { google_search: true } : {}),
              ...(imageSearch ? { image_search: true } : {}),
              ...(youtubeUrl ? { youtube_url: youtubeUrl } : {}),
              ...extraBody,
            }
            submitRes = await fetch(apiUrl(connection.base_url, '/v1/images/tasks'), {
              method: 'POST',
              headers: authHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json' }),
              body: JSON.stringify(asyncBody),
              credentials: authCredentials(connection.base_url),
              signal: controller.signal,
            })
          }

          if (!submitRes.ok) {
            const status = submitRes.status
            const err = await responseError(submitRes)
            const msgLow = err.message.toLowerCase()
            const endpointMissing = [404, 405, 501].includes(status)
              || ([400, 422].includes(status) && (msgLow.includes('not found') || msgLow.includes('invalid url') || msgLow.includes('no route') || msgLow.includes('仅开放')))
            if (rawProto === 'auto' && endpointMissing) {
              throw { _fallbackToSync: true }
            }
            if (status === 429 || status >= 500) (err as any).transient = true
            throw err
          }

          const created = await submitRes.json()
          const taskId = String(created?.id || created?.task_id || created?.data?.id || '').trim()
          if (!taskId) {
            const immediateItems = await this.extractOpenAiImageItems(created, controller.signal)
            if (immediateItems.length) {
              return { items: immediateItems, protocol: 'async-tasks' }
            }
            if (rawProto === 'auto') throw { _fallbackToSync: true }
            throw new Error('异步任务接口未返回 task_id')
          }

          if (Number(job.count) === 1 && slotIndex === 1) {
            const cur = await this.db.get('jobs', job.id) as Record<string, any> | undefined
            if (cur) {
              cur.remote_task_id = taskId
              cur.protocol = 'async-tasks'
              cur.progress = [`[submitted] task_id=${taskId}`]
              await this.db.put('jobs', cur)
            }
          }
          const polledItems = await this.pollAsyncImageTask(Number(job.count) === 1 ? String(job.id) : '', connection, apiKey, taskId, controller.signal)
          return { items: polledItems, protocol: 'async-tasks' }
        } catch (asyncErr: any) {
          if (!asyncErr?._fallbackToSync) throw asyncErr
        }
      }

      const concreteProto = (rawProto === 'auto' || rawProto === 'async-tasks')
        ? fallbackSyncProtocol()
        : (rawProto === 'gemini' ? 'gemini-native' : rawProto === 'openai' ? 'openai-images' : rawProto)

      if (concreteProto === 'gemini-native') {
        const parts: Array<Record<string, any>> = []
        if (youtubeUrl) {
          parts.push({ fileData: { mimeType: 'video/mp4', fileUri: youtubeUrl } })
        }
        for (const vData of inputVideos) {
          if (vData.startsWith('data:')) {
            const [hdr, b64] = vData.split(',', 2)
            parts.push({ inlineData: { mimeType: hdr.match(/^data:([^;]+)/)?.[1] || 'video/mp4', data: b64 } })
          } else if (/^https?:\/\//i.test(vData)) {
            parts.push({ fileData: { mimeType: 'video/mp4', fileUri: vData } })
          }
        }
        for (const fData of inputFiles) {
          if (fData.startsWith('data:')) {
            const [hdr, b64] = fData.split(',', 2)
            parts.push({ inlineData: { mimeType: hdr.match(/^data:([^;]+)/)?.[1] || 'application/pdf', data: b64 } })
          } else if (/^https?:\/\//i.test(fData)) {
            parts.push({ fileData: { mimeType: 'application/pdf', fileUri: fData } })
          }
        }
        for (let idxImg = 0; idxImg < inputImages.length; idxImg += 1) {
          const inputImage = inputImages[idxImg]
          const [header, data] = inputImage.split(',', 2)
          const partObj: Record<string, any> = {
            inlineData: { mimeType: header.match(/^data:([^;]+)/)?.[1] || 'image/png', data },
          }
          if (hasMask && idxImg === 0) {
            partObj.imageMetadata = { referenceType: 'BASE_IMAGE' }
          }
          parts.push(partObj)
        }
        if (hasMask) {
          const [mHdr, mData] = String(payload.mask_image).split(',', 2)
          parts.push({
            inlineData: { mimeType: mHdr.match(/^data:([^;]+)/)?.[1] || 'image/png', data: mData },
            imageMetadata: { referenceType: 'MASK' },
          })
        }
        if (!isUpscale && job.prompt) {
          parts.push({ text: job.prompt })
        }

        const imageSettings = isUpscale
          ? { aspect_ratio: '', image_size: String(job.image_size || '4K').toUpperCase() }
          : normalizeGeminiImageConfig(job, String(job.size || ''))
        const imageConfig: Record<string, string> = {}
        if (!isUpscale && imageSettings.aspect_ratio) imageConfig.aspectRatio = imageSettings.aspect_ratio
        if (imageSettings.image_size) imageConfig.imageSize = imageSettings.image_size
        if (background && background !== 'auto') imageConfig.background = background.toUpperCase()
        if (isUpscale) imageConfig.task = 'UPSCALE'
        else if (taskFlag === 'svg_layering' || outputFormat === 'svg') imageConfig.task = 'SVG_LAYERING'

        const generationConfig: Record<string, any> = {}
        if (delivery === 'url') generationConfig.responseModalities = ['TEXT']
        else if (delivery === 'b64' || outputFormat === 'svg' || isUpscale) generationConfig.responseModalities = ['IMAGE']
        if (Object.keys(imageConfig).length) generationConfig.imageConfig = imageConfig
        if (!isUpscale && thinkingLevel && thinkingLevel !== 'auto') {
          generationConfig.thinkingConfig = { thinkingLevel: thinkingLevel.toUpperCase() }
        }
        if (outputFormat === 'png' || background === 'transparent') {
          generationConfig.responseFormat = { image: { mimeType: 'IMAGE_PNG' } }
        }

        const geminiBody: Record<string, any> = {
          contents: [{ role: 'user', parts }],
          ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
          ...(!isUpscale && (googleSearch || imageSearch)
            ? {
                tools: [
                  imageSearch
                    ? { googleSearch: { searchTypes: { webSearch: {}, imageSearch: {} } } }
                    : { googleSearch: {} },
                ],
              }
            : {}),
          ...(outputFormat !== 'auto' ? { output_format: outputFormat } : {}),
          ...extraBody,
        }
        const headers = geminiAuthHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json' })
        const response = await fetch(apiUrl(connection.base_url, `/v1beta/models/${encodeURIComponent(job.model)}:generateContent`), {
          method: 'POST',
          headers,
          body: JSON.stringify(geminiBody),
          credentials: authCredentials(connection.base_url),
          signal: controller.signal,
        })
        if (!response.ok) throw await this.generationError(response)
        const data = await response.json()
        const refs = geminiImageReferences(data)
        if (!refs.length) throw new Error('Gemini 响应中没有可用的图片数据或链接')
        const resolvedItems: Array<{ blob: Blob; remoteUrl?: string }> = []
        for (const ref of refs) {
          resolvedItems.push(await this.resolveImageRefToBlob(ref, controller.signal))
        }
        return { items: resolvedItems, protocol: 'gemini-native' }
      }

      if (concreteProto === 'openai-chat') {
        const contentBlocks: Array<Record<string, any>> = []
        if (job.prompt) contentBlocks.push({ type: 'text', text: job.prompt })
        for (const durl of inputImages) {
          contentBlocks.push({ type: 'image_url', image_url: { url: durl } })
        }
        const chatBody: Record<string, any> = {
          model: job.model,
          messages: [{ role: 'user', content: inputImages.length ? contentBlocks : job.prompt }],
          stream: false,
          ...(job.size ? { size: job.size } : {}),
          ...(job.aspect_ratio ? { aspect_ratio: job.aspect_ratio } : {}),
          ...(job.image_size ? { image_size: job.image_size } : {}),
          ...(outputFormat !== 'auto' ? { output_format: outputFormat } : {}),
          ...extraBody,
        }
        const res = await fetch(apiUrl(connection.base_url, '/v1/chat/completions'), {
          method: 'POST',
          headers: authHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json' }),
          body: JSON.stringify(chatBody),
          credentials: authCredentials(connection.base_url),
          signal: controller.signal,
        })
        if (!res.ok) throw await this.generationError(res)
        const data = await res.json()
        const msg = data?.choices?.[0]?.message || {}
        const refs: GeminiImageReference[] = []
        if (Array.isArray(msg.images)) {
          for (const im of msg.images) {
            const u = String(im?.image_url?.url || im?.url || '').trim()
            if (u.startsWith('data:image/')) {
              const [hdr, b64] = u.split(',', 2)
              if (b64) refs.push({ kind: 'inline', mimeType: hdr.match(/^data:([^;]+)/)?.[1] || 'image/png', data: b64 })
            } else if (httpUrl(u)) {
              refs.push({ kind: 'url', url: httpUrl(u) })
            }
          }
        }
        if (Array.isArray(msg.content)) {
          for (const part of msg.content) {
            const u = String(part?.image_url?.url || '').trim()
            if (u.startsWith('data:image/')) {
              const [hdr, b64] = u.split(',', 2)
              if (b64) refs.push({ kind: 'inline', mimeType: hdr.match(/^data:([^;]+)/)?.[1] || 'image/png', data: b64 })
            } else if (httpUrl(u)) {
              refs.push({ kind: 'url', url: httpUrl(u) })
            } else if (typeof part?.text === 'string') {
              refs.push(...extractTextImageReferences(part.text))
            }
          }
        } else if (typeof msg.content === 'string') {
          refs.push(...extractTextImageReferences(msg.content))
        }
        if (!refs.length) throw new Error('Chat 生图响应中未找到图片数据或链接')
        const items: Array<{ blob: Blob; remoteUrl?: string }> = []
        for (const r of refs) items.push(await this.resolveImageRefToBlob(r, controller.signal))
        return { items, protocol: 'openai-chat' }
      }

      if (concreteProto === 'openai-responses') {
        const blocks: Array<Record<string, any>> = []
        if (job.prompt) blocks.push({ type: 'input_text', text: job.prompt })
        for (const durl of inputImages) {
          blocks.push({ type: 'input_image', image_url: durl })
        }
        const toolCfg: Record<string, any> = {
          type: 'image_generation',
          ...(job.size ? { size: job.size } : {}),
          ...(outputFormat !== 'auto' && !['gif', 'svg'].includes(outputFormat) ? { output_format: outputFormat } : {}),
          ...(payload.quality && payload.quality !== 'auto' ? { quality: payload.quality } : {}),
          ...(background && background !== 'auto' ? { background } : {}),
        }
        const respBody: Record<string, any> = {
          model: job.model,
          input: inputImages.length ? [{ role: 'user', content: blocks }] : job.prompt,
          tools: [toolCfg],
          ...extraBody,
        }
        const res = await fetch(apiUrl(connection.base_url, '/v1/responses'), {
          method: 'POST',
          headers: authHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json' }),
          body: JSON.stringify(respBody),
          credentials: authCredentials(connection.base_url),
          signal: controller.signal,
        })
        if (!res.ok) throw await this.generationError(res)
        const data = await res.json()
        const items: Array<{ blob: Blob; remoteUrl?: string }> = []
        for (const outItem of Array.isArray(data?.output) ? data.output : []) {
          if (outItem?.type === 'image_generation_call' && outItem.result) {
            const val = String(outItem.result).trim()
            if (httpUrl(val)) items.push(await this.resolveImageRefToBlob({ kind: 'url', url: httpUrl(val) }, controller.signal))
            else items.push({ blob: blobFromBase64(val) })
          }
        }
        if (!items.length) throw new Error('Responses 接口未返回 image_generation_call 图像结果')
        return { items, protocol: 'openai-responses' }
      }

      let response: Response
      if (inputImageBlobs.length || inputFiles.length || inputVideos.length) {
        const body = new FormData()
        body.set('model', job.model)
        if (!isUpscale && job.prompt) body.set('prompt', job.prompt)
        body.set('n', '1')
        if (taskFlag) body.set('task', taskFlag)
        if (!isUpscale) {
          if (job.size) {
            body.set('size', job.size)
          } else {
            if (job.aspect_ratio) body.set('aspect_ratio', String(job.aspect_ratio))
            if (job.image_size) body.set('image_size', String(job.image_size))
          }
        } else if (job.image_size) {
          body.set('image_size', String(job.image_size))
        }
        if (payload.quality && payload.quality !== 'auto') body.set('quality', String(payload.quality))
        if (background && background !== 'auto') body.set('background', background)
        if (delivery === 'url') body.set('response_format', 'url')
        else if (delivery === 'b64') body.set('response_format', 'b64_json')
        if (outputFormat !== 'auto') {
          body.set('output_format', outputFormat)
          if (outputFormat === 'gif') {
            if (payload.frame_count) body.set('frame_count', String(payload.frame_count))
            if (payload.frame_duration_ms) body.set('frame_duration_ms', String(payload.frame_duration_ms))
            if (payload.gif_only !== false) body.set('gif_only', 'true')
          }
        }
        if (thinkingLevel && thinkingLevel !== 'auto') body.set('thinking_level', thinkingLevel)
        if (googleSearch) body.set('google_search', 'true')
        if (imageSearch) body.set('image_search', 'true')
        if (youtubeUrl) body.set('youtube_url', youtubeUrl)
        for (const [ek, ev] of Object.entries(extraBody)) {
          if (ek !== 'model' && ev !== undefined && ev !== null && !body.has(ek)) {
            body.set(ek, typeof ev === 'object' ? JSON.stringify(ev) : String(ev))
          }
        }
        inputImageBlobs.forEach((image, index) => {
          const extension = image.type.includes('webp') ? 'webp' : image.type.includes('png') ? 'png' : 'jpg'
          body.append('image', image, `reference-${index + 1}.${extension}`)
        })
        if (hasMask) {
          const maskBlob = await inputImageBlob(String(payload.mask_image), 0)
          body.append('mask', maskBlob, 'mask.png')
        }
        for (let fi = 0; fi < inputFiles.length; fi += 1) {
          const parsed = this.parseDataUrlBlob(inputFiles[fi], `document-${fi + 1}`)
          if (parsed) body.append('file', parsed.blob, parsed.filename)
        }
        for (let vi = 0; vi < inputVideos.length; vi += 1) {
          const parsed = this.parseDataUrlBlob(inputVideos[vi], `clip-${vi + 1}`)
          if (parsed) body.append('video', parsed.blob, parsed.filename)
        }
        response = await fetch(apiUrl(connection.base_url, '/v1/images/edits'), {
          method: 'POST',
          headers: authHeaders(connection.base_url, apiKey),
          body,
          credentials: authCredentials(connection.base_url),
          signal: controller.signal,
        })
      } else {
        response = await fetch(apiUrl(connection.base_url, '/v1/images/generations'), {
          method: 'POST',
          headers: authHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            model: job.model,
            ...(!isUpscale && job.prompt ? { prompt: job.prompt } : {}),
            n: 1,
            ...(taskFlag ? { task: taskFlag } : {}),
            ...(!isUpscale && job.size ? { size: job.size } : {}),
            ...(!isUpscale && job.aspect_ratio ? { aspect_ratio: job.aspect_ratio } : {}),
            ...(job.image_size ? { image_size: job.image_size } : {}),
            ...(payload.quality && payload.quality !== 'auto' ? { quality: payload.quality } : {}),
            ...(background && background !== 'auto' ? { background } : {}),
            ...(outputFormat !== 'auto' ? { output_format: outputFormat } : {}),
            ...(outputFormat === 'gif' ? {
              ...(payload.frame_count ? { frame_count: Number(payload.frame_count) } : {}),
              ...(payload.frame_duration_ms ? { frame_duration_ms: Number(payload.frame_duration_ms) } : {}),
              ...(payload.gif_only !== false ? { gif_only: true } : {}),
            } : {}),
            ...(thinkingLevel && thinkingLevel !== 'auto' ? { thinking_level: thinkingLevel } : {}),
            ...(googleSearch ? { google_search: true } : {}),
            ...(imageSearch ? { image_search: true } : {}),
            ...(youtubeUrl ? { youtube_url: youtubeUrl } : {}),
            ...(delivery === 'url' ? { response_format: 'url' } : delivery === 'b64' ? { response_format: 'b64_json' } : {}),
            ...extraBody,
          }),
          credentials: authCredentials(connection.base_url),
          signal: controller.signal,
        })
      }
      if (!response.ok) throw await this.generationError(response)
      const data = await response.json()
      const items = await this.extractOpenAiImageItems(data, controller.signal)
      if (!items.length) throw new Error('接口响应中没有可用的 Base64 图片或 HTTP(S) 图片地址')
      return { items, protocol: 'openai-images' }
    } catch (error: any) {
      if (error?.name === 'AbortError' || error instanceof TypeError) error.transient = true
      throw error
    } finally {
      window.clearTimeout(timeout)
    }
  }

  private browserSetupPrompts(): Record<string, string> {
    const guardrails = (
      '【安全与权限边界（请严格遵守）】\n'
      + '- 先向我列出将要创建的目录、软链路径与启动命令，经我确认后再执行，不要静默安装全局组件；\n'
      + '- 全程仅在当前个人用户目录操作，严禁使用 sudo 或管理员提权，不修改无关项目或系统全局配置；\n'
      + '- 仅监听本机回环地址 127.0.0.1:8765 供本机浏览器自用，严禁绑定 0.0.0.0 或配置公网反向代理、内网穿透（若当前为远程服务器，请停止 Python 部署并改用无宿主机命令权限的 Docker 镜像版）。\n\n'
    )
    const buildFor = (targetNote: string, linkCmd: string) => (
      `请帮我在当前个人电脑上部署「小恐龙工作台 (Klong Studio)」本地桌面联动版（${targetNote}）：\n\n`
      + guardrails
      + '【执行步骤】\n'
      + '1. 将 `https://github.com/yukkcat/klong-studio.git` 克隆到 `~/klong-studio`（若已存在则先询问我是否执行 `git pull` 更新）。\n'
      + `2. ${linkCmd}\n`
      + '3. 启动本地回环桥接服务：`python3 ~/klong-studio/skills/klong-image/scripts/prompt_studio.py --host 127.0.0.1 --port 8765 --no-browser`，确认 `http://127.0.0.1:8765/api/health` 正常后，将终端打印的「网页远程联动地址」与「网页远程联动令牌」告知我（可直接填入当前网页设置的本机桥接栏联动调用）。'
    )
    return {
      all: buildFor(
        '按需联动本机 Codex / Claude Code / Antigravity',
        '检查本机已安装的智能体目录，仅对已存在的目录建立软链接（`~/.codex/skills/klong-image`、`~/.claude/skills/klong-image`、`~/.gemini/antigravity/skills/klong-image` -> `~/klong-studio/skills/klong-image`）。',
      ),
      agy: buildFor(
        '联动本机 Antigravity',
        '将 `~/klong-studio/skills/klong-image` 软链接到 `~/.gemini/antigravity/skills/klong-image`（若缺少 `agy` 命令请先提示我确认是否安装官方桥接器）。',
      ),
      codex: buildFor(
        '联动本机 Codex',
        '将 `~/klong-studio/skills/klong-image` 软链接到 `~/.codex/skills/klong-image`（若缺少 `codex` CLI 请先提示我确认后再安装）。',
      ),
      claude: buildFor(
        '联动本机 Claude Code',
        '将 `~/klong-studio/skills/klong-image` 软链接到 `~/.claude/skills/klong-image`（若缺少 `claude` CLI 请先提示我确认后再安装）。',
      ),
    }
  }

  private browserAgentRuntimes() {
    const prompts = this.browserSetupPrompts()
    const cloudNote = '云端网页版运行在浏览器沙盒中（零本机终端权限）；如需联动本机 CLI 智能体，仅建议在你自己的个人电脑上按最小权限启动 127.0.0.1 本地回环版，切勿暴露到公网。'
    return [
      {
        id: 'api',
        name: '小恐龙 Agent',
        badge: '云端内置',
        available: true,
        description: '直连对话模型，支持深度思考、网页读取、词库检索与生图/视频工具调度',
        ai_setup_prompt: prompts.all,
      },
      {
        id: 'agy',
        name: 'Antigravity',
        badge: '本地版专属',
        available: false,
        description: '在个人电脑启动本地版后可直连本机 Antigravity CLI',
        desktop_note: cloudNote,
        ai_setup_prompt: prompts.agy,
      },
      {
        id: 'codex',
        name: 'Codex',
        badge: '本地版专属',
        available: false,
        description: '在个人电脑启动本地版后可直连本机 Codex CLI 与 CC Switch',
        desktop_note: cloudNote,
        ai_setup_prompt: prompts.codex,
      },
      {
        id: 'claude',
        name: 'Claude Code',
        badge: '本地版专属',
        available: false,
        description: '在个人电脑启动本地版后可直连本机 Claude Code / Claude Desktop',
        desktop_note: cloudNote,
        ai_setup_prompt: prompts.claude,
      },
    ]
  }

  private async agentSessions() {
    if (this.sessionCleanupPromise) await this.sessionCleanupPromise
    const dbSessions = await this.db.getAll('agent_sessions') as Array<Record<string, any>>
    const byId = new Map<string, Record<string, any>>()
    for (const s of dbSessions) byId.set(String(s.id), s)
    for (const [sid, live] of this.liveAgentSessions.entries()) byId.set(sid, live)
    const sessions = [...byId.values()]
    sessions.sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
      if (pinDiff !== 0) return pinDiff
      return String(b.updated_at || b.created_at).localeCompare(String(a.updated_at || a.created_at))
    })
    return {
      sessions: sessions.map((s) => ({
        id: s.id,
        title: s.title || '新对话',
        pinned: Boolean(s.pinned),
        engine: 'api',
        model: s.model || '',
        status: s.status || 'idle',
        created_at: s.created_at || '',
        updated_at: s.updated_at || '',
        message_count: (s.messages || []).length,
      })),
      runtimes: this.browserAgentRuntimes(),
      setup_prompts: this.browserSetupPrompts(),
    }
  }

  private async getAgentSession(sessionId: string) {
    if (this.sessionCleanupPromise) await this.sessionCleanupPromise
    const live = this.liveAgentSessions.get(sessionId)
    if (live) return JSON.parse(JSON.stringify(live))
    const session = await this.db.get('agent_sessions', sessionId)
    if (!session) throw new Error('对话不存在')
    return session
  }

  private async inferAssetRatio(assetId: string): Promise<Exclude<ImageRatio, 'auto'> | ''> {
    const cleanId = String(assetId || '').trim()
    if (!cleanId) return ''
    const rec = await this.db.get('images', cleanId) as StoredImage | undefined
    if (!rec || rec.media_type === 'video') return ''
    if (rec.width && rec.height) return nearestSupportedImageRatio(rec.width, rec.height)
    if (rec.blob && rec.blob.size) {
      const dims = await imageDimensions(rec.blob)
      if (dims.width && dims.height) {
        rec.width = dims.width
        rec.height = dims.height
        void this.db.put('images', rec).catch(() => {})
        return nearestSupportedImageRatio(dims.width, dims.height)
      }
    }
    return ''
  }

  private async mostRecentSessionImageIds(messages: Array<Record<string, any>>, excludeMsgId = ''): Promise<string[]> {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i]
      if (!m || String(m.id || '') === excludeMsgId || m.is_error) continue
      if (m.role === 'assistant' && Array.isArray(m.jobs)) {
        for (let j = m.jobs.length - 1; j >= 0; j -= 1) {
          const jref = m.jobs[j]
          if (!jref?.id || jref.media_type === 'video') continue
          const jobRec = await this.db.get('jobs', String(jref.id)) as Record<string, any> | undefined
          const imgs = Array.isArray(jobRec?.result?.images) ? jobRec.result.images : []
          const firstId = String(imgs[0]?.id || '').trim()
          if (firstId) return [firstId]
        }
      } else if (m.role === 'user' && Array.isArray(m.asset_ids) && m.asset_ids.length) {
        const validIds: string[] = []
        for (const rawId of m.asset_ids) {
          const aid = String(rawId || '').trim()
          if (!aid) continue
          const rec = await this.db.get('images', aid) as StoredImage | undefined
          if (!rec || rec.media_type !== 'video') validIds.push(aid)
        }
        if (validIds.length) return validIds.slice(0, 8)
      }
    }
    return []
  }

  private resolveBrowserImageJobArgs(rawArgs: Record<string, any>, preferredImg: string, preferredConn = '') {
    const ratioRaw = String(rawArgs.aspect_ratio || '1:1').trim()
    const validRatio = IMAGE_RATIOS.includes(ratioRaw as ImageRatio) && ratioRaw !== 'auto' ? (ratioRaw as ImageRatio) : '1:1'
    const resRaw = String(rawArgs.resolution || '1K').trim().toUpperCase()
    const validRes = (['512', '1K', '2K', '3K', '4K', '8K'].includes(resRaw) ? resRaw : '1K') as ImageResolution
    const preset = imageSizeFor(validRatio, validRes)
    const outFmtRaw = String(rawArgs.output_format || 'auto').trim().toLowerCase()
    const outFmt = ['auto', 'png', 'jpeg', 'webp', 'gif', 'svg'].includes(outFmtRaw) ? outFmtRaw : 'auto'
    const bgRaw = String(rawArgs.background || 'auto').trim().toLowerCase()
    const background = ['auto', 'transparent', 'opaque'].includes(bgRaw) ? bgRaw : 'auto'
    let targetModel = String(rawArgs.model || preferredImg || DEFAULT_MODEL).trim()
    if (outFmt === 'gif' && !targetModel.toLowerCase().startsWith('gpt-image-2.6')) {
      targetModel = 'gpt-image-2.6'
    } else if (outFmt === 'svg' && !targetModel.toLowerCase().startsWith('gpt-image-2.6') && !isBanana3Family(targetModel)) {
      targetModel = isBanana3Family(preferredImg) ? preferredImg : 'gpt-image-2.6'
    }
    const count = Math.max(1, Math.min(8, Math.round(Number(rawArgs.count) || 1)))
    const connId = String(rawArgs.connection_id || (targetModel === preferredImg ? preferredConn : '') || '').trim()
    const useRefs = rawArgs.use_reference_images !== false && outFmt !== 'svg'
    const refAssetIds = useRefs && Array.isArray(rawArgs.reference_asset_ids)
      ? Array.from(new Set(rawArgs.reference_asset_ids.map((x: unknown) => String(x || '').trim()).filter(Boolean))).slice(0, 8)
      : []
    const refImageUrls = useRefs && Array.isArray(rawArgs.reference_images)
      ? rawArgs.reference_images.map((x: unknown) => String(x || '').trim()).filter((u: string) => /^https?:\/\/|^data:image\//i.test(u)).slice(0, 8)
      : []
    return {
      media_type: 'image',
      ...(connId ? { connection_id: connId } : {}),
      model: targetModel,
      prompt: String(rawArgs.prompt || '').trim(),
      size: preset.value === 'auto' ? '1024x1024' : preset.value,
      aspect_ratio: validRatio,
      image_size: validRes,
      submitted_aspect_ratio: validRatio,
      submitted_image_size: validRes,
      output_format: outFmt,
      ...(background !== 'auto' ? { background } : {}),
      ...(refAssetIds.length ? { reference_asset_ids: refAssetIds } : {}),
      ...(refImageUrls.length ? { reference_images: refImageUrls } : {}),
      ...(outFmt === 'gif' ? {
        gif_only: true,
        ...(Number(rawArgs.frame_count) > 0 ? { frame_count: Math.max(2, Math.min(64, Math.round(Number(rawArgs.frame_count)))) } : {}),
        ...(Number(rawArgs.frame_duration_ms) > 0 ? { frame_duration_ms: Math.max(20, Math.min(2000, Math.round(Number(rawArgs.frame_duration_ms)))) } : {}),
      } : {}),
      count,
      concurrency: Math.max(1, Math.min(8, count)),
    }
  }

  private async approveAgentSession(sessionId: string, payload: Record<string, any>) {
    const callId = String(payload.call_id || '')
    const hit = callId ? this.pendingApprovals.get(callId) : [...this.pendingApprovals.values()].find((v) => v.sessionId === sessionId)
    if (hit) {
      const preSession = this.liveAgentSessions.get(sessionId) || (await this.db.get('agent_sessions', sessionId) as Record<string, any> | undefined)
      if (preSession) {
        preSession.status = 'running'
        preSession.updated_at = nowIso()
        await this.flushPersistAgentSession(sessionId, preSession, true)
      }
      hit.resolve(payload)
      await new Promise((r) => window.setTimeout(r, 30))
      const latest = await this.getAgentSession(sessionId)
      return latest
    }

    // Offline fallback when pending approval promise is no longer in memory
    const session = await this.db.get('agent_sessions', sessionId) as Record<string, any> | undefined
    if (!session) throw new Error('对话不存在')
    const decision = String(payload.decision || 'approve').toLowerCase()
    const overrides = plainRecord(payload.arguments) ? payload.arguments : {}
    let handled = false
    for (const m of [...(session.messages || [])].reverse()) {
      if (m?.role !== 'assistant' || !Array.isArray(m.tool_calls)) continue
      for (const tc of m.tool_calls) {
        if (tc?.status === 'awaiting_approval' && (!callId || tc.id === callId)) {
          const mergedArgs = { ...(tc.arguments || {}), ...overrides }
          tc.arguments = mergedArgs
          if (decision === 'reject') {
            tc.status = 'rejected'
            tc.output = { rejected: true, note: '已取消本次工具调用' }
            m.content = m.content || '已取消本次工具调用，如需调整模型或方案请随时告诉我。'
          } else {
            try {
              const jobsArr = Array.isArray(m.jobs) ? [...m.jobs] : []
              if (tc.name === 'generate_video') {
                const job = await this.createJob({
                  media_type: 'video',
                  ...(mergedArgs.connection_id ? { connection_id: mergedArgs.connection_id } : {}),
                  model: mergedArgs.model || 'seedance2.5',
                  prompt: mergedArgs.prompt,
                  seconds: Number(mergedArgs.seconds) || 5,
                  resolution: mergedArgs.resolution || '720p',
                  aspect_ratio: mergedArgs.aspect_ratio || '16:9',
                  ...(mergedArgs.task_mode ? { task_mode: mergedArgs.task_mode } : {}),
                  ...(Array.isArray(mergedArgs.reference_asset_ids) ? { reference_asset_ids: mergedArgs.reference_asset_ids } : {}),
                  ...(Array.isArray(mergedArgs.reference_images) ? { reference_images: mergedArgs.reference_images } : {}),
                  ...(Array.isArray(mergedArgs.reference_video_asset_ids) ? { reference_video_asset_ids: mergedArgs.reference_video_asset_ids } : {}),
                  ...(Array.isArray(mergedArgs.reference_videos) ? { reference_videos: mergedArgs.reference_videos } : {}),
                  ...(Array.isArray(mergedArgs.reference_audios) ? { reference_audios: mergedArgs.reference_audios } : {}),
                  ...(mergedArgs.last_frame ? { last_frame: mergedArgs.last_frame } : {}),
                  ...(mergedArgs.style ? { style: Number(mergedArgs.style) } : {}),
                  ...(mergedArgs.seed !== undefined && mergedArgs.seed !== null ? { seed: Number(mergedArgs.seed) } : {}),
                })
                jobsArr.push({ id: job.id, media_type: 'video', model: job.model, connection_name: job.connection_name, prompt: mergedArgs.prompt, aspect_ratio: job.aspect_ratio, resolution: job.resolution, seconds: job.seconds })
                m.jobs = jobsArr
                tc.status = 'done'
                tc.output = { ok: true, job_id: job.id, model: job.model, connection_name: job.connection_name, status: job.status }
              } else {
                const jobSpec = this.resolveBrowserImageJobArgs(mergedArgs, String(mergedArgs.model || 'gpt-image-2.6'))
                const job = await this.createJob(jobSpec)
                const refCount = (jobSpec.reference_asset_ids?.length || 0) + (jobSpec.reference_images?.length || 0)
                jobsArr.push({
                  id: job.id,
                  media_type: 'image',
                  model: job.model,
                  connection_name: job.connection_name,
                  prompt: jobSpec.prompt,
                  aspect_ratio: jobSpec.aspect_ratio,
                  resolution: jobSpec.image_size,
                  output_format: jobSpec.output_format !== 'auto' ? jobSpec.output_format : '',
                  count: jobSpec.count,
                  ...(jobSpec.reference_asset_ids?.length ? { reference_asset_ids: jobSpec.reference_asset_ids } : {}),
                  ...(refCount ? { reference_count: refCount } : {}),
                })
                m.jobs = jobsArr
                tc.status = 'done'
                tc.output = {
                  ok: true,
                  job_id: job.id,
                  model: job.model,
                  connection_name: job.connection_name,
                  output_format: jobSpec.output_format !== 'auto' ? jobSpec.output_format : '',
                  reference_asset_ids: jobSpec.reference_asset_ids || [],
                  reference_count: refCount,
                  mode: refCount ? 'image-to-image' : 'text-to-image',
                  status: job.status,
                }
              }
            } catch (e: any) {
              tc.status = 'error'
              tc.output = { error: String(e?.message || e) }
            }
          }
          m.status = 'done'
          m.thinking_done = true
          handled = true
          break
        }
      }
      if (handled) break
    }
    session.status = 'idle'
    session.updated_at = nowIso()
    await this.db.put('agent_sessions', session)
    return session
  }

  private async cancelAgentSession(sessionId: string) {
    for (const [cid, pending] of this.pendingApprovals.entries()) {
      if (pending.sessionId === sessionId) {
        pending.resolve({ decision: 'cancel' })
        this.pendingApprovals.delete(cid)
      }
    }
    const aborter = this.agentAborters.get(sessionId)
    if (aborter) {
      aborter.abort()
      this.agentAborters.delete(sessionId)
    }
    const session = this.liveAgentSessions.get(sessionId) || (await this.db.get('agent_sessions', sessionId) as Record<string, any> | undefined)
    if (!session) throw new Error('对话不存在')
    session.status = 'idle'
    session.updated_at = nowIso()
    const msgs = Array.isArray(session.messages) ? session.messages : []
    const last = msgs[msgs.length - 1]
    if (last && last.role === 'assistant' && last.status === 'streaming') {
      last.status = 'stopped'
      last.stopped = true
      last.thinking_done = true
      if (!last.content && !(last.jobs?.length)) last.content = '已停止生成'
    }
    const saved = await this.flushPersistAgentSession(sessionId, session, false)
    this.emitAgentEvent(sessionId, { type: 'full_session', session_id: sessionId, session_status: 'idle', session: saved })
    return saved
  }

  private async deleteAgentSession(sessionId: string) {
    const aborter = this.agentAborters.get(sessionId)
    if (aborter) {
      aborter.abort()
      this.agentAborters.delete(sessionId)
    }
    const timer = this.agentPersistTimers.get(sessionId)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      this.agentPersistTimers.delete(sessionId)
    }
    this.liveAgentSessions.delete(sessionId)
    await this.db.delete('agent_sessions', sessionId)
    return { id: sessionId, deleted: true }
  }

  private async mutateAgentSession(sessionId: string, payload: Record<string, any>) {
    const action = String(payload.action || '').trim().toLowerCase()
    if (action === 'truncate_from') {
      const cur = this.liveAgentSessions.get(sessionId) || (await this.db.get('agent_sessions', sessionId) as Record<string, any> | undefined)
      if (cur && ['running', 'awaiting_approval'].includes(String(cur.status || ''))) {
        await this.cancelAgentSession(sessionId)
      }
    }
    const session = this.liveAgentSessions.get(sessionId) || (await this.db.get('agent_sessions', sessionId) as Record<string, any> | undefined)
    if (!session) throw new Error('对话不存在')
    const now = nowIso()

    if (action === 'rename') {
      const newTitle = String(payload.title || '').trim().slice(0, 48)
      if (!newTitle) throw new Error('标题不能为空')
      session.title = newTitle
      session.has_topic = true
      session.title_locked = true
      session.updated_at = now
      const saved = await this.flushPersistAgentSession(sessionId, session, this.liveAgentSessions.has(sessionId))
      return { session: saved }
    }

    if (action === 'pin') {
      const nextPin = payload.pinned !== undefined ? Boolean(payload.pinned) : !Boolean(session.pinned)
      session.pinned = nextPin
      const saved = await this.flushPersistAgentSession(sessionId, session, this.liveAgentSessions.has(sessionId))
      return { session: saved, pinned: nextPin }
    }

    if (['running', 'awaiting_approval'].includes(String(session.status || '')) && action !== 'branch_from') {
      throw new Error('当前对话正在生成中，请先点击停止再修改消息')
    }

    const msgs: Array<Record<string, any>> = Array.isArray(session.messages) ? [...session.messages] : []
    const msgId = String(payload.message_id || '').trim()
    const idx = msgs.findIndex((m) => String(m?.id || '') === msgId)
    if (idx < 0) throw new Error('目标消息不存在')

    if (action === 'delete_message') {
      if (payload.pair && msgs[idx]?.role === 'user' && msgs[idx + 1]?.role === 'assistant') {
        msgs.splice(idx, 2)
      } else {
        msgs.splice(idx, 1)
      }
      session.messages = msgs
      session.updated_at = now
      const saved = await this.flushPersistAgentSession(sessionId, session, false)
      return { session: saved }
    }

    if (action === 'truncate_from') {
      const target = msgs[idx]
      const retracted = {
        content: String(target?.content || ''),
        asset_ids: Array.isArray(target?.asset_ids) ? [...target.asset_ids] : [],
      }
      session.messages = msgs.slice(0, idx)
      session.status = 'idle'
      session.updated_at = now
      const saved = await this.flushPersistAgentSession(sessionId, session, false)
      return { session: saved, retracted }
    }

    if (action === 'branch_from') {
      const clonedMsgs = JSON.parse(JSON.stringify(msgs.slice(0, idx + 1)))
      for (const cm of clonedMsgs) {
        cm.id = randomId().slice(0, 12)
        if (cm.status === 'streaming') {
          cm.status = 'done'
          cm.thinking_done = true
        }
      }
      const newSid = randomId().slice(0, 16)
      const baseTitle = String(session.title || '新对话').replace(' (分支)', '').slice(0, 22)
      const branched: Record<string, any> = {
        id: newSid,
        title: `${baseTitle} (分支)`,
        has_topic: true,
        title_locked: true,
        pinned: false,
        engine: 'api',
        model: session.model || '',
        status: 'idle',
        created_at: now,
        updated_at: now,
        messages: clonedMsgs,
      }
      await this.db.put('agent_sessions', branched)
      return { session: branched }
    }

    throw new Error(`不支持的会话操作: ${action}`)
  }

  private async agentChat(payload: Record<string, any>) {
    const turnAction = String(payload.turn_action || 'send').trim().toLowerCase()
    if (!['send', 'edit', 'regenerate', 'continue'].includes(turnAction)) {
      throw new Error(`不支持的对话动作: ${turnAction}`)
    }
    const targetMsgId = String(payload.target_message_id || '').trim()
    const message = String(payload.message || '').trim()
    if ((turnAction === 'send' || turnAction === 'edit') && !message) throw new Error('请输入对话内容')
    const model = String(payload.model || '').trim()
    if (!model) throw new Error('请先选择一个对话模型')
    const reqSid = String(payload.session_id || '')
    if (['edit', 'regenerate', 'continue'].includes(turnAction) && reqSid) {
      const activeCur = this.liveAgentSessions.get(reqSid) || (await this.db.get('agent_sessions', reqSid) as Record<string, any> | undefined)
      if (activeCur && ['running', 'awaiting_approval'].includes(String(activeCur.status || ''))) {
        await this.cancelAgentSession(reqSid)
      }
    }
    const sid = reqSid || randomId().slice(0, 16)
    const now = nowIso()
    const existing = this.liveAgentSessions.get(sid) || (await this.db.get('agent_sessions', sid) as Record<string, any> | undefined)
    if (['edit', 'regenerate', 'continue'].includes(turnAction) && !existing) {
      throw new Error('对话不存在')
    }
    const greetings = new Set(['你好', '您好', 'hi', 'hello', 'hey', '嗨', '在吗', '测试'])
    const cleanInput = message.replace(/[!！?？.。,，~～]+$/g, '').trim()
    const isGreeting = !cleanInput || greetings.has(cleanInput.toLowerCase()) || cleanInput.length <= 2
    const autoTitle = isGreeting ? '新对话' : message.replace(/^(帮我|请帮我|请|我想|我要)\s*/, '').split(/[\n。！？!?；;]/)[0].trim().slice(0, 18) || message.slice(0, 18)
    const session: Record<string, any> = existing
      ? JSON.parse(JSON.stringify(existing))
      : {
          id: sid,
          title: autoTitle,
          has_topic: !isGreeting,
          pinned: false,
          engine: 'api',
          model,
          status: 'running',
          created_at: now,
          updated_at: now,
          messages: [],
        }
    if (existing && !session.has_topic && !session.title_locked && !isGreeting && message) {
      session.title = autoTitle
      session.has_topic = true
    }
    session.model = model
    session.status = 'running'
    session.updated_at = now

    let assistantId = randomId().slice(0, 12)
    let attachedAssets: string[] = Array.isArray(payload.asset_ids) ? payload.asset_ids.map(String).filter(Boolean) : []
    let continuePriorContent = ''
    let continuePriorThinking = ''
    const isContinue = turnAction === 'continue'
    const msgs: Array<Record<string, any>> = Array.isArray(session.messages) ? [...session.messages] : []

    if (turnAction === 'edit') {
      const idx = msgs.findIndex((m) => String(m?.id || '') === targetMsgId && m?.role === 'user')
      if (idx < 0) throw new Error('要编辑的用户消息不存在')
      const kept = msgs.slice(0, idx)
      kept.push({ id: targetMsgId, role: 'user', content: message, asset_ids: attachedAssets, created_at: now })
      kept.push({
        id: assistantId,
        role: 'assistant',
        engine: 'api',
        model,
        reasoning_effort: String(payload.reasoning_effort || 'auto'),
        status: 'streaming',
        thinking: '',
        thinking_done: false,
        thinking_seconds: 0,
        content: '',
        tool_calls: [],
        jobs: [],
        stopped: false,
        created_at: now,
      })
      session.messages = kept
    } else if (turnAction === 'regenerate') {
      let idx = msgs.findIndex((m) => String(m?.id || '') === targetMsgId)
      if (idx < 0) idx = msgs.length - 1
      if (idx < 0) throw new Error('未找到可重新生成的消息')
      let uIdx = idx
      if (msgs[idx]?.role !== 'user') {
        uIdx = -1
        for (let i = idx - 1; i >= 0; i -= 1) {
          if (msgs[i]?.role === 'user') {
            uIdx = i
            break
          }
        }
      }
      if (uIdx < 0) throw new Error('未找到上一条用户提问，无法重新生成')
      attachedAssets = Array.isArray(msgs[uIdx]?.asset_ids) ? msgs[uIdx].asset_ids.map(String).filter(Boolean) : []
      const kept = msgs.slice(0, uIdx + 1)
      kept.push({
        id: assistantId,
        role: 'assistant',
        engine: 'api',
        model,
        reasoning_effort: String(payload.reasoning_effort || 'auto'),
        status: 'streaming',
        thinking: '',
        thinking_done: false,
        thinking_seconds: 0,
        content: '',
        tool_calls: [],
        jobs: [],
        stopped: false,
        created_at: now,
      })
      session.messages = kept
    } else if (turnAction === 'continue') {
      let idx = msgs.findIndex((m) => String(m?.id || '') === targetMsgId && m?.role === 'assistant')
      if (idx < 0) {
        for (let i = msgs.length - 1; i >= 0; i -= 1) {
          if (msgs[i]?.role === 'assistant') {
            idx = i
            break
          }
        }
      }
      if (idx < 0) throw new Error('未找到可继续生成的回复')
      for (let i = idx - 1; i >= 0; i -= 1) {
        if (msgs[i]?.role === 'user') {
          attachedAssets = Array.isArray(msgs[i]?.asset_ids) ? msgs[i].asset_ids.map(String).filter(Boolean) : []
          break
        }
      }
      const kept = msgs.slice(0, idx + 1)
      const targetA = kept[idx]
      const rawPrev = String(targetA?.content || '')
      continuePriorContent = rawPrev.trim() === '已停止生成' ? '' : rawPrev
      continuePriorThinking = String(targetA?.thinking || '')
      assistantId = String(targetA.id)
      Object.assign(targetA, {
        engine: 'api',
        model,
        reasoning_effort: String(payload.reasoning_effort || 'auto'),
        status: 'streaming',
        stopped: false,
        is_error: false,
        content: continuePriorContent,
      })
      session.messages = kept
    } else {
      msgs.push({ id: randomId().slice(0, 12), role: 'user', content: message, asset_ids: attachedAssets, created_at: now })
      msgs.push({
        id: assistantId,
        role: 'assistant',
        engine: 'api',
        model,
        reasoning_effort: String(payload.reasoning_effort || 'auto'),
        status: 'streaming',
        thinking: '',
        thinking_done: false,
        thinking_seconds: 0,
        content: '',
        tool_calls: [],
        jobs: [],
        stopped: false,
        created_at: now,
      })
      session.messages = msgs
    }

    this.liveAgentSessions.set(sid, session)
    await this.db.put('agent_sessions', JSON.parse(JSON.stringify(session)))
    const controller = new AbortController()
    this.agentAborters.set(sid, controller)
    void this.runBrowserAgentTurn(sid, assistantId, model, payload.connection_id, controller, Boolean(payload.auto_approve), {
      reasoningEffort: String(payload.reasoning_effort || 'auto'),
      preferredImageModel: String(payload.preferred_image_model || ''),
      preferredImageConn: String(payload.preferred_image_connection_id || ''),
      preferredVideoModel: String(payload.preferred_video_model || ''),
      preferredVideoConn: String(payload.preferred_video_connection_id || ''),
      attachedAssets,
      isContinue,
      continuePriorContent,
      continuePriorThinking,
    }).finally(() => {
      if (this.agentAborters.get(sid) === controller) this.agentAborters.delete(sid)
    })
    return JSON.parse(JSON.stringify(session))
  }

  private async blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(reader.error || new Error('读取图片失败'))
      reader.readAsDataURL(blob)
    })
  }

  private async runBrowserAgentTurn(
    sessionId: string,
    assistantId: string,
    model: string,
    connectionId: unknown,
    controller: AbortController,
    initialAutoApprove = false,
    extra: {
      reasoningEffort?: string
      preferredImageModel?: string
      preferredImageConn?: string
      preferredVideoModel?: string
      preferredVideoConn?: string
      attachedAssets?: string[]
      isContinue?: boolean
      continuePriorContent?: string
      continuePriorThinking?: string
    } = {},
  ) {
    const getLiveSess = async () => {
      let s = this.liveAgentSessions.get(sessionId)
      if (!s) {
        const fromDb = await this.db.get('agent_sessions', sessionId) as Record<string, any> | undefined
        if (fromDb) {
          s = fromDb
          this.liveAgentSessions.set(sessionId, s)
        }
      }
      return s
    }

    const pushLivePatch = (patch: Record<string, any>, flushDisk = false) => {
      const s = this.liveAgentSessions.get(sessionId)
      if (!s) return
      const target = (s.messages || []).find((m: any) => m.id === assistantId)
      if (target) Object.assign(target, patch)
      s.updated_at = nowIso()
      this.emitAgentEvent(sessionId, {
        type: 'message_patch',
        session_id: sessionId,
        session_status: String(s.status || 'running'),
        message_id: assistantId,
        patch: target
          ? {
              status: target.status || 'streaming',
              thinking: target.thinking || '',
              thinking_done: Boolean(target.thinking_done),
              thinking_seconds: target.thinking_seconds || 0,
              content: target.content || '',
              tool_calls: Array.isArray(target.tool_calls) ? [...target.tool_calls] : [],
              jobs: Array.isArray(target.jobs) ? [...target.jobs] : [],
              stopped: Boolean(target.stopped),
              is_error: Boolean(target.is_error),
            }
          : patch,
      })
      if (flushDisk) {
        void this.flushPersistAgentSession(sessionId, s, true)
      } else {
        this.schedulePersistAgentSession(sessionId, s, 900)
      }
    }

    try {
      const { connection, apiKey } = await this.resolveConnection(connectionId, model)
      const session = await getLiveSess()
      if (!session) return
      const snap = await this.settingsSnapshot()
      const preferredImg = extra.preferredImageModel
        || snap.keyring?.image_models?.[0]
        || DEFAULT_MODEL
      const preferredVid = extra.preferredVideoModel
        || snap.keyring?.video_models?.[0]
        || 'seedance2.6-flash'
      const tools = [
        {
          type: 'function',
          function: {
            name: 'fetch_webpage',
            description: '读取指定公网 http/https 网页的正文内容',
            parameters: {
              type: 'object',
              properties: { url: { type: 'string' } },
              required: ['url'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'search_prompt_library',
            description: '检索内置精选提示词库模板（如手绘地图、海报、摄影等）',
            parameters: {
              type: 'object',
              properties: { keyword: { type: 'string' }, limit: { type: 'integer' } },
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'generate_image',
            description: '在工作台中提交图片生成或参考图高保真编辑任务（异步立即返回任务卡片）。支持传入 reference_asset_ids 进行原图改字、去文字、局部修改与角色保持；Banana 3 系列支持 8K、background="transparent" 透明底与多图层拆解、SVG；gpt-image-2.6 支持 SVG 与 GIF 动图。',
            parameters: {
              type: 'object',
              properties: {
                prompt: { type: 'string', description: '详细的画面描述提示词；改图/改字时请锚定 @图1 仅描述增量修改并要求其余区域与 @图1 保持 100% 一致' },
                model: { type: 'string', description: '可选图像模型 ID' },
                aspect_ratio: { type: 'string', description: '可选画面比例，如 1:1、16:9、9:16、4:3、3:4、3:2、2:3、21:9、1:4、4:1、1:8、8:1；改图时若不改画幅请传原图比例或留空' },
                resolution: { type: 'string', enum: ['512', '1K', '2K', '3K', '4K', '8K'], description: '清晰度档位，默认 1K（Banana 3 支持 8K）' },
                output_format: { type: 'string', enum: ['auto', 'png', 'jpeg', 'webp', 'gif', 'svg'], description: '输出格式' },
                background: { type: 'string', enum: ['auto', 'transparent', 'opaque'], description: '背景透明度（transparent 生成透明底 PNG 贴纸或分层素材）' },
                frame_count: { type: 'integer', description: '可选：GIF 帧数（2-64，仅 output_format=gif 生效）' },
                frame_duration_ms: { type: 'integer', description: '可选：GIF 单帧间隔毫秒（20-2000，仅 output_format=gif 生效）' },
                count: { type: 'integer', description: '生成张数 (1-8)，默认 1' },
                reference_asset_ids: {
                  type: 'array',
                  items: { type: 'string' },
                  description: '必传（图生图/改图/改字/去文字/局部修改/保持角色一致）：需要发给生图模型的原图或参考图作品 ID 列表（按 @图1、@图2 顺序排列）',
                },
                reference_images: {
                  type: 'array',
                  items: { type: 'string' },
                  description: '可选：公网 HTTPS 参考图片 URL 列表',
                },
                use_reference_images: {
                  type: 'boolean',
                  description: '默认 true；仅当对话历史中有图片但用户明确要求【完全不参考原图、全新独立文生图】时才设为 false',
                },
              },
              required: ['prompt'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'list_studio_assets',
            description: '查看工作台近期图片与视频作品列表（获取作品 ID、模型、比例与提示词）',
            parameters: {
              type: 'object',
              properties: {
                media_type: { type: 'string', enum: ['all', 'image', 'video'] },
                limit: { type: 'integer' },
              },
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'generate_video',
            description: '提交视频生成、编辑、续拍延长或 2 倍视频超分任务（支持文生视频、参考图、首尾帧、参考视频与参考音频）',
            parameters: {
              type: 'object',
              properties: {
                prompt: { type: 'string', description: '视频运镜、动作与光影提示词（视频超分可省略）' },
                model: { type: 'string', description: '可选视频模型 ID' },
                task_mode: { type: 'string', enum: ['generate', 'edit', 'extend', 'upscale'], description: '模式：generate 常规生成、edit 视频编辑、extend 续拍延长、upscale 2倍超分' },
                seconds: { type: 'integer', description: '视频时长秒数（部分模型支持 -1 自动时长）' },
                resolution: { type: 'string', enum: ['360p', '480p', '720p', '768p', '1080p', '1088p', '1440p', '2k', '4k'] },
                aspect_ratio: { type: 'string', description: '画幅比例（如 16:9、9:16、1:1、4:3、3:4、21:9）' },
                reference_asset_ids: { type: 'array', items: { type: 'string' }, description: '工作台图片作品 ID 列表' },
                reference_images: { type: 'array', items: { type: 'string' }, description: '公网 HTTPS 参考图片 URL 列表' },
                reference_video_asset_ids: { type: 'array', items: { type: 'string' }, description: '工作台视频作品 ID 列表' },
                reference_videos: { type: 'array', items: { type: 'string' }, description: '公网 HTTPS 参考视频 URL 列表' },
                reference_audios: { type: 'array', items: { type: 'string' }, description: '公网 HTTPS 参考音频 URL 列表' },
                last_frame: { type: 'string', description: '可选尾帧图片 HTTPS URL' },
                generate_audio: { type: 'boolean', description: '可选：原生音频开关' },
                mute_voice: { type: 'boolean', description: '可选：人物静音开关' },
                style: { type: 'integer', description: 'MiniMax 戏剧风格（1/2 文戏，3/4 武戏）' },
                seed: { type: 'integer', description: '随机种子（0-2147483647）' },
              },
              required: ['prompt'],
            },
          },
        },
      ]
      const rawHistory = (session.messages || [])
        .filter((m: any) => m.id !== assistantId && (String(m.content || '').trim() || (Array.isArray(m.asset_ids) && m.asset_ids.length) || (Array.isArray(m.jobs) && m.jobs.length)) && !m.is_error)
        .slice(-14)
      const latestUserEntry = [...rawHistory].reverse().find((m: any) => m.role === 'user')
      const latestUserText = String(latestUserEntry?.content || '')
      const rawTurnAttached = Array.isArray(extra.attachedAssets) && extra.attachedAssets.length
        ? extra.attachedAssets
        : (Array.isArray(latestUserEntry?.asset_ids) ? latestUserEntry.asset_ids : [])
      const currentTurnImageIds: string[] = []
      const currentTurnVideoIds: string[] = []
      for (const rawAid of rawTurnAttached) {
        const aid = String(rawAid || '').trim()
        if (!aid) continue
        const rec = await this.db.get('images', aid) as StoredImage | undefined
        if (rec?.media_type === 'video') {
          if (!currentTurnVideoIds.includes(aid)) currentTurnVideoIds.push(aid)
        } else if (!currentTurnImageIds.includes(aid)) {
          currentTurnImageIds.push(aid)
        }
      }
      const priorMessagesBeforeTurn = rawHistory.length >= 1 && rawHistory[rawHistory.length - 1]?.role === 'user'
        ? rawHistory.slice(0, -1)
        : rawHistory
      const fallbackSessionImageIds = await this.mostRecentSessionImageIds(priorMessagesBeforeTurn, assistantId)

      let hasVideoOrYoutubeInHistory = false
      const historyMsgs: Array<Record<string, any>> = []
      for (let hIdx = 0; hIdx < rawHistory.length; hIdx += 1) {
        const m = rawHistory[hIdx]
        const rawText = String(m.content || '').trim()
        if (m.role === 'user' && YOUTUBE_URL_RE.test(rawText)) {
          hasVideoOrYoutubeInHistory = true
        }
        YOUTUBE_URL_RE.lastIndex = 0
        if (m.role === 'user' && Array.isArray(m.asset_ids) && m.asset_ids.length) {
          const parts: Array<Record<string, any>> = []
          const imgDescs: string[] = []
          const vidDescs: string[] = []
          for (let aIdx = 0; aIdx < Math.min(8, m.asset_ids.length); aIdx += 1) {
            const aid = String(m.asset_ids[aIdx] || '').trim()
            if (!aid) continue
            const rec = await this.db.get('images', aid) as StoredImage | undefined
            if (rec?.media_type === 'video') {
              hasVideoOrYoutubeInHistory = true
              vidDescs.push(`@视频${vidDescs.length + 1}=${aid}`)
            } else {
              const ratioHint = await this.inferAssetRatio(aid)
              imgDescs.push(`@图${imgDescs.length + 1}=${aid}${ratioHint ? ` (原图比例 ${ratioHint})` : ''}`)
            }
          }
          const annotatedUserText = [
            rawText,
            imgDescs.length
              ? `[本轮用户附带参考图作品 ID: ${imgDescs.join(', ')}；如需基于原图改图/改字/保持一致，必须在 generate_image 的 reference_asset_ids 中传入对应 ID]`
              : '',
            vidDescs.length
              ? `[本轮用户附带视频作品 ID: ${vidDescs.join(', ')}；你可以直接观看并理解该视频画面与运镜内容（识视频），如需续拍/编辑/超分也可传入 generate_video 的 reference_video_asset_ids]`
              : '',
          ].filter(Boolean).join('\n\n')
          if (annotatedUserText) parts.push({ type: 'text', text: annotatedUserText })
          for (const aid of m.asset_ids.slice(0, 4)) {
            const assetRec = await this.db.get('images', String(aid)) as StoredImage | undefined
            if (assetRec?.blob && assetRec.blob.size) {
              try {
                if (assetRec.media_type === 'video' && assetRec.blob.size <= 35 * 1024 * 1024) {
                  const vdurl = await this.blobToDataUrl(assetRec.blob)
                  if (vdurl.startsWith('data:video/')) {
                    parts.push({ type: 'video_url', video_url: { url: vdurl } })
                  }
                } else if (assetRec.media_type !== 'video') {
                  const durl = await this.blobToDataUrl(assetRec.blob)
                  if (durl.startsWith('data:image/')) {
                    parts.push({ type: 'image_url', image_url: { url: durl } })
                  }
                }
              } catch {}
            }
          }
          historyMsgs.push({ role: 'user', content: parts.length > 1 ? parts : annotatedUserText })
        } else if (m.role === 'assistant' && Array.isArray(m.jobs) && m.jobs.length) {
          const genDescs: string[] = []
          for (const jref of m.jobs) {
            if (!jref?.id || jref.media_type === 'video') continue
            const jRec = await this.db.get('jobs', String(jref.id)) as Record<string, any> | undefined
            const imgs = Array.isArray(jRec?.result?.images) ? jRec.result.images : []
            for (const gImg of imgs.slice(0, 4)) {
              const gid = String(gImg?.id || '').trim()
              if (!gid) continue
              const rHint = (await this.inferAssetRatio(gid)) || String(jref.aspect_ratio || '')
              genDescs.push(`${gid}${rHint ? ` (比例 ${rHint})` : ''}`)
            }
          }
          const annotatedAssistantText = [
            rawText,
            genDescs.length
              ? `[本轮已生成图片作品 ID: ${genDescs.join(', ')}；若用户后续要求在此生成图基础上改字/改细节，请将该 ID 传入 generate_image 的 reference_asset_ids]`
              : '',
          ].filter(Boolean).join('\n\n')
          historyMsgs.push({ role: 'assistant', content: annotatedAssistantText })
        } else {
          historyMsgs.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: rawText })
        }
      }
      if (extra.isContinue && extra.continuePriorContent) {
        historyMsgs.push({ role: 'assistant', content: extra.continuePriorContent })
        historyMsgs.push({
          role: 'user',
          content: '请紧接你上一条回答末尾截断处直接继续往下输出，不要重复前文已输出内容，不要加开头寒暄，若前文在代码块内中断请自然闭合或续写。',
        })
      }
      const systemPrompt = (
        '你是「小恐龙 Agent」，小恐龙工作台内置的多模态创作助手，可自然解答问题、识图与识视频、读取网页、检索提示词库、查看工作台作品，并在用户需要时调用 generate_image 生图/改图、调用 generate_video 出视频。\n'
        + '重要规则：\n'
        + '1. 【参考图透传与高保真改图/改字（必须严格执行）】：对话中用户附带的图片与之前轮次生成的图片都带有作品 ID（如 `[本轮用户附带参考图作品 ID: @图1=xxx]` 或 `[本轮已生成图片作品 ID: yyy]`）。只要用户本轮上传了图片要求生图/改图，或在多轮追问中要求修改对话里的图片/上一轮刚生成的图（如改字、去文字、换背景、微调细节、保持角色或构图一致），调用 `generate_image` 时**必须将目标图片 ID 填入 `reference_asset_ids`**（按 `@图1`、`@图2` 顺序），把真实原图发给生图模型！仅当用户明确要求“完全不参考原图、全新画一个无关主题”时才设 `use_reference_images: false`。\n'
        + '2. 当执行**改图、改字、去文字/去水印、局部修改**（`reference_asset_ids` 非空）时，**严禁把 `prompt` 写成脱离原图的泛泛文生图描述**！必须锚定 `@图1` 编写「高保持度增量修改指令」：① 明确仅将哪个具体位置的原文字/原元素修改为什么新内容（字体风格、字号透视与排版融入原画面）；② 明确要求“其余人物五官神态、姿态服饰、主体结构、排版构图、背景细节、光影色调与画风笔触必须与原图 @图1 保持 100% 一致，禁止重绘或改动任何未提及的区域”。除非用户明确要求改变画幅比例，否则保持原图比例（或留空 `aspect_ratio` 由工作台自动匹配）。\n'
        + '3. 当用户需要生成多张独立图片（如 2 张、4 张）时，通过 `generate_image` 的 `count` 参数控制并发张数；此时 `prompt` 只描述单张独立画面的主体与构图，切勿在 `prompt` 内写“生成4张图/四宫格拼图”（除非用户明确要求单张多宫格拼图）。\n'
        + '4. 支持透明底贴纸/分层素材（`background="transparent"`）、超清 8K（Banana 3 系列 `resolution="8K"`）、矢量图（`output_format="svg"`）与循环动图（`output_format="gif"`）。普通问答请用清晰简洁的 Markdown 排版。'
      )
      const messages: Array<Record<string, any>> = [
        { role: 'system', content: systemPrompt },
        ...historyMsgs,
      ]
      const createdJobs: Array<Record<string, any>> = []
      const traces: Array<Record<string, any>> = []
      let accumulatedText = extra.isContinue ? String(extra.continuePriorContent || '') : ''
      let accumulatedThinking = extra.isContinue ? String(extra.continuePriorThinking || '') : ''

      const effort = String(extra.reasoningEffort || 'auto').toLowerCase()
      const configuredChatProto = String(connection.chat_protocol || 'auto').toLowerCase()
      const lowerBase = String(connection.base_url || '').toLowerCase()
      let activeChatProto: 'openai-chat' | 'openai-responses' | 'gemini-native' | 'anthropic-messages' = (() => {
        if (configuredChatProto === 'gemini-native' || configuredChatProto === 'anthropic-messages' || configuredChatProto === 'openai-responses' || configuredChatProto === 'openai-chat') {
          return configuredChatProto
        }
        if (lowerBase.includes('googleapis.com')) return 'gemini-native'
        if (lowerBase.includes('anthropic.com')) return 'anthropic-messages'
        if (hasVideoOrYoutubeInHistory && /^gemini-/i.test(model)) return 'gemini-native'
        return 'openai-chat'
      })()

      for (let step = 0; step < 4; step += 1) {
        const stepTimeoutCtrl = new AbortController()
        const onOuterAbort = () => stepTimeoutCtrl.abort()
        controller.signal.addEventListener('abort', onOuterAbort, { once: true })
        const stepTimer = window.setTimeout(() => stepTimeoutCtrl.abort(), 110_000)

        let stepRaw = ''
        let stepReasoning = ''
        const toolAccum = new Map<number, { id: string; type: string; thoughtSignature?: string; function: { name: string; arguments: string } }>()
        let thinkStart = 0

        const flushLiveUi = (nowMs = performance.now()) => {
          const joinedContent = (extra.isContinue && step === 0 && accumulatedText)
            ? `${accumulatedText}${stepRaw}`
            : [accumulatedText, stepRaw].filter(Boolean).join('\n\n')
          pushLivePatch({
            thinking: [accumulatedThinking, stepReasoning].filter(Boolean).join('\n\n'),
            thinking_seconds: thinkStart ? Math.round((nowMs - thinkStart) / 100) / 10 : 0,
            thinking_done: Boolean(stepRaw || toolAccum.size),
            content: joinedContent,
          }, false)
        }

        try {
          if (activeChatProto === 'gemini-native') {
            const fnCallNameById = new Map<string, string>()
            const geminiContents: Array<Record<string, any>> = []
            for (const m of messages) {
              if (m.role === 'system') continue
              if (m.role === 'user') {
                const gParts: Array<Record<string, any>> = []
                const items = Array.isArray(m.content) ? m.content : [{ type: 'text', text: String(m.content || '') }]
                for (const it of items) {
                  if (it?.type === 'text' && it.text) {
                    const ytMatches = Array.from(String(it.text).matchAll(YOUTUBE_URL_RE))
                    for (const ym of ytMatches) {
                      gParts.push({ fileData: { mimeType: 'video/mp4', fileUri: ym[0] } })
                    }
                    gParts.push({ text: String(it.text) })
                  } else if ((it?.type === 'image_url' && it.image_url?.url) || (it?.type === 'video_url' && it.video_url?.url)) {
                    const durl = String(it.image_url?.url || it.video_url?.url || '')
                    if (durl.startsWith('data:')) {
                      const [hdr, b64] = durl.split(',', 2)
                      gParts.push({ inlineData: { mimeType: hdr.match(/^data:([^;]+)/)?.[1] || 'image/png', data: b64 } })
                    }
                  }
                }
                if (gParts.length) geminiContents.push({ role: 'user', parts: gParts })
              } else if (m.role === 'assistant') {
                const gParts: Array<Record<string, any>> = []
                if (m.content) gParts.push({ text: String(m.content) })
                if (Array.isArray(m.tool_calls)) {
                  for (const tc of m.tool_calls) {
                    const tName = String(tc?.function?.name || '')
                    if (tc?.id && tName) fnCallNameById.set(String(tc.id), tName)
                    const parsedArgs = (() => { try { return JSON.parse(tc?.function?.arguments || '{}') } catch { return {} } })()
                    gParts.push({
                      functionCall: { name: tName, args: parsedArgs },
                      ...(tc?.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
                    })
                  }
                }
                if (gParts.length) geminiContents.push({ role: 'model', parts: gParts })
              } else if (m.role === 'tool') {
                const fnName = fnCallNameById.get(String(m.tool_call_id || '')) || 'tool'
                const parsedResp = (() => { try { return JSON.parse(m.content || '{}') } catch { return { result: String(m.content || '') } } })()
                const respPart = { functionResponse: { name: fnName, response: parsedResp } }
                const prev = geminiContents[geminiContents.length - 1]
                if (prev && prev.role === 'user' && Array.isArray(prev.parts) && prev.parts.every((p: any) => Boolean(p.functionResponse))) {
                  prev.parts.push(respPart)
                } else {
                  geminiContents.push({ role: 'user', parts: [respPart] })
                }
              }
            }
            const gBody: Record<string, any> = {
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: geminiContents,
              tools: [{ functionDeclarations: tools.map((t) => t.function) }],
            }
            if (effort && effort !== 'auto') {
              const gLevel = ['xhigh', 'max', 'ultra', 'high'].includes(effort) ? 'HIGH' : effort === 'medium' ? 'MEDIUM' : 'LOW'
              gBody.generationConfig = { thinkingConfig: { includeThoughts: true, thinkingLevel: gLevel } }
            }
            let gRes = await fetch(apiUrl(connection.base_url, `/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`), {
              method: 'POST',
              headers: geminiAuthHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' }),
              body: JSON.stringify(gBody),
              credentials: authCredentials(connection.base_url),
              signal: stepTimeoutCtrl.signal,
            })
            if (!gRes.ok && gBody.generationConfig && [400, 422].includes(gRes.status)) {
              delete gBody.generationConfig
              gRes = await fetch(apiUrl(connection.base_url, `/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`), {
                method: 'POST',
                headers: geminiAuthHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' }),
                body: JSON.stringify(gBody),
                credentials: authCredentials(connection.base_url),
                signal: stepTimeoutCtrl.signal,
              })
            }
            if (!gRes.ok) {
              if (configuredChatProto === 'auto' && step === 0 && [404, 405, 501].includes(gRes.status)) {
                activeChatProto = 'openai-chat'
              } else {
                throw await responseError(gRes)
              }
            } else {
              const consumeGeminiChunk = (chunk: any) => {
                const parts = chunk?.candidates?.[0]?.content?.parts
                if (!Array.isArray(parts)) return
                for (const p of parts) {
                  if (p?.thought && typeof p.text === 'string' && p.text) {
                    if (!thinkStart) thinkStart = performance.now()
                    stepReasoning += p.text
                  } else if (typeof p?.text === 'string' && p.text) {
                    stepRaw += p.text
                  } else if (p?.functionCall?.name) {
                    const idx = toolAccum.size
                    toolAccum.set(idx, {
                      id: `call_${randomId().slice(0, 8)}`,
                      type: 'function',
                      ...(p.thoughtSignature ? { thoughtSignature: String(p.thoughtSignature) } : {}),
                      function: {
                        name: String(p.functionCall.name),
                        arguments: JSON.stringify(p.functionCall.args || {}),
                      },
                    })
                  }
                }
              }
              const gCtype = (gRes.headers.get('Content-Type') || '').toLowerCase()
              if (gCtype.includes('text/event-stream') && gRes.body) {
                const reader = gRes.body.getReader()
                let buf = ''
                let lastFlush = 0
                while (true) {
                  const { value, done } = await reader.read()
                  if (done) break
                  buf += decoder.decode(value, { stream: true })
                  const lines = buf.split('\n')
                  buf = lines.pop() || ''
                  for (const rawLine of lines) {
                    const line = rawLine.trim()
                    if (!line.startsWith('data:')) continue
                    const dataStr = line.slice(5).trim()
                    if (!dataStr || dataStr === '[DONE]') continue
                    try { consumeGeminiChunk(JSON.parse(dataStr)) } catch {}
                  }
                  const nowMs = performance.now()
                  if (nowMs - lastFlush >= 16) {
                    lastFlush = nowMs
                    flushLiveUi(nowMs)
                  }
                }
              } else {
                const gData = await gRes.json()
                if (Array.isArray(gData)) gData.forEach(consumeGeminiChunk)
                else consumeGeminiChunk(gData)
              }
            }
          }

          if (activeChatProto === 'anthropic-messages') {
            const anthMsgs: Array<Record<string, any>> = []
            for (const m of messages) {
              if (m.role === 'system') continue
              if (m.role === 'user') {
                const blocks: Array<Record<string, any>> = []
                const items = Array.isArray(m.content) ? m.content : [{ type: 'text', text: String(m.content || '') }]
                for (const it of items) {
                  if (it?.type === 'text' && it.text) blocks.push({ type: 'text', text: String(it.text) })
                  else if (it?.type === 'image_url' && String(it.image_url?.url || '').startsWith('data:image/')) {
                    const [hdr, b64] = String(it.image_url.url).split(',', 2)
                    blocks.push({ type: 'image', source: { type: 'base64', media_type: hdr.match(/^data:([^;]+)/)?.[1] || 'image/png', data: b64 } })
                  }
                }
                if (blocks.length) anthMsgs.push({ role: 'user', content: blocks })
              } else if (m.role === 'assistant') {
                const blocks: Array<Record<string, any>> = []
                if (m.content) blocks.push({ type: 'text', text: String(m.content) })
                if (Array.isArray(m.tool_calls)) {
                  for (const tc of m.tool_calls) {
                    const parsedInput = (() => { try { return JSON.parse(tc?.function?.arguments || '{}') } catch { return {} } })()
                    blocks.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input: parsedInput })
                  }
                }
                if (blocks.length) anthMsgs.push({ role: 'assistant', content: blocks })
              } else if (m.role === 'tool') {
                const resBlock = { type: 'tool_result', tool_use_id: m.tool_call_id, content: String(m.content || '') }
                const prev = anthMsgs[anthMsgs.length - 1]
                if (prev && prev.role === 'user' && Array.isArray(prev.content) && prev.content.every((b: any) => b.type === 'tool_result')) {
                  prev.content.push(resBlock)
                } else {
                  anthMsgs.push({ role: 'user', content: [resBlock] })
                }
              }
            }
            const anthTools = tools.map((t) => ({
              name: t.function.name,
              description: t.function.description,
              input_schema: t.function.parameters,
            }))
            const anthBody: Record<string, any> = {
              model,
              max_tokens: 8192,
              system: systemPrompt,
              messages: anthMsgs,
              tools: anthTools,
              stream: true,
            }
            if (step === 0 && effort && effort !== 'auto') {
              const budget = ['xhigh', 'max', 'ultra'].includes(effort) ? 6144 : effort === 'high' ? 4096 : 2048
              anthBody.thinking = { type: 'enabled', budget_tokens: budget }
            }
            let aRes = await fetch(apiUrl(connection.base_url, '/v1/messages'), {
              method: 'POST',
              headers: anthropicAuthHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' }),
              body: JSON.stringify(anthBody),
              credentials: authCredentials(connection.base_url),
              signal: stepTimeoutCtrl.signal,
            })
            if (!aRes.ok && anthBody.thinking && [400, 422].includes(aRes.status)) {
              delete anthBody.thinking
              aRes = await fetch(apiUrl(connection.base_url, '/v1/messages'), {
                method: 'POST',
                headers: anthropicAuthHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' }),
                body: JSON.stringify(anthBody),
                credentials: authCredentials(connection.base_url),
                signal: stepTimeoutCtrl.signal,
              })
            }
            if (!aRes.ok) throw await responseError(aRes)
            const aCtype = (aRes.headers.get('Content-Type') || '').toLowerCase()
            if (aCtype.includes('text/event-stream') && aRes.body) {
              const reader = aRes.body.getReader()
              let buf = ''
              let lastFlush = 0
              while (true) {
                const { value, done } = await reader.read()
                if (done) break
                buf += decoder.decode(value, { stream: true })
                const lines = buf.split('\n')
                buf = lines.pop() || ''
                for (const rawLine of lines) {
                  const line = rawLine.trim()
                  if (!line.startsWith('data:')) continue
                  const dataStr = line.slice(5).trim()
                  if (!dataStr || dataStr === '[DONE]') continue
                  try {
                    const ev = JSON.parse(dataStr)
                    if (ev?.type === 'content_block_start' && ev.content_block?.type === 'tool_use') {
                      const idx = Number(ev.index || 0)
                      toolAccum.set(idx, {
                        id: String(ev.content_block.id || `call_${randomId().slice(0, 8)}`),
                        type: 'function',
                        function: { name: String(ev.content_block.name || ''), arguments: '' },
                      })
                    } else if (ev?.type === 'content_block_delta') {
                      const d = ev.delta || {}
                      if (d.type === 'thinking_delta' && d.thinking) {
                        if (!thinkStart) thinkStart = performance.now()
                        stepReasoning += String(d.thinking)
                      } else if (d.type === 'text_delta' && d.text) {
                        stepRaw += String(d.text)
                      } else if (d.type === 'input_json_delta' && d.partial_json) {
                        const cur = toolAccum.get(Number(ev.index || 0))
                        if (cur) cur.function.arguments += String(d.partial_json)
                      }
                    }
                  } catch {}
                }
                const nowMs = performance.now()
                if (nowMs - lastFlush >= 16) {
                  lastFlush = nowMs
                  flushLiveUi(nowMs)
                }
              }
            } else {
              const aData = await aRes.json()
              for (const blk of Array.isArray(aData?.content) ? aData.content : []) {
                if (blk?.type === 'thinking' && blk.thinking) stepReasoning += String(blk.thinking)
                else if (blk?.type === 'text' && blk.text) stepRaw += String(blk.text)
                else if (blk?.type === 'tool_use' && blk.name) {
                  toolAccum.set(toolAccum.size, {
                    id: String(blk.id || `call_${randomId().slice(0, 8)}`),
                    type: 'function',
                    function: { name: String(blk.name), arguments: JSON.stringify(blk.input || {}) },
                  })
                }
              }
            }
          } else if (activeChatProto === 'openai-responses') {
            const respInput: Array<Record<string, any>> = []
            for (const m of messages) {
              if (m.role === 'system') continue
              if (m.role === 'user') {
                if (Array.isArray(m.content)) {
                  const blocks: Array<Record<string, any>> = []
                  for (const it of m.content) {
                    if (it?.type === 'text' && it.text) blocks.push({ type: 'input_text', text: String(it.text) })
                    else if (it?.type === 'image_url' && it.image_url?.url) blocks.push({ type: 'input_image', image_url: String(it.image_url.url) })
                  }
                  if (blocks.length) respInput.push({ role: 'user', content: blocks })
                } else {
                  respInput.push({ role: 'user', content: String(m.content || '') })
                }
              } else if (m.role === 'assistant') {
                if (m.content) respInput.push({ role: 'assistant', content: String(m.content) })
                if (Array.isArray(m.tool_calls)) {
                  for (const tc of m.tool_calls) {
                    respInput.push({
                      type: 'function_call',
                      call_id: tc.id,
                      name: tc.function.name,
                      arguments: tc.function.arguments || '{}',
                    })
                  }
                }
              } else if (m.role === 'tool') {
                respInput.push({
                  type: 'function_call_output',
                  call_id: m.tool_call_id,
                  output: String(m.content || ''),
                })
              }
            }
            const respTools = tools.map((t) => ({
              type: 'function',
              name: t.function.name,
              description: t.function.description,
              parameters: t.function.parameters,
            }))
            const rBody: Record<string, any> = {
              model,
              instructions: systemPrompt,
              input: respInput,
              tools: respTools,
              stream: true,
            }
            if (effort && effort !== 'auto') {
              rBody.reasoning = { effort: ['xhigh', 'max', 'ultra'].includes(effort) ? 'high' : effort, summary: 'auto' }
            }
            let rRes = await fetch(apiUrl(connection.base_url, '/v1/responses'), {
              method: 'POST',
              headers: authHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' }),
              body: JSON.stringify(rBody),
              credentials: authCredentials(connection.base_url),
              signal: stepTimeoutCtrl.signal,
            })
            if (!rRes.ok && rBody.reasoning && [400, 422].includes(rRes.status)) {
              delete rBody.reasoning
              rRes = await fetch(apiUrl(connection.base_url, '/v1/responses'), {
                method: 'POST',
                headers: authHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' }),
                body: JSON.stringify(rBody),
                credentials: authCredentials(connection.base_url),
                signal: stepTimeoutCtrl.signal,
              })
            }
            if (!rRes.ok) throw await responseError(rRes)
            const rCtype = (rRes.headers.get('Content-Type') || '').toLowerCase()
            if (rCtype.includes('text/event-stream') && rRes.body) {
              const reader = rRes.body.getReader()
              let buf = ''
              let lastFlush = 0
              while (true) {
                const { value, done } = await reader.read()
                if (done) break
                buf += decoder.decode(value, { stream: true })
                const lines = buf.split('\n')
                buf = lines.pop() || ''
                for (const rawLine of lines) {
                  const line = rawLine.trim()
                  if (!line.startsWith('data:')) continue
                  const dataStr = line.slice(5).trim()
                  if (!dataStr || dataStr === '[DONE]') continue
                  try {
                    const ev = JSON.parse(dataStr)
                    if (ev?.type === 'response.output_text.delta' && ev.delta) {
                      stepRaw += String(ev.delta)
                    } else if ((ev?.type === 'response.reasoning_summary_text.delta' || ev?.type === 'response.reasoning_text.delta') && ev.delta) {
                      if (!thinkStart) thinkStart = performance.now()
                      stepReasoning += String(ev.delta)
                    } else if (ev?.type === 'response.output_item.done' && ev.item?.type === 'function_call') {
                      const idx = Number(ev.output_index ?? toolAccum.size)
                      toolAccum.set(idx, {
                        id: String(ev.item.call_id || ev.item.id || `call_${randomId().slice(0, 8)}`),
                        type: 'function',
                        function: { name: String(ev.item.name || ''), arguments: String(ev.item.arguments || '{}') },
                      })
                    }
                  } catch {}
                }
                const nowMs = performance.now()
                if (nowMs - lastFlush >= 16) {
                  lastFlush = nowMs
                  flushLiveUi(nowMs)
                }
              }
            } else {
              const rData = await rRes.json()
              for (const item of Array.isArray(rData?.output) ? rData.output : []) {
                if (item?.type === 'message' && Array.isArray(item.content)) {
                  for (const c of item.content) {
                    if (typeof c?.text === 'string') stepRaw += c.text
                  }
                } else if (item?.type === 'reasoning' && Array.isArray(item.summary)) {
                  for (const s of item.summary) {
                    if (typeof s?.text === 'string') stepReasoning += s.text
                  }
                } else if (item?.type === 'function_call' && item.name) {
                  toolAccum.set(toolAccum.size, {
                    id: String(item.call_id || item.id || `call_${randomId().slice(0, 8)}`),
                    type: 'function',
                    function: { name: String(item.name), arguments: String(item.arguments || '{}') },
                  })
                }
              }
            }
          } else if (activeChatProto === 'openai-chat') {
            const sanitizedMessages = lowerBase.includes('api.openai.com')
              ? messages.map((m) => (
                  m.role === 'user' && Array.isArray(m.content)
                    ? { ...m, content: m.content.filter((p: any) => p?.type !== 'video_url') }
                    : m
                ))
              : messages
            const reqBody: Record<string, any> = { model, messages: sanitizedMessages, tools, stream: true }
            if (effort && effort !== 'auto') {
              reqBody.reasoning_effort = ['xhigh', 'max', 'ultra'].includes(effort) ? 'xhigh' : effort
            }
            const chatHeaders = authHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' })
            const chatCreds = authCredentials(connection.base_url)
            let res = await fetch(apiUrl(connection.base_url, '/v1/chat/completions'), {
              method: 'POST',
              headers: chatHeaders,
              body: JSON.stringify(reqBody),
              credentials: chatCreds,
              signal: stepTimeoutCtrl.signal,
            })
            if (!res.ok && reqBody.reasoning_effort && [400, 422].includes(res.status)) {
              delete reqBody.reasoning_effort
              res = await fetch(apiUrl(connection.base_url, '/v1/chat/completions'), {
                method: 'POST',
                headers: chatHeaders,
                body: JSON.stringify(reqBody),
                credentials: chatCreds,
                signal: stepTimeoutCtrl.signal,
              })
            }
            if (!res.ok) throw await responseError(res)

            const ctype = (res.headers.get('Content-Type') || '').toLowerCase()
            if (ctype.includes('text/event-stream') && res.body) {
              const reader = res.body.getReader()
              let buf = ''
              let lastFlush = 0
              while (true) {
                const { value, done } = await reader.read()
                if (done) break
                buf += decoder.decode(value, { stream: true })
                const lines = buf.split('\n')
                buf = lines.pop() || ''
                for (const rawLine of lines) {
                  const line = rawLine.trim()
                  if (!line.startsWith('data:')) continue
                  const dataStr = line.slice(5).trim()
                  if (!dataStr || dataStr === '[DONE]') continue
                  try {
                    const chunk = JSON.parse(dataStr)
                    const delta = chunk?.choices?.[0]?.delta || {}
                    const rPiece = delta.reasoning_content || delta.reasoning || delta.thinking || ''
                    if (typeof rPiece === 'string' && rPiece) {
                      if (!thinkStart) thinkStart = performance.now()
                      if (stepReasoning.trimEnd().endsWith('**') && rPiece.trimStart().startsWith('**')) {
                        stepReasoning = `${stepReasoning.trimEnd()}\n\n${rPiece.trimStart()}`
                      } else {
                        stepReasoning += rPiece
                      }
                    }
                    if (typeof delta.content === 'string' && delta.content) stepRaw += delta.content
                    if (Array.isArray(delta.tool_calls)) {
                      for (const tc of delta.tool_calls) {
                        const idx = Number(tc?.index || 0)
                        const cur = toolAccum.get(idx) || { id: '', type: 'function', function: { name: '', arguments: '' } }
                        if (tc?.id) cur.id = String(tc.id)
                        if (tc?.function?.name) cur.function.name += String(tc.function.name)
                        if (tc?.function?.arguments) cur.function.arguments += String(tc.function.arguments)
                        toolAccum.set(idx, cur)
                      }
                    }
                  } catch {}
                }
                const nowMs = performance.now()
                if (nowMs - lastFlush >= 16) {
                  lastFlush = nowMs
                  flushLiveUi(nowMs)
                }
              }
            } else {
              const data = await res.json()
              const msg = data?.choices?.[0]?.message || {}
              stepReasoning = String(msg.reasoning_content || msg.reasoning || msg.thinking || '')
              stepRaw = String(msg.content || '')
              if (Array.isArray(msg.tool_calls)) {
                msg.tool_calls.forEach((tc: any, i: number) => toolAccum.set(i, tc))
              }
            }
          }
        } catch (stepErr: any) {
          window.clearTimeout(stepTimer)
          controller.signal.removeEventListener('abort', onOuterAbort)
          if (step >= 1 && !controller.signal.aborted && (createdJobs.length || traces.length)) {
            break
          }
          throw stepErr
        }
        window.clearTimeout(stepTimer)
        controller.signal.removeEventListener('abort', onOuterAbort)

        if (stepReasoning) accumulatedThinking = [accumulatedThinking, stepReasoning].filter(Boolean).join('\n\n')
        if (stepRaw) {
          accumulatedText = (extra.isContinue && step === 0 && accumulatedText)
            ? `${accumulatedText}${stepRaw}`
            : [accumulatedText, stepRaw.trim()].filter(Boolean).join('\n\n')
        }
        const calls = [...toolAccum.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => ({
          ...v,
          id: v.id || `call_${randomId().slice(0, 8)}`,
        })).filter((c) => c.function?.name)

        if (!calls.length) break
        messages.push({ role: 'assistant', content: stepRaw || '', tool_calls: calls })
        let autoApprove = initialAutoApprove
        for (const call of calls) {
          const fnName = String(call?.function?.name || '')
          const callId = String(call?.id || `call_${randomId().slice(0, 8)}`)
          let args = (() => { try { return JSON.parse(call?.function?.arguments || '{}') } catch { return {} } })()
          if (fnName === 'generate_image') {
            const fmt = String(args.output_format || '').toLowerCase()
            const allowRefs = args.use_reference_images !== false && fmt !== 'svg'
            let resolvedRefs: string[] = []
            if (allowRefs && Array.isArray(args.reference_asset_ids)) {
              for (const rawId of args.reference_asset_ids) {
                const aid = String(rawId || '').trim()
                if (!aid || resolvedRefs.includes(aid)) continue
                const rec = await this.db.get('images', aid) as StoredImage | undefined
                if (!rec || rec.media_type !== 'video') resolvedRefs.push(aid)
              }
            }
            if (allowRefs && !resolvedRefs.length) {
              if (currentTurnImageIds.length) {
                resolvedRefs = [...currentTurnImageIds]
              } else if (
                fallbackSessionImageIds.length
                && !(Array.isArray(args.reference_images) && args.reference_images.length)
                && hasFollowUpImageEditIntent(latestUserText)
              ) {
                resolvedRefs = [...fallbackSessionImageIds]
              }
            }
            args.reference_asset_ids = resolvedRefs.slice(0, 8)

            const rawProposedRatio = String(args.aspect_ratio || '').trim()
            const normalizedProposedRatio = rawProposedRatio.toLowerCase() === 'auto' ? '' : rawProposedRatio
            const inferredRefRatio = args.reference_asset_ids.length
              ? await this.inferAssetRatio(String(args.reference_asset_ids[0]))
              : ''
            const isValidStandardRatio = IMAGE_RATIOS.includes(normalizedProposedRatio as ImageRatio) && normalizedProposedRatio !== 'auto'
            if (
              inferredRefRatio
              && (
                !isValidStandardRatio
                || (normalizedProposedRatio === '1:1' && inferredRefRatio !== '1:1' && !EXPLICIT_SQUARE_USER_RE.test(latestUserText))
              )
            ) {
              args.aspect_ratio = inferredRefRatio
            } else {
              args.aspect_ratio = isValidStandardRatio ? normalizedProposedRatio : '1:1'
            }

            args.resolution = ['512', '1K', '2K', '3K', '4K', '8K'].includes(String(args.resolution || '').toUpperCase()) ? String(args.resolution).toUpperCase() : '1K'
            args.count = Math.max(1, Math.min(8, Math.round(Number(args.count) || 1)))
            if (fmt === 'gif') {
              if (!String(args.model || '').toLowerCase().startsWith('gpt-image-2.6')) args.model = 'gpt-image-2.6'
            } else if (fmt === 'svg') {
              const candidateM = String(args.model || preferredImg || '')
              if (!candidateM.toLowerCase().startsWith('gpt-image-2.6') && !isBanana3Family(candidateM)) {
                args.model = isBanana3Family(preferredImg) ? preferredImg : 'gpt-image-2.6'
              } else if (!args.model) {
                args.model = preferredImg
              }
            } else if (!args.model) {
              args.model = preferredImg
            }
          }
          if (fnName === 'generate_video') {
            if (!args.model) args.model = preferredVid
            if (!Array.isArray(args.reference_asset_ids) || !args.reference_asset_ids.length) {
              if (currentTurnImageIds.length) {
                args.reference_asset_ids = [...currentTurnImageIds]
              }
            }
            if (!Array.isArray(args.reference_video_asset_ids) || !args.reference_video_asset_ids.length) {
              if (currentTurnVideoIds.length) {
                args.reference_video_asset_ids = [...currentTurnVideoIds]
              }
            }
          }
          const traceEntry: Record<string, any> = { id: callId, name: fnName, arguments: args, status: autoApprove ? 'running' : 'awaiting_approval', output: null }
          traces.push(traceEntry)

          if (!autoApprove && (fnName === 'generate_image' || fnName === 'generate_video')) {
            const waitingSess = await getLiveSess()
            if (waitingSess) {
              waitingSess.status = 'awaiting_approval'
              const tMsg = (waitingSess.messages || []).find((m: any) => m.id === assistantId)
              if (tMsg) {
                tMsg.thinking_done = true
                tMsg.tool_calls = [...traces]
              }
              const savedWait = await this.flushPersistAgentSession(sessionId, waitingSess, true)
              this.emitAgentEvent(sessionId, {
                type: 'full_session',
                session_id: sessionId,
                session_status: 'awaiting_approval',
                session: savedWait,
              })
            }
            const decisionPayload = await new Promise<any>((resolve) => {
              this.pendingApprovals.set(callId, { sessionId, resolve })
            })
            this.pendingApprovals.delete(callId)
            if (decisionPayload?.decision === 'cancel' || controller.signal.aborted) return
            if (decisionPayload?.auto_approve) autoApprove = true
            if (decisionPayload?.arguments && typeof decisionPayload.arguments === 'object') {
              args = { ...args, ...decisionPayload.arguments }
              traceEntry.arguments = args
            }
            const resumedSess = await getLiveSess()
            if (resumedSess && resumedSess.status !== 'running') {
              resumedSess.status = 'running'
              resumedSess.updated_at = nowIso()
              await this.flushPersistAgentSession(sessionId, resumedSess, true)
            }
            if (decisionPayload?.decision === 'reject') {
              traceEntry.status = 'rejected'
              const rejOut = { rejected: true, note: '用户取消了本次工具调用' }
              traceEntry.output = rejOut
              pushLivePatch({ tool_calls: [...traces] }, true)
              messages.push({ role: 'tool', tool_call_id: callId, content: JSON.stringify(rejOut) })
              continue
            }
          }

          traceEntry.status = 'running'
          pushLivePatch({ thinking_done: true, tool_calls: [...traces] }, true)
          let out: Record<string, any> = { error: 'unknown tool' }
          if (fnName === 'fetch_webpage' && args.url) {
            try {
              const r = await fetch(`https://r.jina.ai/${String(args.url).trim()}`, { credentials: 'omit', signal: controller.signal })
              const txt = (await r.text()).slice(0, 7000)
              out = { ok: true, url: args.url, content: txt }
            } catch (e: any) {
              out = { error: String(e?.message || e) }
            }
          } else if (fnName === 'search_prompt_library') {
            try {
              const lib = await this.loadPromptLibrary()
              const kw = String(args.keyword || '').trim().toLowerCase()
              const matched = (lib.items || [])
                .filter((it) => !kw || `${it.title} ${it.prompt} ${it.category || ''}`.toLowerCase().includes(kw))
                .slice(0, Math.max(1, Math.min(6, Number(args.limit) || 5)))
                .map((it) => ({ id: it.id, title: it.title, category: it.category || '', prompt: String(it.prompt || '').slice(0, 1500) }))
              out = { ok: true, keyword: kw, count: matched.length, prompts: matched }
            } catch (e: any) {
              out = { error: String(e?.message || e) }
            }
          } else if (fnName === 'list_studio_assets') {
            try {
              const mtype = String(args.media_type || 'all').toLowerCase()
              const lim = Math.max(1, Math.min(20, Number(args.limit) || 8))
              const recs = await this.galleryRecords('', mtype === 'image' || mtype === 'video' ? mtype : 'all')
              recs.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
              out = {
                ok: true,
                count: Math.min(lim, recs.length),
                assets: recs.slice(0, lim).map((r) => ({
                  id: r.id,
                  media_type: r.media_type || 'image',
                  name: r.name || '',
                  model: r.model || '',
                  aspect_ratio: nearestSupportedImageRatio(r.width, r.height) || r.aspect_ratio || '',
                  prompt: String(r.prompt || '').slice(0, 160),
                })),
              }
            } catch (e: any) {
              out = { error: String(e?.message || e) }
            }
          } else if (fnName === 'generate_image' && args.prompt) {
            try {
              const jobSpec = this.resolveBrowserImageJobArgs(args, preferredImg, extra.preferredImageConn || '')
              const job = await this.createJob(jobSpec)
              const refCount = (jobSpec.reference_asset_ids?.length || 0) + (jobSpec.reference_images?.length || 0)
              createdJobs.push({
                id: job.id,
                media_type: 'image',
                model: job.model,
                connection_id: job.connection_id,
                connection_name: job.connection_name,
                prompt: jobSpec.prompt,
                aspect_ratio: jobSpec.aspect_ratio,
                resolution: jobSpec.image_size,
                output_format: jobSpec.output_format !== 'auto' ? jobSpec.output_format : '',
                size: jobSpec.size,
                count: jobSpec.count,
                ...(jobSpec.reference_asset_ids?.length ? { reference_asset_ids: jobSpec.reference_asset_ids } : {}),
                ...(refCount ? { reference_count: refCount } : {}),
              })
              out = {
                ok: true,
                job_id: job.id,
                model: job.model,
                connection_name: job.connection_name,
                aspect_ratio: jobSpec.aspect_ratio,
                resolution: jobSpec.image_size,
                output_format: jobSpec.output_format !== 'auto' ? jobSpec.output_format : '',
                count: jobSpec.count,
                reference_asset_ids: jobSpec.reference_asset_ids || [],
                reference_count: refCount,
                mode: refCount ? 'image-to-image' : 'text-to-image',
                status: job.status,
              }
            } catch (e: any) {
              out = { error: String(e?.message || e) }
            }
          } else if (fnName === 'generate_video' && (args.prompt || args.reference_asset_ids?.length || args.reference_images?.length || args.reference_video_asset_ids?.length || args.reference_videos?.length)) {
            try {
              const latestUser = [...(session.messages || [])].reverse().find((m: any) => m.role === 'user')
              const rawAttached = Array.isArray(extra.attachedAssets) && extra.attachedAssets.length
                ? extra.attachedAssets
                : (Array.isArray(latestUser?.asset_ids) ? latestUser.asset_ids : [])
              const attachedIds = rawAttached.map(String).filter(Boolean)
              const autoImgIds: string[] = []
              const autoVidIds: string[] = []
              for (const aid of attachedIds) {
                const rec = await this.db.get('images', aid) as StoredImage | undefined
                if (rec?.media_type === 'video') autoVidIds.push(aid)
                else if (rec) autoImgIds.push(aid)
              }
              const targetVidModel = String(args.model || preferredVid)
              const isUpscaleVid = targetVidModel === '视频超分'
              const finalVidImgIds = (args.use_reference_images === false || isUpscaleVid)
                ? []
                : (Array.isArray(args.reference_asset_ids) ? args.reference_asset_ids : autoImgIds)
              const finalVidRefUrls = (args.use_reference_images === false || isUpscaleVid)
                ? []
                : (Array.isArray(args.reference_images) ? args.reference_images : [])
              const finalVidAssetIds = Array.isArray(args.reference_video_asset_ids)
                ? args.reference_video_asset_ids
                : autoVidIds
              const vidRefCount = finalVidImgIds.length + finalVidRefUrls.length + finalVidAssetIds.length + (Array.isArray(args.reference_videos) ? args.reference_videos.length : 0)
              const job = await this.createJob({
                media_type: 'video',
                ...(args.connection_id ? { connection_id: args.connection_id } : (extra.preferredVideoConn ? { connection_id: extra.preferredVideoConn } : {})),
                model: targetVidModel,
                prompt: args.prompt || '',
                seconds: Number(args.seconds) || 5,
                resolution: args.resolution || '720p',
                aspect_ratio: args.aspect_ratio || '16:9',
                ...(args.task_mode ? { task_mode: args.task_mode } : {}),
                reference_asset_ids: finalVidImgIds,
                ...(finalVidRefUrls.length ? { reference_images: finalVidRefUrls } : {}),
                reference_video_asset_ids: finalVidAssetIds,
                ...(Array.isArray(args.reference_videos) ? { reference_videos: args.reference_videos } : {}),
                ...(Array.isArray(args.reference_audios) ? { reference_audios: args.reference_audios } : {}),
                ...(args.last_frame ? { last_frame: args.last_frame } : {}),
                ...(typeof args.generate_audio === 'boolean' ? { generate_audio: args.generate_audio } : {}),
                ...(typeof args.mute_voice === 'boolean' ? { mute_voice: args.mute_voice } : {}),
                ...(args.style ? { style: Number(args.style) } : {}),
                ...(args.seed !== undefined && args.seed !== null ? { seed: Number(args.seed) } : {}),
              })
              createdJobs.push({
                id: job.id,
                media_type: 'video',
                model: job.model,
                connection_id: job.connection_id,
                connection_name: job.connection_name,
                prompt: args.prompt,
                aspect_ratio: job.aspect_ratio,
                resolution: job.resolution,
                seconds: job.seconds,
                ...(finalVidImgIds.length ? { reference_asset_ids: finalVidImgIds } : {}),
                ...(vidRefCount ? { reference_count: vidRefCount } : {}),
              })
              out = {
                ok: true,
                job_id: job.id,
                model: job.model,
                connection_name: job.connection_name,
                reference_asset_ids: finalVidImgIds,
                reference_count: vidRefCount,
                status: job.status,
              }
            } catch (e: any) {
              out = { error: String(e?.message || e) }
            }
          }
          traceEntry.status = out.error ? 'error' : 'done'
          traceEntry.output = out
          pushLivePatch({ tool_calls: [...traces], jobs: [...createdJobs] }, true)
          messages.push({ role: 'tool', tool_call_id: callId, content: JSON.stringify(out) })
        }

        const stepTraces = traces.slice(-calls.length)
        const onlyMediaTools = calls.every((c) => ['generate_image', 'generate_video'].includes(String(c?.function?.name || '')))
        const anyStepErrOrReject = stepTraces.some((t) => t.status === 'error' || t.status === 'rejected')
        if (onlyMediaTools && createdJobs.length > 0 && !anyStepErrOrReject) {
          break
        }
      }

      const updated = await getLiveSess()
      if (!updated) return
      updated.status = 'idle'
      updated.updated_at = nowIso()
      const target = (updated.messages || []).find((m: any) => m.id === assistantId)
      if (target) {
        Object.assign(target, {
          status: 'done',
          thinking: accumulatedThinking,
          thinking_done: true,
          content: accumulatedText || (createdJobs.length ? '已为你提交创作任务，下方卡片可实时查看渲染进度。' : ''),
          tool_calls: traces,
          jobs: createdJobs,
        })
      }
      const savedDone = await this.flushPersistAgentSession(sessionId, updated, false)
      this.emitAgentEvent(sessionId, {
        type: 'full_session',
        session_id: sessionId,
        session_status: 'idle',
        session: savedDone,
      })
    } catch (error: any) {
      if (controller.signal.aborted || error?.name === 'AbortError') return
      const updated = await getLiveSess()
      if (!updated) return
      updated.status = 'error'
      updated.updated_at = nowIso()
      const target = (updated.messages || []).find((m: any) => m.id === assistantId)
      if (target) {
        const errText = String(error?.message || error)
        if (Array.isArray(target.tool_calls)) {
          for (const tc of target.tool_calls) {
            if (tc?.status === 'running' || tc?.status === 'awaiting_approval') {
              tc.status = 'error'
              tc.output = tc.output || { error: errText }
            }
          }
        }
        Object.assign(target, {
          status: 'error',
          is_error: !target.content,
          thinking_done: true,
          content: target.content ? `${target.content}\n\n> 请求中断：${errText}` : `请求失败：${errText}`,
        })
      }
      const savedErr = await this.flushPersistAgentSession(sessionId, updated, false)
      this.emitAgentEvent(sessionId, {
        type: 'full_session',
        session_id: sessionId,
        session_status: 'error',
        session: savedErr,
      })
    }
  }

  private async generationError(response: Response) {
    const error: any = await responseError(response)
    error.transient = response.status === 429 || response.status >= 500
    throw error
  }
}

export async function createStudioRuntime(token: string): Promise<StudioRuntime> {
  if (token && token !== '__KLONG_TOKEN__') return new LocalRuntime(token, '')
  const savedBridge = getSavedLocalBridge()
  if (savedBridge) {
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), 1200)
    try {
      const check = await fetch(`${savedBridge.url}/api/agent/runtimes`, {
        headers: { 'X-Klong-Token': savedBridge.token },
        cache: 'no-store',
        signal: ctrl.signal,
      })
      if (check.ok) {
        return new LocalRuntime(savedBridge.token, savedBridge.url)
      }
    } catch {
    } finally {
      window.clearTimeout(timer)
    }
  }
  return new BrowserRuntime().initialize()
}
