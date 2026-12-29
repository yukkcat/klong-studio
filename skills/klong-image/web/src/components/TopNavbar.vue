<template>
  <header class="ka-navbar">
    <div class="ka-navbar-inner">
      <div class="ka-brand">
        <button
          v-if="activeView === 'agent'"
          type="button"
          class="ka-mobile-menu-btn"
          title="对话记录"
          aria-label="对话记录"
          @click="$emit('toggle-sidebar')"
        >
          <Icon icon="lucide:panel-left" width="17" height="17" />
        </button>

        <a
          class="ka-brand-home ka-brand-link"
          href="https://github.com/yukkcat/klong-studio"
          target="_blank"
          rel="noopener noreferrer"
          title="GitHub 开源仓库 (yukkcat/klong-studio)"
        >
          <span class="ka-dino-badge">
            <img src="/logo.png" alt="小恐龙" />
          </span>
          <span class="ka-brand-title">小恐龙工作台</span>
        </a>

        <div class="ka-brand-home ka-mobile-brand-btn">
          <span class="ka-dino-badge">
            <img src="/logo.png" alt="小恐龙" />
          </span>
          <span class="ka-mobile-nav-title">{{ mobileHeaderTitle }}</span>
        </div>

        <button
          type="button"
          class="ka-ver-pill ka-ver-btn mono"
          :class="{ 'has-update': updateAvailable }"
          :title="updateAvailable ? `发现新版本 ${latestVersion}，点击查看更新` : '版本信息与更新中心'"
          @click="$emit('open-updater')"
        >
          <span v-if="updateAvailable" class="ka-upd-dot"></span>
          <span>{{ verLabel }}</span>
        </button>
      </div>

      <nav class="ka-nav-center" aria-label="主工作区导航">
        <SegmentedTabs
          :model-value="activeView"
          :options="navOptions"
          variant="capsule"
          aria-label="主工作区导航"
          @update:model-value="$emit('switch-view', $event)"
        />
      </nav>

      <div class="ka-nav-right">
        <button
          v-if="activeView === 'agent'"
          type="button"
          class="ka-mobile-newchat-btn"
          title="开启新对话"
          aria-label="开启新对话"
          @click="$emit('new-chat')"
        >
          <Icon icon="lucide:square-pen" width="15.5" height="15.5" />
        </button>

        <button
          v-if="activeView === 'agent' && inspectorCount > 0"
          type="button"
          class="ka-mobile-inspector-btn"
          @click="$emit('toggle-inspector')"
        >
          <span class="ka-inspector-dot" :class="{ running: hasRunningInspectorJob }"></span>
          <span>执行台</span>
        </button>

        <button
          type="button"
          class="ka-ghost-icon"
          :title="colorTheme === 'dark' ? '切换浅色主题' : '切换深色主题'"
          aria-label="切换主题"
          @click="$emit('toggle-theme')"
        >
          <Icon v-if="colorTheme === 'dark'" icon="lucide:sun" width="15.5" height="15.5" />
          <Icon v-else icon="lucide:moon" width="15.5" height="15.5" />
        </button>

        <button
          type="button"
          class="ka-keyring-pill"
          :class="{ unconfigured: !hasAnyReadyKey && !settingsLoading }"
          title="管理 API 密钥与网络设置"
          @click="$emit('open-settings', 'connections')"
        >
          <span class="ka-status-dot"></span>
          <span class="ka-keyring-text-desktop">{{ desktopKeyLabel }}</span>
          <span class="ka-keyring-text-mobile">{{ mobileKeyLabel }}</span>
        </button>
      </div>
    </div>
  </header>
</template>

<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed } from 'vue'
import SegmentedTabs, { type TabOption } from './SegmentedTabs.vue'

const props = defineProps<{
  activeView: 'agent' | 'create' | 'video' | 'prompts' | 'gallery'
  navOptions: TabOption<any>[]
  mobileHeaderTitle: string
  appVersion: string
  latestVersion: string
  updateAvailable: boolean
  colorTheme: 'light' | 'dark'
  hasAnyReadyKey: boolean
  settingsLoading?: boolean
  onlyPresetKeys: boolean
  readyGroupCount: number
  activeConnectionLabel: string
  isBridgedLocal: boolean
  inspectorCount: number
  hasRunningInspectorJob: boolean
}>()

defineEmits<{
  (e: 'switch-view', view: any): void
  (e: 'toggle-sidebar'): void
  (e: 'new-chat'): void
  (e: 'toggle-inspector'): void
  (e: 'toggle-theme'): void
  (e: 'open-settings', tab: 'connections' | 'storage' | 'agents'): void
  (e: 'open-updater'): void
}>()

const verLabel = computed(() => {
  if (props.updateAvailable && props.latestVersion) {
    return `v${props.appVersion} -> v${String(props.latestVersion).replace(/^v/i, '')}`
  }
  return `v${props.appVersion}`
})

const desktopKeyLabel = computed(() => {
  if (!props.hasAnyReadyKey) {
    if (props.settingsLoading) return '密钥就绪中'
    return props.isBridgedLocal ? '本机已连 / 配密钥' : '配置密钥'
  }
  if (props.onlyPresetKeys) return `内置密钥 (${props.readyGroupCount})`
  if (props.readyGroupCount > 1) return `${props.readyGroupCount} 组密钥`
  return props.activeConnectionLabel
})

const mobileKeyLabel = computed(() => {
  if (!props.hasAnyReadyKey) return props.settingsLoading ? '密钥' : '配密钥'
  if (props.readyGroupCount > 1) return `${props.readyGroupCount} 组`
  return '已连接'
})
</script>
