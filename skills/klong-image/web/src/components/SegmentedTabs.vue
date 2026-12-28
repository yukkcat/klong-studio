<template>
  <div
    ref="trackEl"
    class="ka-tabs-root"
    :class="[`variant-${variant}`, `size-${size}`, { 'is-block': block, ready: animated }]"
    role="tablist"
    :aria-label="ariaLabel"
  >
    <span
      v-if="glider.visible"
      aria-hidden="true"
      class="ka-tabs-glider"
      :style="gliderStyle"
    ></span>

    <button
      v-for="opt in options"
      :key="String(opt.value)"
      :ref="(el) => setItemRef(String(opt.value), el as HTMLButtonElement | null)"
      type="button"
      role="tab"
      class="ka-tabs-btn"
      :class="{ active: opt.value === modelValue }"
      :aria-selected="opt.value === modelValue"
      @click="$emit('update:modelValue', opt.value)"
    >
      <Icon v-if="opt.icon" :icon="opt.icon" :width="size === 'sm' ? 13 : 14" :height="size === 'sm' ? 13 : 14" class="ka-tabs-icon" />
      <span class="ka-tabs-label">{{ opt.label }}</span>
      <span v-if="opt.badge !== undefined && opt.badge !== ''" class="ka-tabs-badge">{{ opt.badge }}</span>
      <span v-if="opt.dot" class="ka-status-dot"></span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'

export interface TabOption<T = any> {
  value: T
  label: string
  icon?: string
  badge?: string | number
  dot?: boolean
}

const props = withDefaults(defineProps<{
  modelValue: any
  options: TabOption[]
  variant?: 'capsule' | 'seg' | 'line'
  size?: 'sm' | 'md'
  block?: boolean
  ariaLabel?: string
}>(), {
  variant: 'capsule',
  size: 'md',
  block: false,
  ariaLabel: '',
})

defineEmits<{
  (e: 'update:modelValue', value: any): void
}>()

const trackEl = ref<HTMLElement | null>(null)
const itemMap = new Map<string, HTMLButtonElement>()
const animated = ref(false)
const glider = reactive({ left: 0, top: 0, width: 0, height: 0, visible: false })
let resizeObserver: ResizeObserver | null = null

function setItemRef(key: string, el: HTMLButtonElement | null) {
  const prev = itemMap.get(key)
  if (prev && prev !== el) resizeObserver?.unobserve(prev)
  if (el) {
    itemMap.set(key, el)
    resizeObserver?.observe(el)
  } else {
    itemMap.delete(key)
  }
}

function measure() {
  const root = trackEl.value
  if (!root) return
  const activeEl = itemMap.get(String(props.modelValue)) || root.querySelector<HTMLElement>('.ka-tabs-btn.active')
  if (!activeEl) {
    glider.visible = false
    return
  }
  const rootRect = root.getBoundingClientRect()
  const btnRect = activeEl.getBoundingClientRect()
  if (btnRect.width <= 0 || rootRect.width <= 0) {
    glider.visible = false
    return
  }
  const scaleX = root.offsetWidth > 0 ? (rootRect.width / root.offsetWidth) : 1
  const scaleY = root.offsetHeight > 0 ? (rootRect.height / root.offsetHeight) : 1
  const cs = window.getComputedStyle(root)
  const borderL = parseFloat(cs.borderLeftWidth) || 0
  const borderT = parseFloat(cs.borderTopWidth) || 0
  const borderB = parseFloat(cs.borderBottomWidth) || 0
  const btnW = btnRect.width / (scaleX || 1)
  const btnH = btnRect.height / (scaleY || 1)
  const rawX = ((btnRect.left - rootRect.left) / (scaleX || 1)) - borderL + root.scrollLeft
  const innerH = (rootRect.height / (scaleY || 1)) - borderT - borderB

  if (props.variant === 'line') {
    const pad = props.options.length > 3 ? 6 : 0
    glider.left = rawX + pad
    glider.top = Math.max(0, innerH - 2) + root.scrollTop
    glider.width = Math.max(12, btnW - pad * 2)
    glider.height = 2
  } else {
    glider.left = rawX
    glider.top = Math.max(0, (innerH - btnH) / 2) + root.scrollTop
    glider.width = btnW
    glider.height = btnH
  }
  glider.visible = true
}

const gliderStyle = computed(() => ({
  transform: `translate3d(${glider.left.toFixed(2)}px, ${glider.top.toFixed(2)}px, 0)`,
  width: `${glider.width.toFixed(2)}px`,
  height: `${glider.height.toFixed(2)}px`,
}))

watch(
  () => [props.modelValue, props.options.length, props.options.map((o) => `${o.value}:${o.label}:${o.badge ?? ''}`).join('|')],
  async () => {
    await nextTick()
    measure()
  },
)

onMounted(async () => {
  await nextTick()
  measure()
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      animated.value = true
    })
  })
  if (typeof ResizeObserver !== 'undefined' && trackEl.value) {
    resizeObserver = new ResizeObserver(() => measure())
    resizeObserver.observe(trackEl.value)
    for (const btn of itemMap.values()) resizeObserver.observe(btn)
  }
  if (typeof document !== 'undefined' && (document as any).fonts?.ready) {
    ;(document as any).fonts.ready.then(() => measure()).catch(() => {})
  }
  window.addEventListener('resize', measure)
})

onUnmounted(() => {
  window.removeEventListener('resize', measure)
  resizeObserver?.disconnect()
})
</script>
