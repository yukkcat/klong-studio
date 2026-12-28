<template>
  <Transition name="ka-dialog">
    <div v-if="item" class="ka-backdrop" @mousedown.self="$emit('close')">
      <section class="ka-lightbox" role="dialog" aria-modal="true" aria-label="检视作品">
        <div class="ka-lightbox-stage">
          <button
            type="button"
            class="ka-lightbox-close-float"
            title="关闭 (Esc)"
            aria-label="关闭预览"
            @click.stop="$emit('close')"
          >
            <Icon icon="lucide:x" width="15" height="15" />
          </button>
          <video v-if="item.media_type === 'video'" :src="item.url" controls autoplay loop playsinline></video>
          <template v-else>
            <img :src="item.url" :alt="item.name" referrerpolicy="no-referrer" />
            <button
              v-if="item.url"
              type="button"
              class="ka-lightbox-copy-float"
              :class="{ 'is-copied': isCopied }"
              title="一键复制高清原图到剪贴板 (Ctrl/Cmd + C)"
              :disabled="isCopying"
              @click.stop="$emit('copy-image')"
            >
              <Icon
                :icon="isCopying ? 'lucide:loader-circle' : (isCopied ? 'lucide:check' : 'lucide:copy')"
                :class="{ spin: isCopying }"
                width="13.5"
                height="13.5"
              />
              <span>{{ isCopying ? '复制中…' : (isCopied ? '已复制图片' : '复制图片') }}</span>
            </button>
          </template>
        </div>

        <aside class="ka-lightbox-aside">
          <div class="ka-lightbox-head">
            <strong>{{ item.name }}</strong>
            <div class="ka-inline-actions" style="flex-shrink: 0">
              <button
                v-if="source === 'gallery' && item.id"
                type="button"
                class="ka-icon-btn"
                :class="{ 'is-starred-btn': Boolean(item.starred) }"
                :title="item.starred ? '取消星标收藏' : '加入星标收藏'"
                @click="$emit('toggle-star')"
              >
                <Icon :icon="item.starred ? 'lucide:star-filled' : 'lucide:star'" width="15" height="15" />
              </button>
              <button type="button" class="ka-icon-btn" title="关闭 (Esc)" @click="$emit('close')">
                <Icon icon="lucide:x" width="15" height="15" />
              </button>
            </div>
          </div>

          <div v-if="item.model || dimensions || formattedBytes" class="ka-lightbox-meta">
            <span v-if="item.model" class="ka-pill">{{ item.model }}</span>
            <span v-if="dimensions" class="ka-pill mono">{{ dimensions }}</span>
            <span v-if="formattedBytes" class="ka-pill mono">{{ formattedBytes }}</span>
          </div>

          <div v-if="item.prompt" class="ka-lightbox-prompt-field">
            <div class="ka-label">
              <span>提示词</span>
              <div class="ka-inline-actions">
                <button
                  v-if="item.media_type !== 'video'"
                  type="button"
                  class="ka-link"
                  @click="$emit('fill-prompt')"
                >
                  填入生图台
                </button>
                <button type="button" class="ka-link" @click="$emit('copy-prompt', item.prompt)">复制</button>
              </div>
            </div>
            <div
              class="ka-lightbox-prompt-box"
              :class="{ 'is-code': promptView.isStructured }"
              v-html="promptView.html"
            ></div>
          </div>

          <div v-if="item.references?.length" class="ka-field">
            <div class="ka-label">
              <span>原始参考图 ({{ item.references.length }})</span>
              <button type="button" class="ka-link" @click="$emit('reuse-recipe')">一键复用词+参考图</button>
            </div>
            <div class="ka-ref-grid">
              <button
                v-for="refItem in item.references"
                :key="refItem.id"
                type="button"
                class="ka-ref-tile ka-picker-tile"
                :title="`点击单独追加「${refItem.name}」为参考图`"
                @click="$emit('append-ref', refItem)"
              >
                <img :src="refItem.url" :alt="refItem.name" />
              </button>
            </div>
          </div>

          <div class="ka-lightbox-foot">
            <template v-if="item.media_type !== 'video'">
              <template v-if="source === 'gallery'">
                <button
                  v-if="item.references?.length || item.prompt"
                  type="button"
                  class="ka-btn primary"
                  @click="$emit('reuse-recipe')"
                >
                  <Icon icon="lucide:wand-sparkles" width="14" height="14" />
                  <span>{{ item.references?.length ? `复用提示词 + 原参考图 (${item.references.length})` : '复用提示词与参数' }}</span>
                </button>
                <div class="ka-lightbox-actions-grid">
                  <button type="button" class="ka-btn" @click="$emit('use-as-image-ref')">
                    <Icon icon="lucide:image-plus" width="14" height="14" />
                    <span>设为参考图</span>
                  </button>
                  <button v-if="canAppendImageRef" type="button" class="ka-btn" @click="$emit('append-as-image-ref')">
                    <Icon icon="lucide:plus" width="14" height="14" />
                    <span>追加参考</span>
                  </button>
                  <button type="button" class="ka-btn" @click="$emit('send-to-video')">
                    <Icon icon="lucide:clapperboard" width="14" height="14" />
                    <span>首帧转视频</span>
                  </button>
                </div>
              </template>
              <template v-else>
                <button
                  v-if="item.prompt"
                  type="button"
                  class="ka-btn primary"
                  @click="$emit('apply-prompt-card')"
                >
                  <Icon icon="lucide:sparkles" width="14" height="14" />
                  <span>带入提示词做同款</span>
                </button>
              </template>
            </template>

            <template v-else-if="source === 'gallery'">
              <button type="button" class="ka-btn primary" @click="$emit('video-action', 'extend')">
                <Icon icon="lucide:fast-forward" width="14" height="14" />
                <span>续拍延长此视频</span>
              </button>
              <div class="ka-lightbox-actions-grid">
                <button type="button" class="ka-btn" @click="$emit('video-action', 'edit')">
                  <Icon icon="lucide:film" width="14" height="14" />
                  <span>视频编辑</span>
                </button>
                <button type="button" class="ka-btn" @click="$emit('video-action', 'generate')">
                  <Icon icon="lucide:video" width="14" height="14" />
                  <span>设为参考视频</span>
                </button>
                <button type="button" class="ka-btn" @click="$emit('upscale-video')">
                  <Icon icon="lucide:maximize-2" width="13.5" height="13.5" />
                  <span>2× 视频超分</span>
                </button>
                <button v-if="item.prompt" type="button" class="ka-btn" @click="$emit('reuse-video-prompt')">
                  <Icon icon="lucide:sparkles" width="14" height="14" />
                  <span>复用提示词</span>
                </button>
              </div>
            </template>

            <div v-if="source === 'gallery' || (item.media_type !== 'video' && item.url)" class="ka-lightbox-bottom-row">
              <button
                v-if="item.media_type !== 'video' && item.url"
                type="button"
                class="ka-btn ka-flex-1"
                :class="{ primary: isCopied || (source === 'gallery' && !item.prompt && !item.references?.length) }"
                title="复制高清原图到剪贴板 (Ctrl/Cmd + C)"
                :disabled="isCopying"
                @click="$emit('copy-image')"
              >
                <Icon
                  :icon="isCopying ? 'lucide:loader-circle' : (isCopied ? 'lucide:check' : 'lucide:copy')"
                  :class="{ spin: isCopying }"
                  width="14"
                  height="14"
                />
                <span>{{ isCopying ? '复制中…' : (isCopied ? '已复制图片' : '复制图片') }}</span>
              </button>
              <a
                v-if="item.url"
                :href="downloadHref"
                :download="item.name"
                class="ka-btn ka-flex-1"
                :class="{ primary: item.media_type === 'video' && !item.prompt && !item.references?.length }"
                @click.prevent.stop="$emit('download')"
              >
                <Icon icon="lucide:download" width="14" height="14" />
                <span>下载原文件</span>
              </a>
              <button
                v-if="source === 'gallery'"
                type="button"
                class="ka-btn danger"
                title="删除作品"
                @click="$emit('delete')"
              >
                <Icon icon="lucide:trash-2" width="14" height="14" />
                <span>删除</span>
              </button>
            </div>
          </div>
        </aside>
      </section>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { Icon } from '@iconify/vue'

defineProps<{
  item: Record<string, any> | null
  source: 'gallery' | 'prompt'
  dimensions: string
  formattedBytes: string
  promptView: { html: string; isStructured: boolean }
  isCopying: boolean
  isCopied: boolean
  canAppendImageRef: boolean
  downloadHref: string
}>()

defineEmits<{
  (e: 'close'): void
  (e: 'copy-image'): void
  (e: 'copy-prompt', text: string): void
  (e: 'fill-prompt'): void
  (e: 'reuse-recipe'): void
  (e: 'append-ref', refItem: { id: string; name: string; url: string }): void
  (e: 'use-as-image-ref'): void
  (e: 'append-as-image-ref'): void
  (e: 'send-to-video'): void
  (e: 'apply-prompt-card'): void
  (e: 'video-action', mode: 'generate' | 'edit' | 'extend'): void
  (e: 'upscale-video'): void
  (e: 'toggle-star'): void
  (e: 'reuse-video-prompt'): void
  (e: 'download'): void
  (e: 'delete'): void
}>()
</script>
