<template>
  <Transition name="ka-dialog">
    <div v-if="open" class="ka-backdrop" @mousedown.self="$emit('close')">
      <section class="ka-modal ka-upd-modal" role="dialog" aria-modal="true" aria-label="版本与更新中心">
        <header class="ka-modal-head">
          <div class="ka-modal-head-left">
            <strong class="ka-modal-title">版本与更新中心</strong>
            <span class="ka-pill" :class="{ ok: !updateAvailable && !checking, 'warn-pill': updateAvailable }">
              {{ checking ? '检查中' : (updateAvailable ? `发现新版本 v${cleanLatest}` : '已是最新') }}
            </span>
          </div>
          <button type="button" class="ka-icon-btn" title="关闭 (Esc)" @click="$emit('close')">
            <Icon icon="lucide:x" width="15" height="15" />
          </button>
        </header>

        <div class="ka-modal-body-scroll">
          <div class="ka-upd-grid">
            <div class="ka-upd-ver-card">
              <div class="ka-upd-ver-head">
                <span class="ka-upd-ver-lbl">当前运行版本</span>
                <span class="ka-pill">{{ runtimeLabel }}</span>
              </div>
              <strong class="ka-upd-ver-val mono">v{{ appVersion }}</strong>
            </div>

            <div class="ka-upd-ver-card" :class="{ 'is-new': updateAvailable }">
              <div class="ka-upd-ver-head">
                <span class="ka-upd-ver-lbl">最新可用版本</span>
                <span v-if="updateAvailable" class="ka-pill ok">可升级</span>
                <span v-else class="ka-pill">同步 GitHub</span>
              </div>
              <strong class="ka-upd-ver-val mono">v{{ cleanLatest }}</strong>
            </div>
          </div>

          <div v-if="runtimeMode === 'browser'" class="ka-upd-cmd-card">
            <div class="ka-upd-cmd-head">
              <span>容器或服务器一键无缝升级指令</span>
              <button type="button" class="ka-btn xs" @click="copyDockerCmd">
                <Icon :icon="copiedCmd ? 'lucide:check' : 'lucide:copy'" width="12" height="12" />
                <span>{{ copiedCmd ? '已复制' : '复制指令' }}</span>
              </button>
            </div>
            <pre class="ka-upd-pre mono">{{ dockerUpdateCmd }}</pre>
          </div>

          <p class="ka-storage-note">
            <Icon icon="lucide:github" width="14.5" height="14.5" class="ka-note-icon-muted" />
            <span>
              开源仓库：
              <a
                href="https://github.com/yukkcat/klong-studio"
                target="_blank"
                rel="noopener noreferrer"
                class="ka-inline-link"
              >
                github.com/yukkcat/klong-studio
              </a>
              （MIT 开源协议，支持多架构 Docker 容器、本机 Python 服务与本地 Agent Skill 挂载）。
            </span>
          </p>
        </div>

        <footer class="ka-modal-foot-bar">
          <a
            href="https://github.com/yukkcat/klong-studio/releases"
            target="_blank"
            rel="noopener noreferrer"
            class="ka-link"
          >
            查看 GitHub 发行日志 ↗
          </a>
          <div class="ka-modal-foot-actions">
            <button type="button" class="ka-btn" :disabled="checking || updating" @click="$emit('check')">
              <Icon icon="lucide:refresh-cw" :class="{ spin: checking }" width="13" height="13" />
              <span>检查更新</span>
            </button>
            <button
              v-if="runtimeMode === 'local'"
              type="button"
              class="ka-btn primary"
              :disabled="updating"
              @click="$emit('run-update')"
            >
              <Icon :icon="updating ? 'lucide:loader-circle' : 'lucide:arrow-up-circle'" :class="{ spin: updating }" width="13.5" height="13.5" />
              <span>{{ updating ? '更新重启中…' : '一键热更新' }}</span>
            </button>
            <button v-else type="button" class="ka-btn primary" @click="$emit('close')">完成</button>
          </div>
        </footer>
      </section>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed, ref } from 'vue'

const props = defineProps<{
  open: boolean
  appVersion: string
  latestVersion: string
  checking: boolean
  updateAvailable: boolean
  updating: boolean
  runtimeMode: 'local' | 'browser'
  isBridgedLocal: boolean
}>()

defineEmits<{
  (e: 'close'): void
  (e: 'check'): void
  (e: 'run-update'): void
}>()

const copiedCmd = ref(false)
const dockerUpdateCmd = 'docker compose pull && docker compose up -d'

const cleanLatest = computed(() => (
  props.latestVersion ? String(props.latestVersion).replace(/^v/i, '') : props.appVersion
))

const runtimeLabel = computed(() => {
  if (props.isBridgedLocal) return '网页桥接本机'
  return props.runtimeMode === 'browser' ? 'Docker 网页版' : '本机 Python'
})

async function copyDockerCmd() {
  try {
    await navigator.clipboard.writeText(dockerUpdateCmd)
    copiedCmd.value = true
    window.setTimeout(() => { copiedCmd.value = false }, 2000)
  } catch {}
}
</script>
