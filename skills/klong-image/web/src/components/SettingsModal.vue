<template>
  <Transition name="ka-dialog">
    <div v-if="open" class="ka-backdrop" @mousedown.self="$emit('close')">
      <section class="ka-modal ka-settings-modal" role="dialog" aria-modal="true" aria-label="设置">
        <!-- Band 1: Fixed Header (54px, Matches aigate) -->
        <header class="ka-modal-head">
          <div class="ka-modal-head-left">
            <strong class="ka-modal-title">设置</strong>
            <span
              class="ka-pill ka-head-badge"
              :class="{ ok: readyConnectionCount > 0, 'warn-pill': readyConnectionCount === 0 }"
            >
              <span class="ka-status-dot" :class="{ warn: readyConnectionCount === 0 }"></span>
              <span>{{ readyConnectionCount > 0 ? `已就绪 (${readyConnectionCount} 组密钥)` : '待配置密钥' }}</span>
            </span>
          </div>
          <button type="button" class="ka-icon-btn" title="关闭 (Esc)" @click="$emit('close')">
            <Icon icon="lucide:x" width="15" height="15" />
          </button>
        </header>

        <!-- Band 2: Fixed 3-Tab Concentric Subbar (密钥 | 存储与网络 | Agent 联动) -->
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

        <!-- Band 3: Independent Scrollable Body -->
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
                <span class="ka-status-dot" :class="{ warn: !conn.key_configured }"></span>
                <span>{{ conn.name }}</span>
                <span v-if="conn.readonly" class="ka-preset-tag">内置</span>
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

            <div v-if="editingConnection?.readonly" class="ka-preset-banner">
              当前为服务端环境变量内置密钥（真实密钥在服务端隔离保管，前端不暴露明文）。你也可以点击上方「<strong>+ 新增密钥</strong>」添加个人 API Key，系统会自动优先使用你的个人密钥。
            </div>

            <div class="ka-field">
              <label class="ka-label">
                <span>接口地址 (Base URL)</span>
                <small class="ka-label-hint">兼容 OpenAI / Gemini / AIGate / New API</small>
              </label>
              <input
                :value="connectionForm.base_url"
                class="ka-input"
                :disabled="editingConnection?.readonly"
                placeholder="https://api.openai.com 或任意兼容网关地址"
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
                :placeholder="editingConnection?.readonly ? '服务端环境变量安全托管' : editingConnection?.key_hint ? `已保存 (${editingConnection.key_hint})，留空保持不变` : '粘贴 sk-...'"
                autocomplete="off"
                @input="$emit('update-form', { api_key: ($event.target as HTMLInputElement).value })"
              />
            </div>

            <div class="ka-field">
              <label class="ka-label">
                <span>备注名称</span>
                <small class="ka-label-hint">可选，多组密钥自动按模型路由</small>
              </label>
              <input
                :value="connectionForm.name"
                class="ka-input"
                :disabled="editingConnection?.readonly"
                placeholder="留空按网关或分组自动命名"
                @input="$emit('update-form', { name: ($event.target as HTMLInputElement).value })"
              />
            </div>

            <div v-if="!editingConnection?.readonly" class="ka-field">
              <div class="ka-label">
                <span>协议适配 (Protocol)</span>
                <small class="ka-label-hint">自动适配下网关默认优先异步任务并自动回退</small>
              </div>
              <div class="ka-field-row is-compact-selects ka-proto-select-grid">
                <div class="ka-field">
                  <small class="ka-proto-sub-label">图像协议</small>
                  <CustomSelect
                    :model-value="connectionForm.image_protocol || 'auto'"
                    :options="imageProtocolOptions"
                    variant="field"
                    sheet-title="选择图像接口协议"
                    :searchable="false"
                    :min-menu-width="228"
                    @update:model-value="$emit('update-form', { image_protocol: String($event) })"
                  />
                </div>
                <div class="ka-field">
                  <small class="ka-proto-sub-label">对话协议</small>
                  <CustomSelect
                    :model-value="connectionForm.chat_protocol || 'auto'"
                    :options="chatProtocolOptions"
                    variant="field"
                    sheet-title="选择对话接口协议"
                    :searchable="false"
                    :min-menu-width="228"
                    @update:model-value="$emit('update-form', { chat_protocol: String($event) })"
                  />
                </div>
                <div class="ka-field">
                  <small class="ka-proto-sub-label">视频协议</small>
                  <CustomSelect
                    :model-value="connectionForm.video_protocol || 'auto'"
                    :options="videoProtocolOptions"
                    variant="field"
                    sheet-title="选择视频接口协议"
                    :searchable="false"
                    :min-menu-width="228"
                    @update:model-value="$emit('update-form', { video_protocol: String($event) })"
                  />
                </div>
              </div>
            </div>

            <div class="ka-conn-summary-row">
              <span v-if="hasSyncedAny">
                已同步模型：图像 {{ syncedCounts.image }} / 视频 {{ syncedCounts.video }} / 对话 {{ syncedCounts.chat }}
              </span>
              <button
                type="button"
                class="ka-link ka-ml-auto"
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
                    <Icon icon="lucide:hard-drive" width="15.5" height="15.5" />
                  </span>
                  <div class="ka-storage-title-text">
                    <div class="ka-storage-title-row">
                      <strong>{{ runtimeMode === 'browser' ? '浏览器本地存储' : '本地作品保存目录' }}</strong>
                      <span v-if="runtimeMode === 'browser'" class="ka-pill" :class="{ ok: Boolean(storageStatus.browser_persisted) }">
                        {{ storageStatus.browser_persisted ? '持久化保护中' : '浏览器隔离存储' }}
                      </span>
                    </div>
                    <span class="ka-storage-sub">
                      {{
                        runtimeMode === 'browser'
                          ? (storageStatus.quota_bytes > 0
                              ? `浏览器可用配额约 ${formatBytesFn(storageStatus.quota_bytes)}`
                              : 'IndexedDB 本地存储，零服务端落盘')
                          : (storageStatus.output_dir || '本地磁盘作品保存目录')
                      }}
                    </span>
                  </div>
                </div>

                <div v-if="runtimeMode === 'browser'" class="ka-storage-actions">
                  <button
                    v-if="expiredCount > 0"
                    type="button"
                    class="ka-btn sm danger"
                    :disabled="storageBusy"
                    title="扫描全库并一键清理所有外链已过期的失效记录"
                    @click="$emit('cleanup-expired')"
                  >
                    <Icon icon="lucide:sparkles" width="12.5" height="12.5" />
                    <span>清理失效 ({{ expiredCount }})</span>
                  </button>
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
                    class="ka-input"
                    :disabled="storageStatus.locked || storageBusy"
                    @input="$emit('update:storageDraftPath', ($event.target as HTMLInputElement).value)"
                  />
                  <button v-if="!storageStatus.locked && !isBridgedLocal" type="button" class="ka-btn sm" :disabled="storageBusy" @click="$emit('pick-folder')">浏览</button>
                  <button v-if="!isBridgedLocal" type="button" class="ka-btn sm" :disabled="storageBusy" @click="$emit('open-folder')">打开</button>
                </div>
                <div v-if="!storageStatus.locked" class="ka-row-end">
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
              <template v-else>
                <div v-if="storageStatus.fs_access_supported" class="ka-storage-subbox">
                  <div class="ka-storage-subbox-info">
                    <div class="ka-storage-subbox-head">
                      <Icon icon="lucide:folder-open" width="14" height="14" style="color: var(--st-text-2); flex-shrink: 0" />
                      <strong>电脑本地目录自动落盘</strong>
                      <span
                        v-if="storageStatus.local_mirror_bound"
                        class="ka-pill"
                        :class="{ ok: storageStatus.local_mirror_permission === 'granted', 'warn-pill': storageStatus.local_mirror_permission !== 'granted' }"
                      >
                        {{ storageStatus.local_mirror_permission === 'granted' ? `自动写入：${storageStatus.local_mirror_name}` : `待恢复授权：${storageStatus.local_mirror_name}` }}
                      </span>
                    </div>
                    <small>授权后，网页每次新生成的原图与视频都会同步写入该本地文件夹，清理浏览器数据也不丢文件。</small>
                  </div>
                  <div class="ka-storage-subbox-acts">
                    <template v-if="!storageStatus.local_mirror_bound">
                      <button type="button" class="ka-btn sm primary" :disabled="storageBusy" @click="$emit('bind-local-dir')">
                        <Icon icon="lucide:folder-plus" width="12.5" height="12.5" />
                        <span>绑定文件夹</span>
                      </button>
                    </template>
                    <template v-else>
                      <button
                        v-if="storageStatus.local_mirror_permission !== 'granted'"
                        type="button"
                        class="ka-btn sm primary"
                        :disabled="storageBusy"
                        @click="$emit('regrant-local-dir')"
                      >
                        <span>恢复授权</span>
                      </button>
                      <button
                        type="button"
                        class="ka-btn sm"
                        :disabled="storageBusy || !(storageStatus.image_count > 0)"
                        title="将当前浏览器已有的本地作品补存到该文件夹"
                        @click="$emit('sync-local-dir')"
                      >
                        <span>补存历史</span>
                      </button>
                      <button type="button" class="ka-btn sm" :disabled="storageBusy" @click="$emit('bind-local-dir')">
                        <span>更换</span>
                      </button>
                      <button type="button" class="ka-btn sm danger" :disabled="storageBusy" @click="$emit('unbind-local-dir')">
                        <span>解除</span>
                      </button>
                    </template>
                  </div>
                </div>
              </template>

              <div class="ka-storage-subbox">
                <div class="ka-storage-subbox-info">
                  <div class="ka-storage-subbox-head">
                    <Icon icon="lucide:cloud-download" width="14" height="14" style="color: var(--st-text-2); flex-shrink: 0" />
                    <strong>全量作品备份与恢复</strong>
                  </div>
                  <small>打包导出原图/视频与提示词参数为 ZIP，可随时迁入新浏览器或新设备。</small>
                </div>
                <div class="ka-storage-subbox-acts">
                  <input
                    ref="backupZipInput"
                    type="file"
                    accept=".zip,application/zip"
                    style="display: none"
                    @change="onBackupFileChange"
                  />
                  <button
                    type="button"
                    class="ka-btn sm"
                    :disabled="storageBusy || !(storageStatus.image_count > 0)"
                    @click="$emit('export-backup')"
                  >
                    <Icon icon="lucide:download" width="12.5" height="12.5" />
                    <span>导出 ZIP</span>
                  </button>
                  <button
                    type="button"
                    class="ka-btn sm"
                    :disabled="storageBusy"
                    @click="backupZipInput?.click()"
                  >
                    <Icon icon="lucide:upload" width="12.5" height="12.5" />
                    <span>导入恢复</span>
                  </button>
                </div>
              </div>

              <p v-if="runtimeMode === 'browser'" class="ka-storage-note">
                <Icon icon="lucide:shield-check" width="14.5" height="14.5" class="ka-storage-note-icon" />
                <span>API 密钥（AES-GCM 256 位不可导出加密）、生成作品与对话均隔离保存在当前浏览器，服务端零落盘；上游临时外链在生成时自动转存本地防过期。</span>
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

          <!-- TAB 3: AGENT BRIDGE (Works on BOTH Web via Local Loopback Bridge AND Native Local Python!) -->
          <form
            v-else
            id="ka-settings-cli-form"
            class="ka-settings-pane"
            @submit.prevent="$emit('save-detect-cli')"
          >
            <!-- Web-to-Local Bridge Card (Lets hosted web pages link directly to local 127.0.0.1 Python Agent bridge!) -->
            <div v-if="runtimeMode === 'browser' || isBridgedLocal" class="ka-storage-card">
              <div class="ka-storage-head">
                <div class="ka-storage-title-group">
                  <span class="ka-storage-icon-badge">
                    <Icon icon="lucide:plug-zap" width="15.5" height="15.5" />
                  </span>
                  <div class="ka-storage-title-text">
                    <div class="ka-storage-title-row">
                      <strong>网页直连本机 Agent 服务</strong>
                      <span class="ka-pill" :class="{ ok: isBridgedLocal }">
                        {{ isBridgedLocal ? '已连接本机' : '未连接' }}
                      </span>
                    </div>
                    <span class="ka-storage-sub">
                      {{
                        isBridgedLocal
                          ? `当前网页已桥接至 ${bridgeUrl}，可直接调用本机 Codex / Claude Code / Antigravity`
                          : '在本机启动 prompt_studio.py 后填入终端令牌，网页端即可直接调用你电脑上的本地 Agent'
                      }}
                    </span>
                  </div>
                </div>
                <button
                  v-if="isBridgedLocal"
                  type="button"
                  class="ka-btn sm danger"
                  @click="$emit('disconnect-bridge')"
                >
                  断开本机桥接
                </button>
              </div>

              <div v-if="!isBridgedLocal" class="ka-bridge-form-grid">
                <input
                  :value="bridgeUrlDraft"
                  class="ka-input mono"
                  placeholder="http://127.0.0.1:8765"
                  @input="$emit('update:bridgeUrlDraft', ($event.target as HTMLInputElement).value)"
                />
                <input
                  :value="bridgeTokenDraft"
                  type="password"
                  class="ka-input mono"
                  placeholder="粘贴本机终端输出的联动令牌"
                  autocomplete="off"
                  @input="$emit('update:bridgeTokenDraft', ($event.target as HTMLInputElement).value)"
                  @keydown.enter.prevent="$emit('connect-bridge')"
                />
                <button
                  type="button"
                  class="ka-btn primary"
                  :disabled="connectingBridge || !bridgeTokenDraft.trim()"
                  @click="$emit('connect-bridge')"
                >
                  <Icon :icon="connectingBridge ? 'lucide:loader-circle' : 'lucide:link'" :class="{ spin: connectingBridge }" width="13.5" height="13.5" />
                  <span>{{ connectingBridge ? '连接中…' : '连接本机' }}</span>
                </button>
              </div>
            </div>

            <SegmentedTabs
              :model-value="agentSetupTab"
              :options="agentSetupTabOptions"
              variant="capsule"
              size="sm"
              block
              aria-label="智能体引擎"
              @update:model-value="$emit('switch-agent-tab', $event)"
            />

            <div v-if="runtimeMode === 'local' && agentSetupTab === 'all'" class="ka-setup-runtime-list">
              <div
                v-for="rt in localCliRuntimes"
                :key="rt.id"
                class="ka-setup-runtime-row"
              >
                <div class="ka-setup-rt-info">
                  <div class="ka-setup-rt-head">
                    <strong>{{ rt.name }}</strong>
                    <span class="ka-pill" :class="{ ok: rt.available }">
                      {{ rt.available ? '已就绪' : (rt.badge || '待检测') }}
                    </span>
                    <span v-if="rt.available && rt.default_model" class="ka-setup-rt-model mono">
                      {{ rt.default_model }}
                    </span>
                  </div>
                  <span class="ka-setup-rt-sub">
                    {{ rt.available ? '可在 Agent 对话框直接切换模型与思考档位' : '本机未检测到命令，可复制下方指令自动安装或手动指定路径' }}
                  </span>
                </div>
                <div class="ka-setup-rt-acts">
                  <button
                    v-if="rt.available && agentEngine !== rt.id"
                    type="button"
                    class="ka-btn sm primary"
                    @click="$emit('pick-agent-engine', String(rt.id))"
                  >
                    使用
                  </button>
                  <button
                    type="button"
                    class="ka-btn sm"
                    @click="$emit('switch-agent-tab', rt.id)"
                  >
                    {{ rt.available ? '路径' : '配置' }}
                  </button>
                </div>
              </div>
            </div>

            <template v-else-if="runtimeMode === 'local' && selectedSetupRuntime">
              <div v-if="selectedSetupRuntime.desktop_note" class="ka-subnote-box">
                {{ selectedSetupRuntime.desktop_note }}
              </div>
              <div class="ka-field">
                <label class="ka-label">
                  <span>自定义可执行文件路径</span>
                  <small class="ka-label-hint">可选，安装在非标准目录时填写</small>
                </label>
                <input
                  :value="cliCustomPathDraft"
                  class="ka-input mono"
                  :placeholder="`例如 ~/.local/bin/${selectedSetupRuntime.id === 'claude' ? 'claude' : selectedSetupRuntime.id}`"
                  @input="$emit('update:cliCustomPathDraft', ($event.target as HTMLInputElement).value)"
                />
              </div>
            </template>

            <div class="ka-ai-setup-card">
              <div class="ka-ai-setup-head">
                <div class="ka-ai-setup-title">
                  <Icon icon="lucide:terminal" width="14" height="14" />
                  <span>一键复制指令，交由本地 AI 自动挂载 Skill 与启动桥接</span>
                </div>
                <button
                  type="button"
                  class="ka-btn sm primary"
                  @click="$emit('copy-ai-prompt')"
                >
                  <Icon :icon="copiedSetupPrompt ? 'lucide:check' : 'lucide:copy'" width="12.5" height="12.5" />
                  <span>{{ copiedSetupPrompt ? '已复制' : '复制指令' }}</span>
                </button>
              </div>
              <pre class="ka-ai-setup-pre">{{ currentSetupPromptText }}</pre>
            </div>
          </form>
        </div>

        <!-- Band 4: Fixed Footer Bar -->
        <footer class="ka-modal-foot-bar">
          <template v-if="section === 'connections'">
            <div class="ka-inline-actions">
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
                class="ka-btn primary ka-min-btn"
                :disabled="savingConnection || testingConnection || (!editingConnection && !connectionForm.api_key.trim())"
              >
                <Icon v-if="savingConnection || testingConnection" icon="lucide:loader-circle" class="spin" width="13.5" height="13.5" />
                <span>{{ savingConnection || testingConnection ? '同步中…' : '保存' }}</span>
              </button>
            </div>
          </template>

          <template v-else-if="section === 'storage'">
            <span class="ka-foot-hint">网络与超时修改实时生效</span>
            <div class="ka-modal-foot-actions">
              <button type="button" class="ka-btn primary" @click="$emit('close')">完成</button>
            </div>
          </template>

          <template v-else>
            <span class="ka-foot-hint">
              {{ runtimeMode === 'local' ? (isBridgedLocal ? '已通过本机回环安全桥接' : '本机 CLI 桥接仅限 127.0.0.1 回环调用') : '本机回环桥接仅限 127.0.0.1，不经过第三方服务器' }}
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
                  <span>{{ probingCliRuntimes ? '检测中…' : '重新检测' }}</span>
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
        </footer>
      </section>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed, ref } from 'vue'
import type { ConnectionChatProtocol, ConnectionImageProtocol, ConnectionVideoProtocol } from '../imageModels'
import CustomSelect, { type SelectOption } from './CustomSelect.vue'
import SegmentedTabs, { type TabOption } from './SegmentedTabs.vue'

const props = defineProps<{
  open: boolean
  section: 'connections' | 'storage' | 'agents'
  runtimeMode: 'local' | 'browser'
  isBridgedLocal: boolean
  bridgeUrl: string
  bridgeUrlDraft: string
  bridgeTokenDraft: string
  connectingBridge: boolean
  connections: Array<any>
  editingConnectionId: string
  editingConnection: Record<string, any> | null
  connectionForm: {
    name: string
    base_url: string
    api_key: string
    default_model: string
    image_protocol: ConnectionImageProtocol
    chat_protocol: ConnectionChatProtocol
    video_protocol: ConnectionVideoProtocol
  }
  testingConnection: boolean
  savingConnection: boolean
  syncedCounts: { image: number; video: number; chat: number }
  storageStatus: Record<string, any>
  expiredCount?: number
  storageDraftPath: string
  storageBusy: boolean
  requestTimeout: number
  networkRetries: number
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

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'update:section', v: 'connections' | 'storage' | 'agents'): void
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
  (e: 'cleanup-expired'): void
  (e: 'bind-local-dir'): void
  (e: 'regrant-local-dir'): void
  (e: 'unbind-local-dir'): void
  (e: 'sync-local-dir'): void
  (e: 'export-backup'): void
  (e: 'import-backup', file: File): void
  (e: 'update:requestTimeout', v: number): void
  (e: 'update:networkRetries', v: number): void
  (e: 'switch-agent-tab', tab: any): void
  (e: 'copy-ai-prompt'): void
  (e: 'pick-agent-engine', id: string): void
  (e: 'update:cliCustomPathDraft', v: string): void
  (e: 'refresh-all-cli'): void
  (e: 'save-detect-cli'): void
  (e: 'install-cli'): void
  (e: 'update:bridgeUrlDraft', v: string): void
  (e: 'update:bridgeTokenDraft', v: string): void
  (e: 'connect-bridge'): void
  (e: 'disconnect-bridge'): void
}>()

const backupZipInput = ref<HTMLInputElement | null>(null)
const expiredCount = computed(() => Math.max(0, Number(props.expiredCount ?? props.storageStatus?.expired_count ?? 0)))

function onBackupFileChange(ev: Event) {
  const input = ev.target as HTMLInputElement | null
  const file = input?.files?.[0]
  if (file) emit('import-backup', file)
  if (input) input.value = ''
}

const readyConnectionCount = computed(() => (
  (props.connections || []).filter((c) => c?.key_configured).length
))

const modalTabOptions = computed(() => [
  { value: 'connections', label: '密钥', icon: 'lucide:key-round' },
  { value: 'storage', label: '存储与网络', icon: 'lucide:hard-drive' },
  { value: 'agents', label: 'Agent 联动', icon: 'lucide:terminal', dot: props.isBridgedLocal },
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

const imageProtocolOptions: SelectOption[] = [
  { value: 'auto', label: '自动适配 (异步优先)', sublabel: '网关优先 /v1/images/tasks，不支持自动回退' },
  { value: 'async-tasks', label: '异步任务 (/v1/images/tasks)', sublabel: '任务轮询防超时，支持页面刷新续取' },
  { value: 'openai-images', label: 'OpenAI 图像 (/v1/images)', sublabel: '标准 generations / edits 接口' },
  { value: 'gemini-native', label: 'Gemini 原生 (/v1beta)', sublabel: '支持 8K、透明图层、无损直超分与视频/PDF输入' },
  { value: 'openai-chat', label: 'Chat 生图 (/v1/chat)', sublabel: 'OpenRouter / 多模态对话出图' },
  { value: 'openai-responses', label: 'Responses (/v1/responses)', sublabel: 'OpenAI Responses image_generation 工具' },
]

const chatProtocolOptions: SelectOption[] = [
  { value: 'auto', label: '自动适配', sublabel: '按接口地址与多模态视频附件自动选择' },
  { value: 'openai-chat', label: 'OpenAI Chat (/v1/chat)', sublabel: '通用 /v1/chat/completions 流式协议' },
  { value: 'openai-responses', label: 'OpenAI Responses (/v1/responses)', sublabel: '新一代 Responses 流式推理与工具协议' },
  { value: 'gemini-native', label: 'Gemini 原生 (/v1beta)', sublabel: '原生支持 MP4 视频理解 (识视频) 与 YouTube' },
  { value: 'anthropic-messages', label: 'Anthropic (/v1/messages)', sublabel: 'Claude 原生 Messages 流式与扩展思考' },
]

const videoProtocolOptions: SelectOption[] = [
  { value: 'auto', label: '自动适配', sublabel: '默认 /v1/videos，Google 官方自动切 Veo 预测' },
  { value: 'openai-videos', label: '视频任务 (/v1/videos)', sublabel: '通用异步视频任务创建与轮询' },
  { value: 'gemini-predict', label: 'Veo 原生 (:predictLongRunning)', sublabel: 'Google Gemini / Vertex Veo 异步长任务' },
]

const hasSyncedAny = computed(() => (
  props.syncedCounts.image + props.syncedCounts.video + props.syncedCounts.chat > 0
))
</script>
