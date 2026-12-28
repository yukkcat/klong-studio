<template>
  <Transition name="ka-dialog">
    <div v-if="open" class="ka-backdrop" @mousedown.self="$emit('close')">
      <section class="ka-modal ka-settings-modal" role="dialog" aria-modal="true" aria-label="设置">
        <!-- Band 1: Fixed Header (54px, Matches aigate) -->
        <header class="ka-modal-head">
          <div class="ka-modal-head-left">
            <strong class="ka-modal-title">设置</strong>
            <span
              class="ka-pill"
              :class="{ ok: readyConnectionCount > 0, 'warn-pill': readyConnectionCount === 0 }"
              style="height: 21px; padding: 0 8px; font-size: 10.5px"
            >
              <span class="ka-status-dot" :style="{ width: '5.5px', height: '5.5px', background: readyConnectionCount > 0 ? 'var(--st-ok)' : 'var(--st-warn)' }"></span>
              <span>{{ readyConnectionCount > 0 ? `已就绪 (${readyConnectionCount} 组密钥)` : '待配置密钥' }}</span>
            </span>
          </div>
          <button type="button" class="ka-icon-btn" title="关闭 (Esc)" @click="$emit('close')">
            <Icon icon="lucide:x" width="15" height="15" />
          </button>
        </header>

        <!-- Band 2: Fixed Subbar (Concentric Capsule SegmentedTabs, Never Moves) -->
        <div class="ka-modal-subbar">
          <div class="ka-subbar-tabs">
            <SegmentedTabs
              :model-value="section"
              :options="modalTabOptions"
              variant="capsule"
              size="sm"
              block
              aria-label="设置分类"
              @update:model-value="$emit('update:section', $event)"
            />
          </div>
        </div>

        <!-- Band 3: Independent Scrollable Body (Outer Shell Height Never Jumps) -->
        <div class="ka-modal-body-scroll">
          <!-- TAB 1: API KEYS -->
          <form
            v-if="section === 'connections'"
            id="ka-settings-conn-form"
            class="ka-settings-pane"
            @submit.prevent="$emit('save-connection')"
          >
            <div v-if="connections.length" class="ka-chip-row">
              <button
                v-for="conn in connections"
                :key="conn.id"
                type="button"
                class="ka-filter-pill"
                :class="{ active: editingConnectionId === conn.id }"
                @click="$emit('select-connection', conn.id)"
              >
                <span class="ka-status-dot" :style="{ background: conn.key_configured ? 'var(--st-ok)' : 'var(--st-warn)' }"></span>
                <span>{{ conn.name }}</span>
                <span
                  v-if="conn.readonly"
                  style="font-size: 10px; line-height: 1.2; padding: 1px 5px; border-radius: 999px; background: rgba(16, 185, 129, 0.14); color: var(--st-ok); font-weight: 600"
                >预设</span>
              </button>
              <button
                type="button"
                class="ka-filter-pill"
                :class="{ active: !editingConnectionId }"
                @click="$emit('new-connection')"
              >
                + 新增密钥
              </button>
            </div>

            <div
              v-if="editingConnection?.readonly"
              style="padding: 10px 12px; border-radius: 11px; background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.22); font-size: 12px; line-height: 1.55; color: var(--st-text-2)"
            >
              当前为服务端预设托管连接，真实密钥由服务端环境变量安全托管。如需更高并发或连接自定义网关，可点击上方「<strong>+ 新增密钥</strong>」添加个人 API Key（系统会自动优先调用自定义密钥）。
            </div>

            <div class="ka-field">
              <label class="ka-label">
                <span>接口地址 (Base URL)</span>
                <small style="font-weight: 400; color: var(--st-text-3)">兼容 OpenAI / Gemini / AIGate / New API</small>
              </label>
              <input
                :value="connectionForm.base_url"
                class="ka-input"
                :disabled="editingConnection?.readonly"
                placeholder="https://api.openai.com 或兼容网关地址"
                @input="$emit('update-form', { base_url: ($event.target as HTMLInputElement).value })"
              />
            </div>

            <div class="ka-field">
              <label class="ka-label">
                <span>API Key</span>
              </label>
              <input
                :value="connectionForm.api_key"
                type="password"
                class="ka-input"
                :disabled="editingConnection?.readonly"
                :placeholder="editingConnection?.readonly ? '服务端安全托管（已隐藏真实密钥）' : editingConnection?.key_hint ? `已保存 (${editingConnection.key_hint})，留空保持不变` : '粘贴 sk-...'"
                autocomplete="off"
                @input="$emit('update-form', { api_key: ($event.target as HTMLInputElement).value })"
              />
            </div>

            <div class="ka-field">
              <label class="ka-label">
                <span>备注名称</span>
                <small style="font-weight: 400; color: var(--st-text-3)">可选，多组密钥时便于区分</small>
              </label>
              <input
                :value="connectionForm.name"
                class="ka-input"
                :disabled="editingConnection?.readonly"
                placeholder="留空按网关或分组自动命名"
                @input="$emit('update-form', { name: ($event.target as HTMLInputElement).value })"
              />
            </div>

            <label
              v-if="!editingConnection?.readonly && isCustomGateway"
              style="display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--st-text-2); cursor: pointer"
            >
              <input
                type="checkbox"
                :checked="connectionForm.m2a_protocol"
                @change="$emit('update-form', { m2a_protocol: ($event.target as HTMLInputElement).checked })"
              />
              <span>启用 Media2API 协议头</span>
            </label>

            <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px 10px; flex-wrap: wrap; font-size: 12px; color: var(--st-text-3); padding-top: 2px">
              <span v-if="hasSyncedAny" style="white-space: nowrap">
                已同步：图像 {{ syncedCounts.image }} / 视频 {{ syncedCounts.video }} / 对话 {{ syncedCounts.chat }}
              </span>
              <button
                type="button"
                class="ka-link"
                style="margin-left: auto; white-space: nowrap"
                @click="$emit('update:section', 'storage')"
              >
                超时上限：{{ Math.round(requestTimeout / 60) }} 分钟 (调整)
              </button>
            </div>
          </form>

          <!-- TAB 2: STORAGE & NETWORK -->
          <div v-else-if="section === 'storage'" class="ka-settings-pane">
            <div class="ka-storage-card">
              <div class="ka-storage-head">
                <div class="ka-storage-title-group">
                  <span class="ka-storage-icon-badge">
                    <Icon icon="lucide:hard-drive" width="16" height="16" />
                  </span>
                  <div class="ka-storage-title-text">
                    <div class="ka-storage-title-row">
                      <strong>{{ runtimeMode === 'browser' ? '浏览器本地存储' : '作品保存目录' }}</strong>
                      <span v-if="runtimeMode === 'browser'" class="ka-pill" :class="{ ok: Boolean(storageStatus.browser_persisted) }">
                        {{ storageStatus.browser_persisted ? '持久化保护中' : '本机隔离存储' }}
                      </span>
                    </div>
                    <span class="ka-storage-sub">
                      {{
                        runtimeMode === 'browser'
                          ? (storageStatus.quota_bytes > 0
                              ? `浏览器可用配额约 ${formatBytesFn(storageStatus.quota_bytes)}`
                              : 'IndexedDB 本地数据库，零服务端落盘')
                          : (storageStatus.output_dir || '本地磁盘作品保存目录')
                      }}
                    </span>
                  </div>
                </div>

                <div v-if="runtimeMode === 'browser'" class="ka-storage-actions">
                  <button
                    v-if="!storageStatus.browser_persisted"
                    type="button"
                    class="ka-btn sm"
                    :disabled="storageBusy"
                    @click="$emit('persist-browser')"
                  >
                    申请持久化
                  </button>
                  <button
                    type="button"
                    class="ka-btn sm danger"
                    :disabled="storageBusy"
                    @click="$emit('clear-browser')"
                  >
                    <Icon icon="lucide:trash-2" width="12.5" height="12.5" />
                    <span>清空作品</span>
                  </button>
                </div>
              </div>

              <div class="ka-storage-stats">
                <div class="ka-storage-stat-cell">
                  <small>已用空间</small>
                  <strong>{{ formatBytesFn(storageStatus.total_bytes || 0) }}</strong>
                </div>
                <div class="ka-storage-stat-cell">
                  <small>图片作品</small>
                  <strong>{{ storageStatus.photo_count ?? storageStatus.image_count ?? 0 }} 张</strong>
                </div>
                <div class="ka-storage-stat-cell">
                  <small>视频作品</small>
                  <strong>{{ storageStatus.video_count ?? 0 }} 段</strong>
                </div>
              </div>

              <template v-if="runtimeMode === 'local'">
                <div class="ka-storage-path-row">
                  <input
                    :value="storageDraftPath"
                    class="ka-input ka-storage-path-input"
                    :disabled="storageStatus.locked || storageBusy"
                    @input="$emit('update:storageDraftPath', ($event.target as HTMLInputElement).value)"
                  />
                  <button v-if="!storageStatus.locked" type="button" class="ka-btn sm" :disabled="storageBusy" @click="$emit('pick-folder')">浏览</button>
                  <button type="button" class="ka-btn sm" :disabled="storageBusy" @click="$emit('open-folder')">打开</button>
                </div>
                <div v-if="!storageStatus.locked" style="display: flex; justify-content: flex-end; gap: 8px">
                  <button type="button" class="ka-btn sm" :disabled="storageBusy" @click="$emit('reset-folder')">恢复默认</button>
                  <button
                    type="button"
                    class="ka-btn sm primary"
                    :disabled="storageBusy || storageDraftPath.trim() === String(storageStatus.output_dir || '').trim()"
                    @click="$emit('save-folder')"
                  >
                    保存目录
                  </button>
                </div>
              </template>
              <p v-else class="ka-storage-note">
                <Icon icon="lucide:shield-check" width="14.5" height="14.5" class="ka-storage-note-icon" />
                <span>API 密钥（AES-GCM 256 位不可导出加密）、生成作品与对话均仅保存在当前浏览器，多用户物理隔离；换设备或清理浏览器缓存前请先在「作品库」打包备份。</span>
              </p>
            </div>

            <div class="ka-net-section">
              <div class="ka-net-block">
                <div class="ka-net-head">
                  <div class="ka-net-title">
                    <strong>请求超时上限</strong>
                    <small>单次生图、视频或长思考的最大等待时长（默认 10 分钟）</small>
                  </div>
                  <label class="ka-unit-capsule" title="自定义分钟数 (1-30)">
                    <input
                      type="number"
                      min="1"
                      max="30"
                      :value="Math.round(requestTimeout / 60)"
                      @change="$emit('update:requestTimeout', Math.max(60, Math.min(1800, (Number(($event.target as HTMLInputElement).value) || 10) * 60)))"
                    />
                    <span>分钟</span>
                  </label>
                </div>
                <SegmentedTabs
                  :model-value="[300, 600, 900, 1200].includes(requestTimeout) ? requestTimeout : 0"
                  :options="timeoutOptions"
                  variant="capsule"
                  size="sm"
                  block
                  aria-label="请求超时上限"
                  @update:model-value="Number($event) > 0 && $emit('update:requestTimeout', Number($event))"
                />
              </div>

              <div class="ka-net-divider"></div>

              <div class="ka-net-block">
                <div class="ka-net-head">
                  <div class="ka-net-title">
                    <strong>网络断连自动重试</strong>
                  </div>
                  <span class="ka-net-hint">仅针对连接中断与网关 5xx</span>
                </div>
                <SegmentedTabs
                  :model-value="networkRetries"
                  :options="retryOptions"
                  variant="capsule"
                  size="sm"
                  block
                  aria-label="网络断连自动重试"
                  @update:model-value="$emit('update:networkRetries', Number($event))"
                />
              </div>
            </div>
          </div>

          <!-- TAB 3: LOCAL CLI & SKILL BRIDGE (Merged from standalone Agent Setup Modal) -->
          <form
            v-else-if="section === 'agents'"
            id="ka-settings-cli-form"
            class="ka-settings-pane"
            @submit.prevent="$emit('save-detect-cli')"
          >
            <SegmentedTabs
              :model-value="agentSetupTab"
              :options="agentSetupTabOptions"
              variant="capsule"
              size="sm"
              block
              aria-label="本地智能体引擎"
              @update:model-value="$emit('switch-agent-tab', $event)"
            />

            <div class="ka-ai-setup-card">
              <div class="ka-ai-setup-head">
                <div class="ka-ai-setup-title">
                  <Icon icon="lucide:terminal" width="14.5" height="14.5" />
                  <span>一键复制受控指令，交由本地 AI 挂载 Skill 与 CLI</span>
                </div>
                <button
                  type="button"
                  class="ka-btn sm primary"
                  @click="$emit('copy-ai-prompt')"
                >
                  <Icon :icon="copiedSetupPrompt ? 'lucide:check' : 'lucide:copy'" width="12.5" height="12.5" />
                  <span>{{ copiedSetupPrompt ? '已复制配置指令' : '复制配置文案' }}</span>
                </button>
              </div>
              <p class="ka-ai-setup-desc">
                {{
                  runtimeMode === 'browser'
                    ? '日常在线创作无需安装本机环境。若希望在个人电脑上直连 Codex / Claude Code / Antigravity 并挂载生图视频 Skill，可复制下方受控指令发给本地 AI 助手：'
                    : '下方受控提示词内置「先列清单确认、禁用提权、目录隔离」约束，可发给本机 Antigravity、Codex 或 Claude Code 自动挂载：'
                }}
              </p>
              <pre class="ka-ai-setup-pre">{{ currentSetupPromptText }}</pre>
            </div>

            <div v-if="agentSetupTab === 'all'" class="ka-setup-runtime-list">
              <div
                v-for="rt in localCliRuntimes"
                :key="rt.id"
                class="ka-setup-runtime-row"
              >
                <div style="display: flex; flex-direction: column; gap: 3px; min-width: 0">
                  <div style="display: flex; align-items: center; gap: 7px; flex-wrap: wrap">
                    <strong style="font-size: 13px">{{ rt.name }}</strong>
                    <span class="ka-pill" :class="{ ok: rt.available }">
                      {{ rt.available ? '已就绪' : (rt.badge || '待连接') }}
                    </span>
                    <span v-if="rt.available && rt.default_model" class="mono" style="font-size: 11px; color: var(--st-text-3)">
                      {{ rt.default_model }}
                    </span>
                  </div>
                  <span style="font-size: 11.5px; color: var(--st-text-3)">
                    {{ rt.available ? '支持在 Agent 对话框切换模型与思考档位' : '复制上方文案发给本地 AI，或切到对应标签配置' }}
                  </span>
                </div>
                <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0">
                  <button
                    v-if="rt.available && agentEngine !== rt.id"
                    type="button"
                    class="ka-btn sm primary"
                    @click="$emit('pick-agent-engine', String(rt.id))"
                  >
                    切换使用
                  </button>
                  <button
                    type="button"
                    class="ka-btn sm"
                    @click="$emit('switch-agent-tab', rt.id)"
                  >
                    {{ rt.available ? '路径设置' : '单独配置' }}
                  </button>
                </div>
              </div>
            </div>

            <template v-else-if="selectedSetupRuntime">
              <div
                v-if="selectedSetupRuntime.desktop_note"
                style="padding: 10px 13px; border-radius: 12px; background: var(--st-inset); border: 1px solid var(--st-border); font-size: 12px; color: var(--st-text-2); line-height: 1.6"
              >
                {{ selectedSetupRuntime.desktop_note }}
              </div>

              <div v-if="runtimeMode === 'local'" class="ka-field">
                <label class="ka-label">
                  <span>自定义可执行文件路径</span>
                  <small style="font-weight: 400; color: var(--st-text-3)">可选，安装在非标准目录时填写</small>
                </label>
                <input
                  :value="cliCustomPathDraft"
                  class="ka-input"
                  :placeholder="`例如 ~/.local/bin/${selectedSetupRuntime.id === 'claude' ? 'claude' : selectedSetupRuntime.id}`"
                  @input="$emit('update:cliCustomPathDraft', ($event.target as HTMLInputElement).value)"
                />
              </div>
            </template>

            <div class="ka-security-notice" role="note">
              <div class="ka-security-notice-head">
                <Icon icon="lucide:shield-alert" width="14" height="14" style="flex-shrink: 0" />
                <strong>本机部署安全提醒</strong>
              </div>
              <div style="font-size: 11.8px; line-height: 1.55">
                本机 Python 模式直连终端 CLI 拥有本地读写权限，仅限 <code>127.0.0.1</code> 本机回环自用，切勿公网暴露；公网或团队托管请使用浏览器沙盒隔离的 Docker 容器版。
              </div>
            </div>
          </form>

          <!-- TAB 4: UPDATES -->
          <div v-else class="ka-settings-pane">
            <div class="ka-storage-card">
              <div class="ka-storage-head">
                <div class="ka-storage-title-group">
                  <span class="ka-storage-icon-badge">
                    <Icon icon="lucide:refresh-cw" :class="{ spin: updateStatus.checking }" width="15" height="15" />
                  </span>
                  <div class="ka-storage-title-text">
                    <div class="ka-storage-title-row">
                      <strong>小恐龙工作台 v{{ appVersion }}</strong>
                      <span class="ka-pill" :class="{ ok: !updateAvailable && !updateStatus.checking, 'warn-pill': updateAvailable }">
                        {{ updateStatus.checking ? '检查中' : updateAvailable ? `发现新版 ${updateStatus.latestVersion}` : '已是最新' }}
                      </span>
                    </div>
                    <span class="ka-storage-sub">
                      {{ runtimeMode === 'browser' ? 'Docker / 云端托管版通过拉取最新镜像平滑升级' : '本机桌面模式支持一键拉取最新发行版并热重启' }}
                    </span>
                  </div>
                </div>
                <div class="ka-storage-actions">
                  <button type="button" class="ka-btn sm" :disabled="updateStatus.checking || updatingSystem" @click="$emit('check-updates')">
                    <Icon icon="lucide:refresh-cw" :class="{ spin: updateStatus.checking }" width="12.5" height="12.5" />
                    <span>检查更新</span>
                  </button>
                  <button v-if="runtimeMode === 'local'" type="button" class="ka-btn sm primary" :disabled="updatingSystem" @click="$emit('run-update')">
                    <Icon :icon="updatingSystem ? 'lucide:loader-circle' : 'lucide:arrow-up-circle'" :class="{ spin: updatingSystem }" width="13.5" height="13.5" />
                    <span>{{ updatingSystem ? '更新中…' : '一键更新' }}</span>
                  </button>
                </div>
              </div>

              <div class="ka-storage-stats">
                <div class="ka-storage-stat-cell">
                  <small>当前运行版本</small>
                  <strong class="mono">v{{ appVersion }}</strong>
                </div>
                <div class="ka-storage-stat-cell">
                  <small>最新发布版本</small>
                  <strong class="mono">{{ updateStatus.latestVersion ? `v${String(updateStatus.latestVersion).replace(/^v/i, '')}` : `v${appVersion}` }}</strong>
                </div>
                <div class="ka-storage-stat-cell">
                  <small>运行环境</small>
                  <strong>{{ runtimeMode === 'browser' ? '浏览器隔离容器' : '本机 Python 服务' }}</strong>
                </div>
              </div>

              <p class="ka-storage-note">
                <Icon icon="lucide:github" width="14.5" height="14.5" style="flex-shrink: 0; margin-top: 2px; color: var(--st-text-2)" />
                <span>
                  开源仓库地址：
                  <a href="https://github.com/yukkcat/klong-studio" target="_blank" rel="noopener noreferrer" class="ka-link" style="color: var(--st-text); text-decoration: underline">
                    github.com/yukkcat/klong-studio
                  </a>
                  （MIT License，支持多架构 Docker 镜像与本地 Agent Skill 部署）。
                </span>
              </p>
            </div>
          </div>
        </div>

        <!-- Band 4: Fixed Footer Bar (54px, Always Anchored Like aigate) -->
        <footer class="ka-modal-foot-bar">
          <template v-if="section === 'connections'">
            <div style="display: flex; align-items: center; gap: 8px">
              <button
                v-if="editingConnection && !editingConnection.readonly"
                type="button"
                class="ka-btn danger"
                :disabled="savingConnection || testingConnection"
                @click="$emit('delete-connection')"
              >
                删除
              </button>
              <button
                v-if="editingConnection && editingConnection.key_configured"
                type="button"
                class="ka-btn"
                :disabled="testingConnection || savingConnection"
                @click="$emit('test-connection')"
              >
                <Icon v-if="testingConnection" icon="lucide:loader-circle" class="spin" width="13" height="13" />
                <span>刷新模型</span>
              </button>
            </div>
            <div class="ka-modal-foot-actions">
              <button type="button" class="ka-btn" @click="$emit('close')">关闭</button>
              <button
                v-if="!editingConnection?.readonly"
                type="submit"
                form="ka-settings-conn-form"
                class="ka-btn primary"
                style="min-width: 92px"
                :disabled="savingConnection || testingConnection || (!editingConnection && !connectionForm.api_key.trim())"
              >
                <Icon v-if="savingConnection || testingConnection" icon="lucide:loader-circle" class="spin" width="13.5" height="13.5" />
                <span>{{ savingConnection || testingConnection ? '同步中…' : '保存' }}</span>
              </button>
            </div>
          </template>

          <template v-else-if="section === 'storage'">
            <span style="font-size: 11.5px; color: var(--st-text-3)">网络与超时修改实时生效</span>
            <div class="ka-modal-foot-actions">
              <button type="button" class="ka-btn primary" @click="$emit('close')">完成</button>
            </div>
          </template>

          <template v-else-if="section === 'agents'">
            <span style="font-size: 11.5px; color: var(--st-text-3)">
              {{ runtimeMode === 'local' ? '已启用本机 CLI 桥接检测' : '当前为云端浏览器隔离模式' }}
            </span>
            <div class="ka-modal-foot-actions">
              <template v-if="runtimeMode === 'local' && agentSetupTab === 'all'">
                <button
                  type="button"
                  class="ka-btn primary"
                  :disabled="probingCliRuntimes"
                  @click="$emit('refresh-all-cli')"
                >
                  <Icon :icon="probingCliRuntimes ? 'lucide:loader-circle' : 'lucide:refresh-cw'" :class="{ spin: probingCliRuntimes }" width="13" height="13" />
                  <span>{{ probingCliRuntimes ? '检测中…' : '重新检测全部' }}</span>
                </button>
              </template>
              <template v-else-if="runtimeMode === 'local' && selectedSetupRuntime">
                <button
                  type="submit"
                  form="ka-settings-cli-form"
                  class="ka-btn"
                  :class="{ primary: selectedSetupRuntime.available && !cliCustomPathDraft.trim() }"
                  :disabled="probingCliRuntimes || installingCliRuntime"
                >
                  <Icon :icon="probingCliRuntimes ? 'lucide:loader-circle' : 'lucide:refresh-cw'" :class="{ spin: probingCliRuntimes }" width="13" height="13" />
                  <span>{{ probingCliRuntimes ? '检测中…' : (cliCustomPathDraft.trim() ? '保存并重测' : '重新检测') }}</span>
                </button>
                <button
                  v-if="!selectedSetupRuntime.available && selectedSetupRuntime.can_auto_install"
                  type="button"
                  class="ka-btn primary"
                  :disabled="installingCliRuntime || probingCliRuntimes"
                  @click="$emit('install-cli')"
                >
                  <Icon :icon="installingCliRuntime ? 'lucide:loader-circle' : 'lucide:download'" :class="{ spin: installingCliRuntime }" width="13.5" height="13.5" />
                  <span>{{ installingCliRuntime ? '安装中…' : '自动安装' }}</span>
                </button>
                <button
                  v-else-if="selectedSetupRuntime.available && agentEngine !== selectedSetupRuntime.id"
                  type="button"
                  class="ka-btn primary"
                  @click="$emit('pick-agent-engine', String(selectedSetupRuntime.id))"
                >
                  <span>切换至 {{ selectedSetupRuntime.name }}</span>
                </button>
              </template>
              <button type="button" class="ka-btn" @click="$emit('close')">关闭</button>
            </div>
          </template>

          <template v-else>
            <a
              href="https://github.com/yukkcat/klong-studio/releases"
              target="_blank"
              rel="noopener noreferrer"
              class="ka-link"
            >
              查看版本发行日志 ↗
            </a>
            <div class="ka-modal-foot-actions">
              <button type="button" class="ka-btn" @click="$emit('close')">关闭</button>
            </div>
          </template>
        </footer>
      </section>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed } from 'vue'
import SegmentedTabs, { type TabOption } from './SegmentedTabs.vue'

const props = defineProps<{
  open: boolean
  section: 'connections' | 'storage' | 'agents' | 'updates'
  runtimeMode: 'local' | 'browser'
  appVersion: string
  connections: Array<any>
  editingConnectionId: string
  editingConnection: Record<string, any> | null
  connectionForm: { name: string; base_url: string; api_key: string; default_model: string; m2a_protocol: boolean }
  testingConnection: boolean
  savingConnection: boolean
  syncedCounts: { image: number; video: number; chat: number }
  storageStatus: Record<string, any>
  storageDraftPath: string
  storageBusy: boolean
  requestTimeout: number
  networkRetries: number
  updateStatus: { latestVersion: string; checking: boolean; checked: boolean; error: string }
  updateAvailable: boolean
  updatingSystem: boolean
  formatBytesFn: (v: number) => string
  agentSetupTab: 'all' | 'agy' | 'codex' | 'claude'
  agentSetupTabOptions: TabOption<any>[]
  localCliRuntimes: Array<any>
  selectedSetupRuntime: Record<string, any> | null
  currentSetupPromptText: string
  copiedSetupPrompt: boolean
  cliCustomPathDraft: string
  probingCliRuntimes: boolean
  installingCliRuntime: boolean
  agentEngine: string
}>()

defineEmits<{
  (e: 'close'): void
  (e: 'update:section', v: 'connections' | 'storage' | 'agents' | 'updates'): void
  (e: 'new-connection'): void
  (e: 'select-connection', id: string): void
  (e: 'delete-connection'): void
  (e: 'update-form', patch: Record<string, any>): void
  (e: 'test-connection'): void
  (e: 'save-connection'): void
  (e: 'update:storageDraftPath', v: string): void
  (e: 'pick-folder'): void
  (e: 'open-folder'): void
  (e: 'reset-folder'): void
  (e: 'save-folder'): void
  (e: 'persist-browser'): void
  (e: 'clear-browser'): void
  (e: 'update:requestTimeout', v: number): void
  (e: 'update:networkRetries', v: number): void
  (e: 'check-updates'): void
  (e: 'run-update'): void
  (e: 'switch-agent-tab', tab: any): void
  (e: 'copy-ai-prompt'): void
  (e: 'pick-agent-engine', id: string): void
  (e: 'update:cliCustomPathDraft', v: string): void
  (e: 'refresh-all-cli'): void
  (e: 'save-detect-cli'): void
  (e: 'install-cli'): void
}>()

const readyConnectionCount = computed(() => (
  (props.connections || []).filter((c) => c?.key_configured).length
))

const modalTabOptions = computed(() => [
  { value: 'connections', label: '密钥', icon: 'lucide:key-round' },
  { value: 'storage', label: '存储与网络', icon: 'lucide:hard-drive' },
  { value: 'agents', label: '本地联动', icon: 'lucide:terminal' },
  { value: 'updates', label: '更新', icon: 'lucide:refresh-cw', dot: props.updateAvailable },
])

const timeoutOptions = [
  { value: 300, label: '5 分钟' },
  { value: 600, label: '10 分钟' },
  { value: 900, label: '15 分钟' },
  { value: 1200, label: '20 分钟' },
]

const retryOptions = [
  { value: 0, label: '不重试' },
  { value: 1, label: '重试 1 次' },
  { value: 2, label: '重试 2 次' },
]

const isCustomGateway = computed(() => {
  const url = String(props.connectionForm.base_url || '').trim().toLowerCase()
  return Boolean(url && !url.includes('klong.lat'))
})

const hasSyncedAny = computed(() => (
  props.syncedCounts.image + props.syncedCounts.video + props.syncedCounts.chat > 0
))
</script>
