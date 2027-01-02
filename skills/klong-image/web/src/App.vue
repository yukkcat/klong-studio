<template>
  <div class="ka-app" :class="[`is-view-${activeView}`, { 'is-kbd-open': isMobileKeyboardOpen }]">
    <!-- ==================== 1. TOP NAVIGATION BAR (Modular aigate 3-Column Symmetric Frosted Header) ==================== -->
    <TopNavbar
      :active-view="activeView"
      :nav-options="headerNavOptions"
      :mobile-header-title="mobileHeaderTitle"
      :app-version="appVersion"
      :latest-version="updateStatus.latestVersion"
      :update-available="updateAvailable"
      :color-theme="colorTheme"
      :has-any-ready-key="hasAnyReadyKey"
      :settings-loading="!settingsReady"
      :only-preset-keys="onlyPresetKeys"
      :ready-group-count="readyGroupCount"
      :active-connection-label="activeConnectionLabel"
      :is-bridged-local="isBridgedLocal"
      :inspector-count="inspectorEntries.length"
      :has-running-inspector-job="hasRunningInspectorJob"
      @switch-view="switchView($event)"
      @toggle-sidebar="toggleAgentSidebar"
      @new-chat="startNewAgentSession"
      @toggle-inspector="agentInspectorOpen = !agentInspectorOpen"
      @toggle-theme="toggleColorTheme"
      @open-settings="openSettings($event)"
      @open-updater="openUpdaterModal"
    />

    <!-- ==================== 2. MAIN VIEWPORT ==================== -->
    <main class="ka-main">
      <Transition name="ka-page" mode="out-in">
        <!-- ---------- PAGE 1: 小恐龙 AGENT MULTIMODAL WORKSPACE ---------- -->
        <section
          v-if="activeView === 'agent'"
          key="agent"
          class="ka-agent-shell"
          :class="{
            'has-left-panel': agentSidebarOpen,
            'has-right-panel': agentInspectorOpen && inspectorEntries.length > 0,
          }"
        >
          <!-- Mobile Drawer Scrim Backdrops -->
          <div
            v-if="agentSidebarOpen"
            class="ka-mobile-scrim is-sidebar-scrim"
            aria-hidden="true"
            @click="toggleAgentSidebar"
          ></div>
          <div
            v-if="agentInspectorOpen && inspectorEntries.length > 0"
            class="ka-mobile-scrim is-inspector-scrim"
            aria-hidden="true"
            @click="agentInspectorOpen = false"
          ></div>

          <!-- Collapsible Left History Sidebar -->
          <aside class="ka-agent-sidebar" :class="{ collapsed: !agentSidebarOpen }" aria-label="历史对话侧栏">
            <div class="ka-sidebar-inner">
              <div class="ka-sidebar-head">
                <span class="ka-sidebar-title">对话记录</span>
                <div style="display: inline-flex; align-items: center; gap: 4px">
                  <button type="button" class="ka-icon-btn" title="新对话" @click="startNewAgentSession">
                    <Icon icon="lucide:plus" width="15" height="15" />
                  </button>
                  <button type="button" class="ka-icon-btn" title="收起侧栏" @click="toggleAgentSidebar">
                    <Icon icon="lucide:panel-left-close" width="15" height="15" />
                  </button>
                </div>
              </div>

              <div class="ka-sidebar-list">
                <div v-if="!initialSessionsLoaded && !agentSessions.length && showDelayedSessionsSkeleton" class="ka-sidebar-skeleton-wrap" aria-live="polite">
                  <div class="ka-session-skeleton"><span style="width: 72%"></span></div>
                  <div class="ka-session-skeleton"><span style="width: 54%"></span></div>
                  <div class="ka-session-skeleton"><span style="width: 80%"></span></div>
                </div>

                <div v-else-if="initialSessionsLoaded && !agentSessions.length" class="ka-sidebar-empty">
                  暂无历史对话
                </div>

                <div
                  v-for="sess in agentSessions"
                  :key="sess.id"
                  class="ka-session-item"
                  :class="{
                    active: (pendingSessionId || activeAgentSession?.id) === sess.id,
                    'is-pinned': Boolean(sess.pinned),
                  }"
                  @click="renamingSessionId !== sess.id && openAgentSession(sess.id)"
                >
                  <span v-if="sess.status === 'running'" class="ka-status-dot" style="flex-shrink: 0"></span>
                  <Icon
                    v-else-if="sess.pinned"
                    icon="lucide:pin"
                    width="12"
                    height="12"
                    class="ka-session-pin-indicator"
                  />
                  <input
                    v-if="renamingSessionId === sess.id"
                    v-model="renameSessionDraft"
                    type="text"
                    class="ka-session-rename-input"
                    maxlength="48"
                    @click.stop
                    @keydown.enter.prevent="commitRenameAgentSession(sess)"
                    @keydown.esc.stop.prevent="cancelRenameAgentSession"
                    @blur="commitRenameAgentSession(sess)"
                  />
                  <span
                    v-else
                    class="ka-session-title"
                    title="双击可重命名标题"
                    @dblclick.stop="startRenameAgentSession(sess)"
                  >
                    {{ sess.title || '新对话' }}
                  </span>
                  <div v-if="renamingSessionId !== sess.id" class="ka-session-actions" @click.stop>
                    <button
                      type="button"
                      class="ka-session-act-btn"
                      :class="{ 'is-pinned': Boolean(sess.pinned) }"
                      :title="sess.pinned ? '取消置顶' : '置顶对话'"
                      @click="togglePinAgentSession(sess)"
                    >
                      <Icon icon="lucide:pin" width="12" height="12" />
                    </button>
                    <button
                      type="button"
                      class="ka-session-act-btn"
                      title="重命名标题"
                      @click="startRenameAgentSession(sess)"
                    >
                      <Icon icon="lucide:pencil" width="12" height="12" />
                    </button>
                    <button
                      type="button"
                      class="ka-session-act-btn is-danger"
                      title="删除对话"
                      @click="deleteAgentSession(sess.id)"
                    >
                      <Icon icon="lucide:trash-2" width="12.5" height="12.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </aside>

          <!-- Right Main Chat Canvas -->
          <div class="ka-agent-main">
            <!-- Floating Sidebar Expand Trigger when Collapsed -->
            <div v-if="!agentSidebarOpen" class="ka-sidebar-float-trigger">
              <button type="button" class="ka-icon-btn" title="展开对话记录" @click="toggleAgentSidebar">
                <Icon icon="lucide:panel-left-open" width="16" height="16" />
              </button>
            </div>

            <!-- Floating Right Execution Inspector Trigger when Collapsed -->
            <div v-if="inspectorEntries.length && !agentInspectorOpen" class="ka-inspector-float-trigger">
              <button type="button" class="ka-inspector-open-pill" title="展开工具执行台" @click="agentInspectorOpen = true">
                <span class="ka-inspector-dot" :class="{ running: hasRunningInspectorJob }"></span>
                <span>执行台 ({{ inspectorEntries.length }})</span>
                <Icon icon="lucide:panel-right-open" width="14" height="14" />
              </button>
            </div>

            <div ref="agentScrollEl" class="ka-agent-scroll" @click="onAgentScrollBlankClick($event)">
              <div class="ka-agent-column">
                <!-- Delayed Loading State ONLY if initial empty-to-session fetch takes > 260ms -->
                <div v-if="!activeAgentSession && delayedLoadingSessionId" class="ka-session-loading-pane" aria-live="polite">
                  <Icon icon="lucide:loader-circle" class="spin" width="20" height="20" />
                  <span>正在加载对话…</span>
                </div>

                <!-- Empty State (Vertically Centered + Quick Starter Capsules) -->
                <div v-else-if="!activeAgentSession || !activeAgentSession.messages?.length" class="ka-agent-hero">
                  <img src="/logo.png" alt="小恐龙 Agent" class="ka-hero-avatar" />
                  <h1>{{ agentDisplayName(agentEngine) }}</h1>
                  <p>
                    {{
                      agentEngine === 'api'
                        ? '支持实时联网检索、网页正文读取、内置词库参考，或一句话直接调用生图与视频模型创作。'
                        : `已连接本机 ${agentDisplayName(agentEngine)}，原生支持联网、Skills、MCP 与本地创作联动。`
                    }}
                  </p>
                  <div class="ka-hero-starters">
                    <button
                      v-for="starter in agentHeroStarters"
                      :key="starter.label"
                      type="button"
                      class="ka-hero-starter-pill"
                      @click="applyHeroStarter(starter.prompt)"
                    >
                      <Icon :icon="starter.icon" width="13.5" height="13.5" />
                      <span>{{ starter.label }}</span>
                    </button>
                  </div>
                </div>

                <!-- Left / Right Conversation Stream -->
                <div v-else class="ka-chat-stream" :class="{ 'is-switching': Boolean(delayedLoadingSessionId && activeAgentSession?.id !== delayedLoadingSessionId) }">
                  <template v-for="msg in activeAgentSession.messages" :key="msg.id">
                    <!-- User Message (Right-Aligned Soft Rounded Bubble + Inline Edit & Retract) -->
                    <div v-if="msg.role === 'user'" class="ka-msg-row is-user">
                      <div v-if="editingUserMsgId === msg.id" class="ka-user-edit-card">
                        <div v-if="editingUserAssetIds.length" class="ka-user-refs" style="justify-content: flex-start">
                          <div v-for="aid in editingUserAssetIds" :key="aid" class="ka-ref-tile" style="width: 44px; height: 44px">
                            <video
                              v-if="assetById(aid)?.media_type === 'video'"
                              :src="assetById(aid)?.url"
                              muted
                              playsinline
                              preload="metadata"
                              style="width: 100%; height: 100%; object-fit: cover"
                            ></video>
                            <img v-else-if="assetById(aid)" :src="assetById(aid)?.url" alt="参考素材" />
                            <button type="button" class="ka-ref-del" title="移除此素材" @click="removeEditingUserAsset(aid)">
                              <Icon icon="lucide:x" width="10" height="10" />
                            </button>
                          </div>
                        </div>
                        <textarea
                          v-model="editingUserText"
                          class="ka-user-edit-textarea"
                          rows="3"
                          placeholder="修改提问内容，保存后将从此处重新生成…"
                          @keydown.meta.enter.prevent="submitEditUserMessage(msg)"
                          @keydown.ctrl.enter.prevent="submitEditUserMessage(msg)"
                          @keydown.esc.stop.prevent="cancelEditUserMessage"
                        ></textarea>
                        <div class="ka-user-edit-foot">
                          <small style="color: var(--st-text-3)">Ctrl/Cmd + Enter 重发</small>
                          <div style="display: inline-flex; gap: 6px">
                            <button type="button" class="ka-btn sm" @click="cancelEditUserMessage">取消</button>
                            <button
                              type="button"
                              class="ka-btn sm primary"
                              :disabled="!editingUserText.trim()"
                              @click="submitEditUserMessage(msg)"
                            >
                              保存并重发
                            </button>
                          </div>
                        </div>
                      </div>
                      <template v-else>
                        <div v-if="msg.asset_ids?.length" class="ka-user-refs">
                          <template v-for="aid in msg.asset_ids" :key="aid">
                            <video
                              v-if="assetById(aid)?.media_type === 'video'"
                              :src="assetById(aid)?.url"
                              muted
                              controls
                              playsinline
                              preload="metadata"
                              class="ka-user-ref-thumb"
                              style="object-fit: cover"
                            ></video>
                            <img
                              v-else-if="assetById(aid)"
                              :src="assetById(aid)?.url"
                              alt="参考图"
                              class="ka-user-ref-thumb"
                            />
                          </template>
                        </div>
                        <div class="ka-user-bubble" @click="onTapMessageBubble(msg.id)">{{ msg.content }}</div>
                        <div
                          class="ka-msg-toolbar is-user-toolbar"
                          :class="{ 'is-pinned-visible': activeTappedMsgId === msg.id }"
                        >
                          <button
                            type="button"
                            class="ka-msg-icon-btn"
                            title="编辑并重发"
                            aria-label="编辑并重发"
                            @click.stop="startEditUserMessage(msg)"
                          >
                            <Icon icon="lucide:pencil" width="13" height="13" />
                          </button>
                          <button
                            type="button"
                            class="ka-msg-icon-btn"
                            title="撤回至输入框"
                            aria-label="撤回至输入框"
                            @click.stop="retractUserMessage(msg)"
                          >
                            <Icon icon="lucide:corner-up-left" width="13.5" height="13.5" />
                          </button>
                          <button
                            type="button"
                            class="ka-msg-icon-btn"
                            :class="{ 'is-copied': copiedChatMsgId === msg.id }"
                            :title="copiedChatMsgId === msg.id ? '已复制' : '复制文本'"
                            aria-label="复制文本"
                            @click.stop="copyChatMessageText(msg)"
                          >
                            <Icon :icon="copiedChatMsgId === msg.id ? 'lucide:check' : 'lucide:copy'" width="13" height="13" />
                          </button>
                          <button
                            type="button"
                            class="ka-msg-icon-btn is-danger"
                            :disabled="isAgentRunning"
                            title="删除本轮问答"
                            aria-label="删除本轮问答"
                            @click.stop="deleteChatMessage(msg, true)"
                          >
                            <Icon icon="lucide:trash-2" width="13" height="13" />
                          </button>
                        </div>
                      </template>
                    </div>

                    <!-- Assistant Message (Left-Aligned 小恐龙 Agent Block) -->
                    <div v-else class="ka-msg-row is-assistant">
                      <div class="ka-agent-avatar">
                        <img src="/logo.png" alt="小恐龙 Agent" />
                      </div>

                      <div class="ka-agent-body" @click="onTapAssistantBody(msg.id, $event)">
                        <div class="ka-agent-meta">
                          <span class="ka-agent-name">{{ agentDisplayName(msg.engine) }}</span>
                          <span v-if="cleanMsgModelLabel(msg.model)" class="ka-msg-model">{{ cleanMsgModelLabel(msg.model) }}</span>
                          <span v-if="formatEffortShort(msg.reasoning_effort)" class="ka-pill">{{ formatEffortShort(msg.reasoning_effort) }}</span>
                          <span v-if="msg.stopped" class="ka-pill">已停止</span>
                        </div>

                        <!-- Collapsible Streaming Thinking Block -->
                        <div
                          v-if="msg.thinking || msg.has_reasoning || msg.reasoning_tokens > 0 || (msg.status === 'streaming' && !msg.content && !(msg.tool_calls?.length))"
                          class="ka-think-box"
                          :class="{ expanded: isThinkExpanded(msg), 'is-live': msg.status === 'streaming' && !msg.thinking_done }"
                        >
                          <button
                            type="button"
                            class="ka-think-toggle"
                            :style="{ cursor: msg.thinking ? 'pointer' : 'default' }"
                            @click="toggleThink(msg)"
                          >
                            <Icon
                              :icon="msg.status === 'streaming' && !msg.thinking_done ? 'lucide:loader-circle' : 'lucide:lightbulb'"
                              :class="{ spin: msg.status === 'streaming' && !msg.thinking_done }"
                              width="13"
                              height="13"
                            />
                            <span class="ka-think-toggle-label">
                              {{
                                msg.status === 'streaming' && !msg.thinking_done
                                  ? (extractActiveThinkingHeadline(msg.thinking)
                                      ? `正在思考：${extractActiveThinkingHeadline(msg.thinking)}`
                                      : '正在深度思考…')
                                  : '已深度思考'
                              }}
                            </span>
                            <span v-if="msg.thinking_seconds" class="ka-think-sec">{{ msg.thinking_seconds }}s</span>
                            <Icon
                              v-if="msg.thinking"
                              icon="lucide:chevron-right"
                              width="13"
                              height="13"
                              class="ka-think-chevron"
                            />
                          </button>

                          <div
                            v-if="msg.thinking && isThinkExpanded(msg)"
                            class="ka-think-content ka-md-prose"
                            v-html="renderThinkingHtml(msg.thinking, msg.status === 'streaming' && !msg.thinking_done)"
                          ></div>
                        </div>

                        <!-- Live Tool Call Traces (Click to Focus in Right Execution Panel) -->
                        <div v-if="msg.tool_calls?.length" class="ka-tool-list">
                          <button
                            v-for="(tc, tIdx) in msg.tool_calls"
                            :key="tIdx"
                            type="button"
                            class="ka-tool-pill clickable"
                            :class="{
                              running: tc.status === 'running',
                              awaiting: tc.status === 'awaiting_approval',
                              error: tc.status === 'error',
                            }"
                            title="在右侧执行台查看或审批"
                            @click="focusInspectorTool(msg.id, Number(tIdx))"
                          >
                            <Icon
                              :icon="
                                tc.status === 'awaiting_approval'
                                  ? 'lucide:shield-check'
                                  : tc.status === 'running'
                                    ? 'lucide:loader-circle'
                                    : tc.status === 'error'
                                      ? 'lucide:circle-x'
                                      : tc.name === 'web_search'
                                        ? 'lucide:globe'
                                        : tc.name === 'fetch_webpage'
                                          ? 'lucide:book-open'
                                          : tc.name === 'search_prompt_library'
                                            ? 'lucide:library'
                                            : 'lucide:wrench'
                              "
                              :class="{ spin: tc.status === 'running' }"
                              width="12"
                              height="12"
                            />
                            <span>{{ formatToolCallSummary(tc) }}</span>
                            <Icon icon="lucide:chevron-right" width="12" height="12" style="opacity: 0.6" />
                          </button>
                        </div>

                        <!-- Streamed Markdown Prose Content -->
                        <div
                          v-if="msg.content"
                          class="ka-msg-prose ka-md-prose"
                          :class="{ 'is-error': msg.is_error }"
                          @click="onProseClick"
                        >
                          <div class="ka-md-body" v-html="renderMarkdownHtml(msg.content, msg.status === 'streaming')"></div>
                          <span v-if="msg.status === 'streaming'" class="ka-stream-caret"></span>
                        </div>

                        <!-- Embedded Generation Result Cards -->
                        <div v-for="jref in (msg.jobs || [])" :key="jref.id" class="ka-plan-card">
                          <template v-if="agentJobsById[jref.id]">
                            <div class="ka-plan-head">
                              <strong style="font-size: 13.5px">
                                {{ agentJobsById[jref.id].media_type === 'video' ? '视频生成结果' : '图像生成结果' }}
                              </strong>
                              <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap">
                                <span v-if="agentJobsById[jref.id].connection_name" class="ka-pill">{{ agentJobsById[jref.id].connection_name }}</span>
                                <span class="ka-pill">{{ agentJobsById[jref.id].model }}</span>
                                <span
                                  v-if="(agentJobsById[jref.id].reference_count || agentJobsById[jref.id].references?.length || jref.reference_count || jref.reference_asset_ids?.length)"
                                  class="ka-pill ok"
                                >
                                  {{ agentJobsById[jref.id].reference_count || agentJobsById[jref.id].references?.length || jref.reference_count || jref.reference_asset_ids?.length }}图参考
                                </span>
                                <span v-if="jref.output_format || (agentJobsById[jref.id].output_format && agentJobsById[jref.id].output_format !== 'auto')" class="ka-pill">
                                  {{ String(jref.output_format || agentJobsById[jref.id].output_format).toUpperCase() }}
                                </span>
                                <span class="ka-pill">
                                  {{ agentJobsById[jref.id].media_type === 'video'
                                    ? `${agentJobsById[jref.id].resolution || '720p'} / ${agentJobsById[jref.id].aspect_ratio || '16:9'}`
                                    : ((agentJobsById[jref.id].aspect_ratio && agentJobsById[jref.id].aspect_ratio !== 'auto')
                                        ? `${agentJobsById[jref.id].aspect_ratio} / ${agentJobsById[jref.id].image_size || agentJobsById[jref.id].size || '高清'}`
                                        : (agentJobsById[jref.id].image_size || agentJobsById[jref.id].size || '自适应')) }}
                                </span>
                                <span
                                  class="ka-pill"
                                  :class="{
                                    ok: agentJobsById[jref.id].status === 'completed',
                                    err: agentJobsById[jref.id].status === 'failed',
                                  }"
                                >
                                  {{ statusLabel(agentJobsById[jref.id].status) }}
                                </span>
                              </div>
                            </div>

                            <div
                              v-if="agentJobsById[jref.id].media_type === 'video' && ['queued', 'running'].includes(agentJobsById[jref.id].status)"
                              class="ka-plan-loading"
                            >
                              <div style="display: inline-flex; align-items: center; gap: 8px">
                                <Icon icon="lucide:loader-circle" class="spin" width="16" height="16" />
                                <span>
                                  正在渲染 {{ agentJobsById[jref.id].model }}
                                  <template v-if="extractJobProgressPercent(agentJobsById[jref.id]) > 0">
                                    ({{ extractJobProgressPercent(agentJobsById[jref.id]) }}%)
                                  </template>
                                  …
                                </span>
                              </div>
                              <div class="ka-shimmer-track" style="max-width: 240px">
                                <div
                                  v-if="extractJobProgressPercent(agentJobsById[jref.id]) > 0"
                                  class="ka-progress-fill"
                                  :style="{ width: `${Math.max(5, extractJobProgressPercent(agentJobsById[jref.id]))}%` }"
                                ></div>
                                <div v-else class="ka-shimmer-bar"></div>
                              </div>
                            </div>

                            <div
                              v-else-if="agentJobsById[jref.id].status === 'failed' && !(agentJobsById[jref.id].result?.images?.length)"
                              class="ka-plan-error"
                            >
                              <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px">
                                <strong style="font-size: 12.5px; color: var(--st-text)">{{ parseFriendlyJobError(agentJobsById[jref.id].error).title }}</strong>
                                <span style="font-size: 12px; color: var(--st-text-2); word-break: break-word">{{ parseFriendlyJobError(agentJobsById[jref.id].error).summary }}</span>
                              </div>
                              <div style="display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; flex-wrap: wrap">
                                <button
                                  v-if="agentJobsById[jref.id].remote_task_id"
                                  type="button"
                                  class="ka-btn sm primary"
                                  :disabled="rerunningInspectorJob"
                                  @click="resumeFailedAgentVideoJob(jref, agentJobsById[jref.id])"
                                >
                                  <Icon :icon="rerunningInspectorJob ? 'lucide:loader-circle' : 'lucide:cloud-download'" :class="{ spin: rerunningInspectorJob }" width="12" height="12" />{{ agentJobsById[jref.id].media_type === 'video' ? '续取成片' : '续取结果' }}
                                </button>
                                <button
                                  v-if="jref.prompt"
                                  type="button"
                                  class="ka-btn sm"
                                  @click="retryFailedAgentJob(jref)"
                                >
                                  <Icon icon="lucide:refresh-cw" width="12" height="12" />带入工作台重试
                                </button>
                              </div>
                            </div>

                            <div v-else-if="agentJobsById[jref.id].result?.videos?.length" class="ka-plan-shot is-video">
                              <video
                                :src="agentJobsById[jref.id].result.videos[0].url"
                                controls
                                autoplay
                                loop
                                muted
                                playsinline
                              ></video>
                            </div>

                            <div
                              v-else-if="(agentJobsById[jref.id].result?.images?.length) || ['queued', 'running'].includes(agentJobsById[jref.id].status)"
                              class="ka-plan-grid"
                              :class="{ single: Math.max(agentJobsById[jref.id].result?.images?.length || 0, Number(agentJobsById[jref.id].count) || 1) === 1 }"
                            >
                              <div
                                v-for="img in (agentJobsById[jref.id].result?.images || [])"
                                :key="img.id || img.index"
                                class="ka-plan-shot"
                                style="position: relative; overflow: hidden"
                                @click="openGeneratedImage(img)"
                              >
                                <div v-if="!isImgLoaded(img.url)" class="ka-img-shimmer" aria-hidden="true"></div>
                                <img
                                  :src="img.url"
                                  alt=""
                                  class="ka-progressive-img"
                                  :class="{ 'is-loaded': isImgLoaded(img.url) }"
                                  @load="markImgLoaded(img.url)"
                                  @error="markImgLoaded(img.url)"
                                />
                              </div>
                              <div
                                v-for="rem in (['queued', 'running'].includes(agentJobsById[jref.id].status) ? Math.max(0, (Number(agentJobsById[jref.id].count) || 1) - (agentJobsById[jref.id].result?.images?.length || 0)) : 0)"
                                :key="`ag-skel-${rem}`"
                                class="ka-batch-skeleton-card"
                                style="aspect-ratio: 1 / 1; min-height: 180px"
                              >
                                <div class="ka-img-shimmer" aria-hidden="true"></div>
                                <div class="ka-skeleton-center">
                                  <div class="ka-skeleton-ring">
                                    <Icon icon="lucide:loader-circle" class="spin" width="16" height="16" />
                                  </div>
                                  <strong class="ka-skeleton-title">
                                    正在渲染 {{ (jref.output_format || '').toUpperCase() || agentJobsById[jref.id].model }}
                                  </strong>
                                </div>
                              </div>
                            </div>

                            <div v-if="agentJobsById[jref.id].status === 'completed'" class="ka-plan-actions">
                              <template v-if="agentJobsById[jref.id].result?.images?.length">
                                <button type="button" class="ka-btn sm" @click="sendJobToImage(agentJobsById[jref.id])">
                                  <Icon icon="lucide:pencil" width="13" height="13" />精修改图
                                </button>
                                <button type="button" class="ka-btn sm" @click="sendJobToVideo(agentJobsById[jref.id])">
                                  <Icon icon="lucide:video" width="13" height="13" />一键转视频
                                </button>
                                <button
                                  type="button"
                                  class="ka-btn sm"
                                  style="margin-left: auto"
                                  :disabled="isImageCopying(`agent-${jref.id}`)"
                                  @click="copyMediaImage(agentJobsById[jref.id].result.images[0].url, `agent-${jref.id}`)"
                                >
                                  <Icon
                                    :icon="isImageCopying(`agent-${jref.id}`) ? 'lucide:loader-circle' : (isImageCopied(`agent-${jref.id}`) ? 'lucide:check' : 'lucide:copy')"
                                    :class="{ spin: isImageCopying(`agent-${jref.id}`) }"
                                    width="13"
                                    height="13"
                                  />{{ isImageCopied(`agent-${jref.id}`) ? '已复制' : '复制图片' }}
                                </button>
                                <a
                                  :href="downloadHref(agentJobsById[jref.id].result.images[0].url)"
                                  download
                                  class="ka-btn sm primary"
                                  @click.prevent.stop="downloadMediaFile(agentJobsById[jref.id].result.images[0].url, agentJobsById[jref.id].result.images[0].output || `klong-image-${jref.id}.png`)"
                                >
                                  <Icon icon="lucide:download" width="13" height="13" />下载原图
                                </a>
                              </template>
                              <template v-else-if="agentJobsById[jref.id].result?.videos?.length">
                                <a
                                  :href="downloadHref(agentJobsById[jref.id].result.videos[0].url)"
                                  download
                                  class="ka-btn sm primary"
                                  @click.prevent.stop="downloadMediaFile(agentJobsById[jref.id].result.videos[0].url, agentJobsById[jref.id].result.videos[0].output || `klong-video-${jref.id}.mp4`)"
                                >
                                  <Icon icon="lucide:download" width="13" height="13" />下载视频
                                </a>
                              </template>
                            </div>
                          </template>
                        </div>

                        <!-- Minimal Pure-Icon Assistant Toolbar (Copy, Regenerate, More Menu; Pinned on Latest Only) -->
                        <div
                          v-if="msg.status !== 'streaming'"
                          class="ka-msg-toolbar is-assistant-toolbar"
                          :class="{
                            'is-pinned-visible': msg.id === latestAssistantMsgId || retryModelMenuMsgId === msg.id || activeTappedMsgId === msg.id,
                          }"
                        >
                          <button
                            v-if="msg.content"
                            type="button"
                            class="ka-msg-icon-btn"
                            :class="{ 'is-copied': copiedChatMsgId === msg.id }"
                            :title="copiedChatMsgId === msg.id ? '已复制' : '复制回复'"
                            aria-label="复制回复"
                            @click.stop="copyChatMessageText(msg)"
                          >
                            <Icon :icon="copiedChatMsgId === msg.id ? 'lucide:check' : 'lucide:copy'" width="13.5" height="13.5" />
                          </button>

                          <button
                            type="button"
                            class="ka-msg-icon-btn"
                            :disabled="isAgentRunning"
                            title="重新生成"
                            aria-label="重新生成"
                            @click.stop="regenerateAssistantMessage(msg)"
                          >
                            <Icon icon="lucide:refresh-cw" width="13.5" height="13.5" />
                          </button>

                          <button
                            v-if="msg.is_error && retryModelOptions.length > 1"
                            type="button"
                            class="ka-msg-act-btn is-highlight ka-msg-more-trigger"
                            :disabled="isAgentRunning"
                            title="切换其他模型重跑本轮"
                            @click.stop="openMsgMoreMenu(msg.id, $event, 'models')"
                          >
                            <Icon icon="lucide:chevrons-up-down" width="12" height="12" />
                            <span>换模型重试</span>
                          </button>

                          <button
                            type="button"
                            class="ka-msg-icon-btn ka-msg-more-trigger"
                            :class="{ 'is-active': retryModelMenuMsgId === msg.id && msgMoreSubView === 'actions' }"
                            title="更多操作"
                            aria-label="更多操作"
                            @click.stop="openMsgMoreMenu(msg.id, $event, 'actions')"
                          >
                            <Icon icon="lucide:ellipsis" width="15" height="15" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </template>
                </div>
              </div>
            </div>

            <!-- Floating Bottom Composer Card (+ Slash Command Menu, 新对话 & Stop Button Inside) -->
            <div class="ka-composer-dock">
              <Transition name="ka-dialog">
                <div v-if="slashMenuVisible" class="ka-slash-popover" role="listbox" aria-label="快捷创作指令">
                  <div class="ka-slash-head">
                    <span>快捷指令（↑↓ 选择，Enter 填入，Esc 关闭）</span>
                  </div>
                  <button
                    v-for="(cmd, sIdx) in filteredSlashCommands"
                    :key="cmd.cmd"
                    type="button"
                    class="ka-slash-item"
                    :class="{ active: sIdx === slashMenuIndex }"
                    @mouseenter="slashMenuIndex = sIdx"
                    @mousedown.prevent="applySlashCommand(cmd)"
                  >
                    <span class="ka-slash-icon"><Icon :icon="cmd.icon" width="14" height="14" /></span>
                    <div class="ka-slash-meta">
                      <strong>{{ cmd.cmd }}</strong>
                      <small>{{ cmd.desc }}</small>
                    </div>
                  </button>
                </div>
              </Transition>
              <input
                ref="agentFileInput"
                type="file"
                accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                multiple
                style="display: none"
                @change="onAgentFilePick"
              />
              <div
                class="ka-composer-card"
                :class="{ 'is-dragover': agentDragOver }"
                @dragover.prevent="agentDragOver = true"
                @dragleave="agentDragOver = false"
                @drop.prevent="onAgentDrop"
              >
                <!-- Attached Image/Video Thumbnails (Horizontal Strip Above Textarea) -->
                <div v-if="agentAttachedAssets.length" class="ka-composer-attachments">
                  <div v-for="a in agentAttachedAssets" :key="a.id" class="ka-ref-tile ka-composer-thumb">
                    <video
                      v-if="a.media_type === 'video'"
                      :src="a.url"
                      muted
                      playsinline
                      preload="metadata"
                      style="width: 100%; height: 100%; object-fit: cover"
                    ></video>
                    <img v-else :src="a.url" :alt="a.name" />
                    <button type="button" class="ka-ref-del" title="移除此素材" @click="removeAgentAsset(a.id)">
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </div>
                </div>

                <!-- Quick Asset Reference Strip (+ Direct Local Image/Video Upload Tile) -->
                <div v-if="agentAssetPickerOpen" class="ka-composer-asset-strip">
                  <button
                    type="button"
                    class="ka-ref-dash"
                    style="width: 44px; height: 44px; flex-shrink: 0; font-size: 10.5px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px"
                    title="从本地上传图片或视频（支持识图与识视频）"
                    @click="agentFileInput?.click()"
                  >
                    <Icon icon="lucide:upload" width="13.5" height="13.5" />
                    <span>上传</span>
                  </button>
                  <div
                    v-for="img in boardAssets.slice(0, 12)"
                    :key="img.id"
                    role="button"
                    tabindex="0"
                    class="ka-ref-tile ka-picker-tile"
                    style="width: 44px; height: 44px; flex-shrink: 0"
                    :title="img.name"
                    @click="attachAgentAsset(img)"
                    @keydown.enter.prevent="attachAgentAsset(img)"
                  >
                    <video
                      v-if="img.media_type === 'video'"
                      :src="img.url"
                      muted
                      playsinline
                      preload="metadata"
                      style="width: 100%; height: 100%; object-fit: cover"
                    ></video>
                    <img v-else :src="img.url" :alt="img.name" />
                    <button
                      type="button"
                      class="ka-ref-del"
                      title="删除此引用素材"
                      aria-label="删除此引用素材"
                      @click.stop="deleteQuickReferenceAsset(img)"
                    >
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </div>
                </div>

                <div class="ka-composer-top">
                  <textarea
                    ref="agentInputEl"
                    v-model="agentDraft"
                    rows="1"
                    class="ka-composer-input"
                    :placeholder="agentComposerPlaceholder"
                    @input="resizeAgentComposer"
                    @keydown="onAgentKeydown"
                  ></textarea>
                </div>

                <div class="ka-composer-bottom">
                  <div class="ka-composer-pills">
                    <button
                      type="button"
                      class="ka-composer-icon-pill is-attach"
                      :class="{ active: agentAssetPickerOpen || agentAttachedAssets.length > 0 }"
                      :disabled="uploadingAgentImage"
                      :title="boardAssets.length ? '上传图片/视频或引用近期作品（支持识图识视频）' : '上传或粘贴图片/视频'"
                      aria-label="添加图片或视频素材"
                      @click="onAgentRefClick"
                    >
                      <Icon v-if="uploadingAgentImage" icon="lucide:loader-circle" class="spin" width="14.5" height="14.5" />
                      <svg v-else width="14.5" height="14.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="3" ry="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
                      <span v-if="agentAttachedAssets.length" class="ka-attach-count">{{ agentAttachedAssets.length }}</span>
                    </button>

                    <CustomSelect
                      v-if="runtimeMode === 'local' || windowWidth > 820"
                      :model-value="agentEngine"
                      :options="agentEngineSelectOptions"
                      variant="pill"
                      :searchable="false"
                      :min-menu-width="242"
                      @update:model-value="onPickAgentEngine(String($event))"
                    />

                    <CustomSelect
                      v-if="agentEngine === 'api'"
                      class="ka-composer-model-select"
                      :model-value="resolveScopedModelValue(agentConnectionId, agentModel, agentModelSelectOptions)"
                      :options="agentModelSelectOptions"
                      variant="pill"
                      :unconfigured="settingsReady && !hasAnyReadyKey"
                      :placeholder="(!settingsReady || hasAnyReadyKey) ? '选择模型' : '配置密钥'"
                      search-placeholder="搜索对话模型或分组…"
                      empty-text="当前密钥下暂无对话模型"
                      show-empty-action
                      empty-action-label="添加密钥"
                      allow-custom
                      :min-menu-width="276"
                      @update:model-value="onPickScopedAgentModel($event)"
                      @intercept="openSettings('connections')"
                      @empty-action="openSettings('connections'); startNewConnection()"
                    />
                    <CustomSelect
                      v-else
                      class="ka-composer-model-select"
                      :model-value="cliAgentModel"
                      :options="cliModelSelectOptions"
                      variant="pill"
                      placeholder="选择模型"
                      search-placeholder="搜索或直接输入模型 ID…"
                      empty-text="输入自定义模型名称回车即可使用"
                      allow-custom
                      :searchable="true"
                      :min-menu-width="248"
                      @update:model-value="onPickCliAgentModel(String($event))"
                    />

                    <CustomSelect
                      :model-value="agentReasoningEffort"
                      :options="reasoningEffortSelectOptions"
                      variant="pill"
                      icon="lucide:brain"
                      :searchable="false"
                      :min-menu-width="206"
                      @update:model-value="onPickReasoningEffort(String($event))"
                    />

                    <button
                      type="button"
                      class="ka-composer-pill-btn"
                      :class="{ 'is-auto-mode': agentApprovalMode === 'auto' }"
                      :title="
                        runtimeMode === 'local' && agentEngine !== 'api'
                          ? (agentApprovalMode === 'manual'
                              ? '当前：本机 CLI 默认受控模式（点击切换为自动执行并允许在作品目录内直接写入）'
                              : '当前：本机 CLI 自动执行模式（拥有本地脚本执行与作品目录写入权限，点击切回受控模式）')
                          : (agentApprovalMode === 'manual'
                              ? '当前：调用生图/视频前滑出右侧面板选模型与参数（点击切换自动执行）'
                              : '当前：免询问直接调用工具（点击切换手动审批）')
                      "
                      @click="toggleAgentApprovalMode"
                    >
                      <Icon :icon="agentApprovalMode === 'manual' ? 'lucide:shield-check' : 'lucide:zap'" width="12.5" height="12.5" />
                      <span>{{ windowWidth <= 820 ? (agentApprovalMode === 'manual' ? '审批' : '自动') : (agentApprovalMode === 'manual' ? '手动审批' : '自动执行') }}</span>
                    </button>

                    <button
                      type="button"
                      class="ka-composer-icon-pill hide-mobile"
                      title="开启新对话"
                      aria-label="开启新对话"
                      @click="startNewAgentSession"
                    >
                      <Icon icon="lucide:plus" width="15" height="15" />
                    </button>
                  </div>

                  <button
                    v-if="isAgentRunning"
                    type="button"
                    class="ka-send-btn is-stop"
                    title="停止生成"
                    @click="stopAgentTurn"
                  >
                    <Icon icon="lucide:square" width="12" height="12" />
                  </button>
                  <button
                    v-else
                    type="button"
                    class="ka-send-btn"
                    :disabled="!agentDraft.trim() && !agentAttachedAssets.length"
                    title="发送 (Enter)"
                    @click="submitAgentTurn"
                  >
                    <Icon icon="lucide:arrow-up" width="15.5" height="15.5" />
                  </button>
                </div>
              </div>
              <div v-if="runtimeMode === 'local' && agentEngine !== 'api'" class="ka-cli-priv-hint">
                <Icon icon="lucide:shield-alert" width="12.5" height="12.5" style="flex-shrink: 0" />
                <span>本机 CLI 高权限模式：当前直连本地终端环境（工作目录已隔离至作品输出夹，仅限 127.0.0.1 本机自用，切勿公网暴露）</span>
              </div>
            </div>
          </div>

          <!-- Right High-End Tool Execution & Live Stage Panel -->
          <AgentInspector
            :open="agentInspectorOpen && inspectorEntries.length > 0"
            :entries="inspectorEntries"
            :selected-index="agentInspectorIndex"
            :jobs-by-id="agentJobsById"
            :image-model-options="imageModelSelectOptions"
            :video-model-options="videoModelSelectOptions"
            :approval-mode="agentApprovalMode"
            :approving="approvingToolCall"
            :rerunning="rerunningInspectorJob"
            :download-url-fn="downloadHref"
            :resolve-asset-fn="assetById"
            @close="agentInspectorOpen = false"
            @select="agentInspectorIndex = $event"
            @copy="copyPrompt($event)"
            @toggle-approval-mode="toggleAgentApprovalMode"
            @approve-tool="handleApproveToolCall($event)"
            @rerun="rerunInspectorEntry($event)"
            @open-workbench="openInspectorInWorkbench($event)"
            @preview-image="openGeneratedImage($event)"
            @edit-image="sendJobToImage($event)"
            @to-video="sendJobToVideo($event)"
            @copy-image="copyMediaImage($event.url, $event.key)"
            @download-media="downloadMediaFile($event.url, $event.name)"
          />
        </section>

        <!-- ---------- PAGE 2: 图片 (Compact aigate-Style Studio + Mobile Segmented Pane) ---------- -->
        <section
          v-else-if="activeView === 'create'"
          key="create"
          class="ka-workbench"
          :class="`is-mobile-${mobileImagePane}`"
        >
          <div class="ka-mobile-studio-switch">
            <SegmentedTabs
              v-model="mobileImagePane"
              :options="mobileImagePaneOptions"
              variant="capsule"
              size="sm"
              block
              aria-label="图片工作区切换"
            />
          </div>

          <aside class="ka-control-card" aria-label="生图控制栏">
            <div class="ka-control-scroll">
            <div v-if="form.task !== 'upscale'" class="ka-field">
              <div class="ka-label">
                <span>画面提示词</span>
                <button
                  type="button"
                  class="ka-link"
                  title="输入 @ 或点击此处选择/上传参考图并插入 @图1、@图2"
                  @click="imageMentionEl?.openMenuAtCursor()"
                >
                  @ 引用参考图
                </button>
              </div>
              <PromptMentionPopover
                ref="imageMentionEl"
                v-model="form.prompt"
                :items="imageMentionItems"
                :image-count="inputImages.length"
                :can-upload-image="inputImages.length < MAX_INPUT_IMAGES"
                :can-pick-gallery-image="inputImages.length < MAX_INPUT_IMAGES && allImageAssets.length > 0"
                placeholder="描述画面主体、构图、光线与材质；输入 @ 可关联 @图1 / @图2…"
                @submit="!isImageSubmitLocked && canSubmitImage && createJob()"
                @request-upload-image="onImageMentionRequestUpload"
                @request-pick-gallery-image="onImageMentionRequestGallery"
                @highlight-asset="pulseHighlightAsset"
              />
            </div>

            <div
              v-else
              class="ka-field"
              style="padding: 10px 12px; border-radius: 12px; background: var(--st-inset); border: 1px solid var(--st-border); gap: 5px"
            >
              <strong style="font-size: 12.5px; color: var(--st-text)">原生无损直超分 (task: upscale)</strong>
              <small style="font-size: 11.5px; color: var(--st-text-3); line-height: 1.5">
                上传 1 张待放大原图并选择下方 2K / 4K / 8K 目标清晰度，无需填写提示词即可零重绘无损直出高清大图。
              </small>
            </div>

            <div class="ka-field">
              <div class="ka-label">
                <span>{{ form.task === 'upscale' ? '待超分底图 (必选 1 张)' : '参考图片' }}</span>
                <div class="ka-inline-actions">
                  <button
                    v-if="allImageAssets.length"
                    type="button"
                    class="ka-link"
                    @click="imageAssetPickerOpen = !imageAssetPickerOpen"
                  >
                    {{ imageAssetPickerOpen ? '收起选图' : '作品选图' }}
                  </button>
                  <button
                    v-if="inputImages.length"
                    type="button"
                    class="ka-link"
                    @click="clearInputImages"
                  >
                    清空 ({{ inputImages.length }})
                  </button>
                </div>
              </div>
              <input ref="imageFileInput" type="file" accept="image/png,image/jpeg,image/webp" multiple style="display: none" @change="onImageFilePick" />
              <div
                class="ka-ref-grid"
                @dragover.prevent
                @drop.prevent="onImageDrop"
              >
                <div
                  v-for="(img, idx) in inputImages"
                  :key="img.id"
                  class="ka-ref-tile is-ordered"
                  :class="{
                    'is-highlighted': highlightedAssetKey === img.id,
                    'is-drop-target': dragSortOverKey === `img:${idx}`,
                  }"
                  :title="`第 ${idx + 1} 张参考图：${img.name || `图${idx + 1}`}（拖拽或点击底部箭头可调整上传顺序）`"
                  draggable="true"
                  @dragstart="onRefTileDragStart('image', idx, $event)"
                  @dragover.prevent="onRefTileDragOver('image', idx)"
                  @dragleave="onRefTileDragLeave('image', idx)"
                  @drop.stop.prevent="onRefTileDrop('image', idx)"
                  @dragend="onRefTileDragEnd"
                >
                  <img :src="img.previewUrl" alt="" />
                  <button
                    type="button"
                    class="ka-ref-idx-badge"
                    :title="`点击在提示词插入 @图${idx + 1}`"
                    @click.stop="insertImageMentionTag(idx + 1)"
                  >
                    @图{{ idx + 1 }}
                  </button>
                  <button type="button" class="ka-ref-del" title="移除此参考图" @click.stop="removeInputImage(img.id)">
                    <Icon icon="lucide:x" width="10" height="10" />
                  </button>
                  <div v-if="inputImages.length > 1" class="ka-ref-order-bar">
                    <button
                      type="button"
                      class="ka-ref-move-btn"
                      :disabled="idx === 0"
                      title="向前移动顺位"
                      @click.stop="moveInputImageOrder(idx, -1)"
                    >
                      <Icon icon="lucide:arrow-left" width="10" height="10" />
                    </button>
                    <button
                      type="button"
                      class="ka-ref-move-btn"
                      :disabled="idx === inputImages.length - 1"
                      title="向后移动顺位"
                      @click.stop="moveInputImageOrder(idx, 1)"
                    >
                      <Icon icon="lucide:arrow-right" width="10" height="10" />
                    </button>
                  </div>
                </div>
                <button v-if="inputImages.length < (form.task === 'upscale' ? 1 : MAX_INPUT_IMAGES)" type="button" class="ka-ref-dash is-ordered" title="上传或拖入参考图" @click="imageFileInput?.click()">
                  <Icon icon="lucide:plus" width="17" height="17" />
                </button>
              </div>
              <div v-if="imageAssetPickerOpen && allImageAssets.length" style="padding: 8px; background: var(--st-inset); border-radius: 10px; display: flex; flex-direction: column; gap: 7px">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap">
                  <div class="ka-picker-scope-bar">
                    <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'all' }" @click="refPickerScope = 'all'">全部作品</button>
                    <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'starred' }" @click="refPickerScope = 'starred'">星标常用</button>
                  </div>
                  <small style="font-size: 11px; color: var(--st-text-3)">点选追加参考</small>
                </div>
                <div v-if="scopedPickerImages.length" class="ka-ref-grid">
                  <div
                    v-for="img in scopedPickerImages.slice(0, 16)"
                    :key="img.id"
                    role="button"
                    tabindex="0"
                    class="ka-ref-tile ka-picker-tile"
                    style="width: 46px; height: 46px"
                    :title="`追加「${img.name}」为参考图`"
                    @click="sendAssetToImage(img, { append: form.task !== 'upscale', syncPrompt: false, keepPicker: form.task !== 'upscale' })"
                    @keydown.enter.prevent="sendAssetToImage(img, { append: form.task !== 'upscale', syncPrompt: false, keepPicker: form.task !== 'upscale' })"
                  >
                    <img :src="img.url" alt="" />
                    <button
                      type="button"
                      class="ka-ref-del"
                      title="删除此引用图片"
                      aria-label="删除此引用图片"
                      @click.stop="deleteQuickReferenceAsset(img)"
                    >
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </div>
                </div>
                <div v-else style="font-size: 11.5px; color: var(--st-text-3); padding: 4px 2px">
                  {{ refPickerScope === 'starred' ? '暂无星标图片，可在作品右上角点星标收藏常用参考' : '作品库暂无图片' }}
                </div>
              </div>

              <!-- Multimodal PDF / MP4 Video / YouTube Input for Banana 2 / 2.1 / 3 & Gemini 3.1 Image -->
              <template v-if="supportsMultimodalDocVideoImageInput(form.model) && form.task !== 'upscale'">
                <input ref="imageDocInput" type="file" accept="application/pdf,.pdf" hidden @change="onImageDocPick" />
                <input ref="imageVideoInput" type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov" hidden @change="onImageVideoPick" />
                <div class="ka-chip-row" style="margin-top: 2px">
                  <span v-if="imageDocFile" class="ka-pill ok" :title="imageDocFile.name">
                    <Icon icon="lucide:file-text" width="12" height="12" />
                    <span class="ka-truncate-140">{{ imageDocFile.name }}</span>
                    <button type="button" class="ka-icon-btn ka-xs-icon" title="移除 PDF" @click="clearImageDocFile">
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </span>
                  <button v-else type="button" class="ka-btn xs" title="上传 PDF 文档提取排版与内容生图" @click="imageDocInput?.click()">
                    <Icon icon="lucide:file-text" width="12" height="12" />
                    <span>+ PDF</span>
                  </button>

                  <span v-if="imageVideoFile" class="ka-pill ok" :title="imageVideoFile.name">
                    <Icon icon="lucide:video" width="12" height="12" />
                    <span class="ka-truncate-140">{{ imageVideoFile.name }}</span>
                    <button type="button" class="ka-icon-btn ka-xs-icon" title="移除参考视频" @click="clearImageVideoFile">
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </span>
                  <button v-else type="button" class="ka-btn xs" title="上传 MP4 视频理解分镜与角色生图" @click="imageVideoInput?.click()">
                    <Icon icon="lucide:video" width="12" height="12" />
                    <span>+ 视频</span>
                  </button>

                  <span v-if="form.youtube_url.trim() && !imageYoutubeOpen" class="ka-pill ok" :title="form.youtube_url">
                    <Icon icon="lucide:youtube" width="12" height="12" />
                    <span class="ka-truncate-140">YouTube 已关联</span>
                    <button type="button" class="ka-icon-btn ka-xs-icon" title="移除 YouTube 链接" @click="form.youtube_url = ''">
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </span>
                  <button v-else type="button" class="ka-btn xs" :class="{ active: imageYoutubeOpen }" title="关联 YouTube 视频直链作为视觉上下文" @click="imageYoutubeOpen = !imageYoutubeOpen">
                    <Icon icon="lucide:link" width="12" height="12" />
                    <span>+ YouTube</span>
                  </button>
                </div>
                <div v-if="imageYoutubeOpen" class="ka-inline-input-row" style="margin-top: 2px">
                  <input
                    v-model="form.youtube_url"
                    type="url"
                    class="ka-input"
                    style="height: 30px; font-size: 12px"
                    placeholder="粘贴 https://www.youtube.com/watch?v=... 链接"
                    @keydown.enter.prevent="imageYoutubeOpen = false"
                  />
                  <button type="button" class="ka-btn sm" style="height: 30px" @click="imageYoutubeOpen = false">确定</button>
                </div>
              </template>
            </div>

            <div class="ka-field">
              <div class="ka-label"><span>模型</span></div>
              <CustomSelect
                :model-value="resolveScopedModelValue(form.connection_id, form.model, imageModelSelectOptions)"
                :options="imageModelSelectOptions"
                variant="field"
                :unconfigured="!hasAnyReadyKey"
                :placeholder="!hasAnyReadyKey ? '请先配置密钥' : '选择图像模型'"
                search-placeholder="搜索图像模型或输入自定义模型 ID…"
                empty-text="当前密钥下暂无图像模型"
                show-empty-action
                empty-action-label="添加密钥"
                allow-custom
                :min-menu-width="368"
                @update:model-value="onPickScopedImageModel($event)"
                @intercept="openSettings('connections')"
                @empty-action="openSettings('connections'); startNewConnection()"
              />
            </div>

            <div v-if="isBanana3Family(form.model)" class="ka-field">
              <div class="ka-label">
                <span>创作模式</span>
                <small v-if="form.task === 'decompose'" class="ka-label-hint">一次返回多层透明 PNG</small>
              </div>
              <SegmentedTabs
                :model-value="form.task"
                :options="banana3TaskTabOptions"
                variant="capsule"
                size="sm"
                block
                aria-label="Banana 3 创作模式"
                @update:model-value="onSwitchBananaTask(String($event))"
              />
            </div>

            <div v-if="form.task !== 'upscale'" class="ka-field">
              <div class="ka-label">
                <span>画面比例</span>
                <div class="ka-inline-actions">
                  <button
                    type="button"
                    class="ka-link"
                    :class="{ 'is-active-link': activeImageRatio === 'auto' }"
                    @click="applyQuickRatio('auto')"
                  >
                    {{ activeImageRatio === 'auto' ? '自适应 ✓' : '自适应' }}
                  </button>
                  <button
                    type="button"
                    class="ka-link"
                    :class="{ 'is-active-link': showExtendedImageRatios }"
                    @click="moreImageRatiosOpen = !showExtendedImageRatios"
                  >
                    {{ showExtendedImageRatios ? '收起' : '更多' }}
                  </button>
                </div>
              </div>
              <div class="ka-ratio-grid cols-3 is-compact">
                <button
                  v-for="r in primaryImageRatios"
                  :key="r"
                  type="button"
                  class="ka-ratio-tile"
                  :class="{ active: activeImageRatio === r }"
                  @click="applyQuickRatio(r)"
                >
                  <span class="ka-ratio-shape" :style="ratioShapeStyle(r)"></span>
                  <span>{{ r }}</span>
                </button>
              </div>
              <div v-if="showExtendedImageRatios" class="ka-ratio-grid cols-3 is-compact">
                <button
                  v-for="r in extendedImageRatios"
                  :key="r"
                  type="button"
                  class="ka-ratio-tile"
                  :class="{ active: activeImageRatio === r }"
                  @click="applyQuickRatio(r)"
                >
                  <span class="ka-ratio-shape" :style="ratioShapeStyle(r)"></span>
                  <span>{{ r }}</span>
                </button>
              </div>
            </div>

            <div class="ka-field">
              <div class="ka-label"><span>{{ form.task === 'upscale' ? '目标超分清晰度' : '清晰度规格' }}</span></div>
              <SegmentedTabs
                :model-value="activeImageResolution"
                :options="imageResolutionTabOptions"
                variant="capsule"
                size="sm"
                block
                aria-label="清晰度规格"
                @update:model-value="applyQuickResolution($event)"
              />
            </div>

            <div v-if="supportsTransparentBackground(form.model) && form.task !== 'upscale'" class="ka-field">
              <div class="ka-label"><span>背景透明通道</span></div>
              <SegmentedTabs
                :model-value="form.background === 'transparent' ? 'transparent' : 'auto'"
                :options="imageBackgroundTabOptions"
                variant="capsule"
                size="sm"
                block
                aria-label="背景透明通道"
                @update:model-value="onSwitchImageBackground(String($event))"
              />
            </div>

            <div v-if="form.task !== 'upscale'" class="ka-field">
              <div class="ka-label"><span>生成张数</span></div>
              <SegmentedTabs
                v-model="form.count"
                :options="imageCountTabOptions"
                variant="capsule"
                size="sm"
                block
                aria-label="生成张数"
              />
            </div>

            <!-- Collapsible Advanced Options (Format, Quality, Thinking, Grounding, Concurrency, Mask, Exact Size, GIF, Extra JSON) -->
            <div class="ka-adv-box">
              <button
                type="button"
                class="ka-adv-toggle"
                :class="{ open: imageAdvancedOpen }"
                @click="toggleAdvancedPanel('image', $event)"
              >
                <div class="ka-adv-toggle-left">
                  <Icon icon="lucide:sliders-horizontal" width="13" height="13" />
                  <span>高级选项</span>
                  <span v-if="imageAdvancedSummary" class="ka-pill">{{ imageAdvancedSummary }}</span>
                </div>
                <Icon icon="lucide:chevron-down" width="13.5" height="13.5" class="ka-adv-chevron" :class="{ rotated: imageAdvancedOpen }" />
              </button>

              <div v-if="imageAdvancedOpen" class="ka-adv-body">
                <div class="ka-field-row is-compact-selects">
                  <div class="ka-field">
                    <div class="ka-label"><span>输出格式</span></div>
                    <CustomSelect
                      v-model="form.output_format"
                      :options="outputFormatOptions"
                      variant="field"
                      :searchable="false"
                      :min-menu-width="148"
                    />
                  </div>

                  <div v-if="supportedQualities.length" class="ka-field">
                    <div class="ka-label"><span>质量档位</span></div>
                    <CustomSelect
                      v-model="form.quality"
                      :options="qualitySelectOptions"
                      variant="field"
                      :searchable="false"
                      :min-menu-width="148"
                    />
                  </div>
                </div>

                <template v-if="supportsMultimodalDocVideoImageInput(form.model) && form.task !== 'upscale'">
                  <div class="ka-field">
                    <div class="ka-label"><span>构图思考档位</span></div>
                    <SegmentedTabs
                      v-model="form.thinking_level"
                      :options="imageThinkingTabOptions"
                      variant="capsule"
                      size="sm"
                      block
                      aria-label="构图思考档位"
                    />
                  </div>

                  <div class="ka-field">
                    <div class="ka-label"><span>实时联网与搜图参考</span></div>
                    <div class="ka-chip-row">
                      <button
                        type="button"
                        class="ka-filter-pill"
                        :class="{ active: Boolean(form.google_search) }"
                        @click="form.google_search = !form.google_search"
                      >
                        <Icon icon="lucide:globe" width="12.5" height="12.5" />
                        <span>Google 联网检索</span>
                      </button>
                      <button
                        type="button"
                        class="ka-filter-pill"
                        :class="{ active: Boolean(form.image_search) }"
                        @click="form.image_search = !form.image_search"
                      >
                        <Icon icon="lucide:image" width="12.5" height="12.5" />
                        <span>Google 搜图参考</span>
                      </button>
                    </div>
                  </div>
                </template>

                <div v-if="form.count > 1 && form.task !== 'upscale'" class="ka-field">
                  <div class="ka-label">
                    <span>并发策略</span>
                    <small class="ka-label-hint">
                      {{ isImageOnPreset ? '内置密钥限 1 并发' : `实际并发 ${resolveConcurrencyChoice(form.model, form.count, concurrencyMode)}` }}
                    </small>
                  </div>
                  <SegmentedTabs
                    :model-value="isImageOnPreset ? '1' : concurrencyMode"
                    :options="concurrencyModeOptions"
                    variant="capsule"
                    size="sm"
                    block
                    aria-label="并发策略"
                    @update:model-value="!isImageOnPreset && (concurrencyMode = String($event))"
                  />
                </div>

                <div v-if="isExactImageModel(form.model)" class="ka-field">
                  <div class="ka-label">
                    <span>精确像素尺寸</span>
                    <small class="ka-label-hint">宽x高</small>
                  </div>
                  <input v-model="form.size" class="ka-input" placeholder="例如 1920x1080" />
                </div>

                <div
                  v-if="supportsImageMask(form.model) && inputImages.length && form.task !== 'upscale' && !['gif', 'svg'].includes(form.output_format)"
                  class="ka-field"
                >
                  <div class="ka-label">
                    <span>蒙版局部重绘 (Mask)</span>
                    <small class="ka-label-hint">透明区域或白色遮罩为重绘区</small>
                  </div>
                  <input ref="maskFileInput" type="file" accept="image/png,image/webp" hidden @change="onMaskFilePick" />
                  <div class="ka-ref-grid">
                    <div v-if="maskPreviewUrl" class="ka-ref-tile">
                      <img :src="maskPreviewUrl" alt="蒙版" />
                      <button type="button" class="ka-ref-del" @click="clearMaskImage">
                        <Icon icon="lucide:x" width="10" height="10" />
                      </button>
                    </div>
                    <button v-else type="button" class="ka-ref-dash" title="上传蒙版图 (Mask)" @click="maskFileInput?.click()">
                      <Icon icon="lucide:plus" width="16" height="16" />
                    </button>
                  </div>
                </div>

                <div v-if="form.output_format === 'gif'" class="ka-subpanel-fields">
                  <div class="ka-label">
                    <span>GIF 动图参数</span>
                    <button
                      type="button"
                      class="ka-link"
                      :class="{ 'is-active-link': form.gif_only }"
                      @click="form.gif_only = !form.gif_only"
                    >
                      {{ form.gif_only ? '仅保留 GIF 动图' : '同时返回静态帧' }}
                    </button>
                  </div>
                  <div class="ka-field-row is-compact-selects">
                    <div class="ka-field">
                      <div class="ka-label"><small class="ka-label-hint">总帧数 (2-64)</small></div>
                      <input v-model="form.frame_count" type="number" min="2" max="64" class="ka-input" placeholder="例如 20" />
                    </div>
                    <div class="ka-field">
                      <div class="ka-label"><small class="ka-label-hint">单帧间隔 ms</small></div>
                      <input v-model="form.frame_duration_ms" type="number" min="20" max="2000" step="10" class="ka-input" placeholder="例如 200" />
                    </div>
                  </div>
                </div>

                <div class="ka-field">
                  <div class="ka-label">
                    <span>自定义扩展参数 (Extra JSON)</span>
                    <small class="ka-label-hint">原样合并透传上游</small>
                  </div>
                  <textarea
                    v-model="form.extra_body"
                    rows="2"
                    class="ka-extra-json-textarea"
                    placeholder='可选 JSON 对象，例如 {"seed": 42}'
                  ></textarea>
                </div>
              </div>
            </div>
            </div>

            <div class="ka-control-foot">
              <button
                type="button"
                class="ka-btn primary ka-submit-cta"
                :disabled="isImageSubmitLocked || !canSubmitImage"
                @click="createJob"
              >
                <Icon v-if="isImageSubmitLocked" icon="lucide:loader-circle" class="spin" width="15" height="15" />
                <span>
                  {{
                    submitting
                      ? '正在提交任务…'
                      : isImageSubmitLocked
                        ? '内置密钥运行中（限 1 并发）'
                        : (form.task === 'upscale'
                            ? (inputImages.length ? `开始 ${activeImageResolution || '4K'} 无损超分` : '请先上传 1 张待超分底图')
                            : (form.task === 'decompose' ? '拆解透明图层' : '立即生成'))
                  }}
                </span>
              </button>
            </div>
          </aside>

          <!-- Right Stage Card -->
          <div ref="imageStageCardEl" class="ka-stage-card">
            <header class="ka-stage-head">
              <div style="display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap">
                <template v-if="job">
                  <strong style="max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                    {{ deriveSmartJobTitle(job.prompt, job.name, 'image') }}
                  </strong>
                  <span class="ka-pill">{{ stageBatchImageCount || job.count || 1 }} 张画作</span>
                  <span v-if="job.connection_name" class="ka-pill">{{ job.connection_name }}</span>
                  <span class="ka-pill">{{ job.model }}</span>
                  <span v-if="jobStageSizeLabel" class="ka-pill">{{ jobStageSizeLabel }}</span>
                  <span v-if="job.reference_count || job.references?.length" class="ka-pill">{{ job.reference_count || job.references?.length }}图参考</span>
                  <span v-if="elapsed" class="ka-pill">{{ elapsed }}s</span>
                  <span v-if="['queued', 'running'].includes(job.status)" class="ka-pill">生成中</span>
                  <span v-else-if="stageBatchImageCount > 0 && !visibleBatchFailures.length" class="ka-pill ok">已完成</span>
                  <span v-else-if="stageBatchImageCount > 0 && visibleBatchFailures.length" class="ka-pill">
                    完成 {{ stageBatchImageCount }} 张 / {{ visibleBatchFailures.length }} 张待处理
                  </span>
                </template>
                <template v-else>
                  <strong>画作舞台</strong>
                  <span style="color: var(--st-text-3)">{{ boardImageAssets.length ? `近期 ${boardImageAssets.length} 张作品` : '等待提交任务' }}</span>
                </template>
              </div>

              <div style="display: flex; align-items: center; gap: 8px">
                <button
                  v-if="totalExpiredAssetCount > 0"
                  type="button"
                  class="ka-btn sm danger"
                  :disabled="cleaningExpiredBusy"
                  title="扫描全库并一键清理所有外链已过期失效的历史记录"
                  @click="cleanupBrokenBoardImages"
                >
                  <Icon :icon="cleaningExpiredBusy ? 'lucide:loader-circle' : 'lucide:trash-2'" :class="{ spin: cleaningExpiredBusy }" width="12.5" height="12.5" />
                  <span>清理失效项 ({{ totalExpiredAssetCount }})</span>
                </button>
                <StageHistoryPopover
                  :items="imageHistoryItems"
                  :active-id="job?.id || ''"
                  media-type="image"
                  wall-label="近期作品墙"
                  panel-title="生图创作记录"
                  @select="onPickImageHistory"
                  @refill="refillFromImageHistory"
                  @delete="deleteHistoryJobItem"
                  @delete-many="deleteHistoryJobIds"
                />
                <button v-if="job" type="button" class="ka-btn sm" @click="job = null">返回作品流</button>
              </div>
            </header>

            <div v-if="runningImageJobs.length > 0" class="ka-parallel-strip">
              <div class="ka-parallel-strip-left">
                <span class="ka-parallel-badge">
                  <Icon icon="lucide:loader-circle" class="spin" width="12.5" height="12.5" />
                  <span>后台并行 ({{ runningImageJobs.length }})</span>
                </span>
                <button
                  v-for="rj in runningImageJobs"
                  :key="rj.id"
                  type="button"
                  class="ka-parallel-pill"
                  :class="{ active: job?.id === rj.id }"
                  :title="rj.prompt || rj.model"
                  @click="focusRunningImageJob(rj)"
                >
                  <strong>{{ rj.model }}</strong>
                  <span>{{ (rj.result?.images?.length || 0) }}/{{ rj.count || 1 }}张</span>
                </button>
              </div>
              <small v-if="!isImageOnPreset" class="ka-parallel-hint">左侧可随时切换其他模型继续并行生成</small>
              <small v-else class="ka-parallel-hint">预设连接限 1 并发，添加个人密钥可多模型并行</small>
            </div>

            <div class="ka-stage-body">
              <template v-if="job">
                <!-- Whole-batch failure (0 images & not running) -->
                <div
                  v-if="stageBatchImageCount === 0 && !['queued', 'running'].includes(job.status) && visibleBatchFailures.length"
                  class="ka-stage-error-wrap"
                >
                  <div class="ka-stage-error-card">
                    <button
                      type="button"
                      class="ka-slot-err-close"
                      title="关闭报错提示"
                      @click="dismissAllCurrentJobErrors"
                    >
                      <Icon icon="lucide:x" width="14" height="14" />
                    </button>
                    <div class="ka-stage-err-badge">
                      <Icon icon="lucide:triangle-alert" width="18" height="18" />
                    </div>
                    <strong class="ka-stage-err-title">{{ parseFriendlyJobError(visibleBatchFailures[0].error).title }}</strong>
                    <p class="ka-stage-err-desc">{{ parseFriendlyJobError(visibleBatchFailures[0].error).summary }}</p>
                    <details v-if="parseFriendlyJobError(visibleBatchFailures[0].error).hasExtraRaw" class="ka-err-raw-details">
                      <summary>查看接口原始详情</summary>
                      <pre>{{ visibleBatchFailures[0].error }}</pre>
                    </details>
                    <div class="ka-stage-err-actions">
                      <button type="button" class="ka-btn sm primary" :disabled="isImageSubmitLocked" @click="createJob">
                        <Icon icon="lucide:rotate-ccw" width="13" height="13" />
                        <span>重新生成</span>
                      </button>
                      <button type="button" class="ka-btn sm danger" @click="deleteCurrentImageJob">
                        <Icon icon="lucide:trash-2" width="13" height="13" />
                        <span>删除此条记录</span>
                      </button>
                      <button type="button" class="ka-btn sm" @click="dismissAllCurrentJobErrors">关闭</button>
                    </div>
                  </div>
                </div>

                <!-- Ordered Left-to-Right Equal-Ratio Batch Grid (Images + Shimmer Skeletons + Slot Error Cards) -->
                <div
                  v-else
                  class="ka-batch-grid"
                  :class="batchGridClass"
                  :style="{ '--batch-aspect-ratio': String(batchCardAspectNumber) }"
                >
                  <template v-for="slot in stageBatchSlots" :key="slot.key">
                    <!-- 1) Completed Image Slot -->
                    <article
                      v-if="slot.kind === 'image' && slot.image"
                      class="ka-art-card is-batch-card"
                      :class="{ 'is-single-hero': stageBatchSlots.length === 1 }"
                      :style="stageBatchSlots.length > 1 ? { aspectRatio: batchCardAspectCss } : undefined"
                    >
                      <div v-if="!isImgLoaded(slot.image.url)" class="ka-img-shimmer" aria-hidden="true"></div>
                      <img
                        v-if="slot.image.url"
                        :src="slot.image.url"
                        alt=""
                        class="ka-progressive-img"
                        :class="{ 'is-loaded': isImgLoaded(slot.image.url) }"
                        style="cursor: zoom-in"
                        @load="markImgLoaded(slot.image.url)"
                        @error="markImgLoaded(slot.image.url)"
                        @click="openGeneratedImage(slot.image)"
                      />
                      <template v-if="slot.image.url">
                        <div class="ka-card-top-actions" @click.stop>
                          <button
                            type="button"
                            class="ka-card-top-btn is-pill"
                            :class="{ 'is-copied': isImageCopied(slot.image.id || slot.image.url) }"
                            title="复制原图到剪贴板"
                            :disabled="isImageCopying(slot.image.id || slot.image.url)"
                            @click="copyMediaImage(slot.image.url, slot.image.id || slot.image.url)"
                          >
                            <Icon
                              :icon="isImageCopying(slot.image.id || slot.image.url) ? 'lucide:loader-circle' : (isImageCopied(slot.image.id || slot.image.url) ? 'lucide:check' : 'lucide:copy')"
                              :class="{ spin: isImageCopying(slot.image.id || slot.image.url) }"
                              width="12.5"
                              height="12.5"
                            />
                            <span>{{ isImageCopied(slot.image.id || slot.image.url) ? '已复制' : '复制' }}</span>
                          </button>
                          <a
                            :href="downloadHref(slot.image.url)"
                            download
                            class="ka-card-top-btn"
                            title="下载原图"
                            @click.prevent.stop="downloadMediaFile(slot.image.url, slot.image.output || `${deriveSmartJobTitle(job.prompt, job.name, 'image')}-${slot.image.index}.png`)"
                          >
                            <Icon icon="lucide:download" width="13" height="13" />
                          </a>
                        </div>
                        <div class="ka-card-scrim" aria-hidden="true"></div>
                        <div class="ka-hover-dock" @click.stop>
                          <button
                            v-if="job.prompt || job.references?.length"
                            type="button"
                            class="ka-dock-btn"
                            title="回填该图的提示词、比例与原参考图"
                            @click="reuseArtworkRecipe(job)"
                          >
                            <Icon icon="lucide:wand-sparkles" width="13" height="13" />
                            <span>同款词</span>
                          </button>
                          <button
                            type="button"
                            class="ka-dock-btn"
                            title="将此生成结果设为参考图继续精修"
                            @click="sendAssetToImage({ id: slot.image.id, name: `结果 ${slot.image.index}`, url: slot.image.url, prompt: job.prompt })"
                          >
                            <Icon icon="lucide:image-plus" width="13" height="13" />
                            <span>参考图</span>
                          </button>
                          <button
                            type="button"
                            class="ka-dock-btn"
                            title="以此图作为首帧生成视频"
                            @click="sendAssetToVideo({ id: slot.image.id, name: `结果 ${slot.image.index}`, url: slot.image.url, remote_url: slot.image.remote_url, prompt: job.prompt })"
                          >
                            <Icon icon="lucide:clapperboard" width="13" height="13" />
                            <span>转视频</span>
                          </button>
                        </div>
                      </template>
                    </article>

                    <!-- 2) Live Rendering Skeleton Slot -->
                    <div
                      v-else-if="slot.kind === 'loading'"
                      class="ka-batch-skeleton-card"
                      :style="{ aspectRatio: batchCardAspectCss }"
                    >
                      <div class="ka-img-shimmer" aria-hidden="true"></div>
                      <div class="ka-skeleton-center">
                        <div class="ka-skeleton-ring">
                          <Icon icon="lucide:loader-circle" class="spin" width="17" height="17" />
                        </div>
                        <strong class="ka-skeleton-title">正在渲染第 {{ slot.displayIndex }} 张</strong>
                        <span class="ka-skeleton-sub">{{ elapsed }}s</span>
                      </div>
                    </div>

                    <!-- 3) Per-Slot Dismissible & Retryable Error Card -->
                    <article
                      v-else-if="slot.kind === 'error' && slot.parsedError"
                      class="ka-slot-error-card"
                      :style="{ aspectRatio: batchCardAspectCss }"
                    >
                      <header class="ka-slot-err-head">
                        <div class="ka-slot-err-badge">
                          <Icon icon="lucide:triangle-alert" width="13.5" height="13.5" />
                          <span>第 {{ slot.displayIndex }} 张未完成</span>
                        </div>
                        <button
                          type="button"
                          class="ka-slot-err-close"
                          title="移除此张报错卡片"
                          @click="dismissBatchFailure(slot.failureKey!)"
                        >
                          <Icon icon="lucide:x" width="13.5" height="13.5" />
                        </button>
                      </header>

                      <div class="ka-slot-err-body">
                        <strong class="ka-slot-err-title">{{ slot.parsedError.title }}</strong>
                        <p class="ka-slot-err-desc">{{ slot.parsedError.summary }}</p>
                      </div>

                      <footer class="ka-slot-err-foot">
                        <button
                          type="button"
                          class="ka-btn sm primary"
                          :disabled="isImageSubmitLocked || ['queued', 'running'].includes(String(job?.status || ''))"
                          @click="retryFailedBatchSlot(slot.failureKey!)"
                        >
                          <Icon icon="lucide:rotate-ccw" width="12.5" height="12.5" />
                          <span>补画此张</span>
                        </button>
                        <button
                          type="button"
                          class="ka-btn sm"
                          @click="dismissBatchFailure(slot.failureKey!)"
                        >
                          <span>移除</span>
                        </button>
                      </footer>
                    </article>
                  </template>
                </div>
              </template>

              <!-- Continuous Recent Artwork Wall -->
              <template v-if="folderFeedImageAssets.length">
                <div v-if="job" class="ka-folder-feed-divider">
                  <span>近期已生成作品 ({{ folderFeedImageAssets.length }})</span>
                  <small style="color: var(--st-text-3)">点星标可收藏常用参考</small>
                </div>
                <div class="ka-true-masonry">
                  <div
                    v-for="(col, colIdx) in balancedBoardColumns"
                    :key="colIdx"
                    class="ka-masonry-col"
                  >
                    <article
                      v-for="img in col"
                      :key="img.id"
                      class="ka-art-card"
                      :class="{ 'is-broken-card': isImgBroken(img) }"
                      :style="!isImgBroken(img) && img.width && img.height && !isImgLoaded(img.thumb_url || img.url) ? { aspectRatio: `${img.width} / ${img.height}` } : undefined"
                    >
                      <div v-if="!isImgBroken(img)" class="ka-card-top-actions" @click.stop>
                        <button
                          type="button"
                          class="ka-card-top-btn is-pill"
                          :class="{ 'is-copied': isImageCopied(img.id || img.url) }"
                          title="复制原图到剪贴板"
                          :disabled="isImageCopying(img.id || img.url)"
                          @click="copyMediaImage(img.url, img.id || img.url)"
                        >
                          <Icon
                            :icon="isImageCopying(img.id || img.url) ? 'lucide:loader-circle' : (isImageCopied(img.id || img.url) ? 'lucide:check' : 'lucide:copy')"
                            :class="{ spin: isImageCopying(img.id || img.url) }"
                            width="12.5"
                            height="12.5"
                          />
                          <span>{{ isImageCopied(img.id || img.url) ? '已复制' : '复制' }}</span>
                        </button>
                        <a
                          :href="downloadHref(img.url)"
                          :download="img.name"
                          class="ka-card-top-btn"
                          title="下载原图"
                          @click.prevent.stop="downloadMediaFile(img.url, img.name)"
                        >
                          <Icon icon="lucide:download" width="13" height="13" />
                        </a>
                        <button
                          type="button"
                          class="ka-card-top-btn"
                          :class="{ 'is-starred': Boolean(img.starred) }"
                          :title="img.starred ? '取消星标常用' : '设为星标常用'"
                          @click="toggleStarAsset(img)"
                        >
                          <Icon :icon="img.starred ? 'lucide:star-filled' : 'lucide:star'" width="13" height="13" />
                        </button>
                        <button
                          type="button"
                          class="ka-card-top-btn is-danger"
                          title="删除此张作品"
                          @click="deleteQuickReferenceAsset(img)"
                        >
                          <Icon icon="lucide:trash-2" width="12.5" height="12.5" />
                        </button>
                      </div>
                      <div v-if="isImgBroken(img)" class="ka-broken-art-card">
                        <Icon icon="lucide:triangle-alert" width="18" height="18" />
                        <strong>历史临时外链已过期</strong>
                        <small>{{ img.name }}</small>
                        <div class="ka-broken-card-actions">
                          <button
                            v-if="img.prompt || img.references?.length"
                            type="button"
                            class="ka-btn sm"
                            @click.stop="reuseArtworkRecipe(img)"
                          >
                            <Icon icon="lucide:wand-sparkles" width="12" height="12" />
                            <span>复用提示词</span>
                          </button>
                          <button type="button" class="ka-btn sm danger" @click.stop="deleteQuickReferenceAsset(img)">
                            <Icon icon="lucide:trash-2" width="12" height="12" />
                            <span>移除记录</span>
                          </button>
                          <button
                            v-if="totalExpiredAssetCount > 1"
                            type="button"
                            class="ka-btn sm danger"
                            :disabled="cleaningExpiredBusy"
                            @click.stop="cleanupBrokenBoardImages"
                          >
                            <Icon :icon="cleaningExpiredBusy ? 'lucide:loader-circle' : 'lucide:sparkles'" :class="{ spin: cleaningExpiredBusy }" width="12" height="12" />
                            <span>一键全清 ({{ totalExpiredAssetCount }})</span>
                          </button>
                        </div>
                      </div>
                      <template v-else>
                        <div v-if="!isImgLoaded(img.thumb_url || img.url)" class="ka-img-shimmer" aria-hidden="true"></div>
                        <img
                          :src="img.thumb_url || img.url"
                          :alt="img.name"
                          loading="lazy"
                          class="ka-progressive-img"
                          :class="{ 'is-loaded': isImgLoaded(img.thumb_url || img.url) }"
                          style="cursor: zoom-in"
                          @load="onBoardImgLoad(img)"
                          @error="onBoardImgError(img)"
                          @click="openGalleryImage(img)"
                        />
                        <div class="ka-card-scrim" aria-hidden="true"></div>
                      </template>
                      <div v-if="!isImgBroken(img)" class="ka-hover-dock" @click.stop>
                        <button
                          v-if="img.prompt || img.references?.length"
                          type="button"
                          class="ka-dock-btn"
                          :title="img.references?.length ? `复用该图的提示词与 ${img.references.length} 张原参考图` : '复用该图的提示词与参数'"
                          @click="reuseArtworkRecipe(img)"
                        >
                          <Icon icon="lucide:wand-sparkles" width="13" height="13" />
                          <span>{{ img.references?.length ? '词+参' : '同款词' }}</span>
                        </button>
                        <button type="button" class="ka-dock-btn" title="将此图设为参考图继续精修" @click="sendAssetToImage(img)">
                          <Icon icon="lucide:image-plus" width="13" height="13" />
                          <span>参考图</span>
                        </button>
                        <button type="button" class="ka-dock-btn" title="以此图作为首帧生成视频" @click="sendAssetToVideo(img)">
                          <Icon icon="lucide:clapperboard" width="13" height="13" />
                          <span>转视频</span>
                        </button>
                      </div>
                    </article>
                  </div>
                </div>
              </template>

              <div v-else-if="!job && !initialStageLoaded && showDelayedStageLoading" class="ka-stage-placeholder is-loading" aria-live="polite">
                <Icon icon="lucide:loader-circle" class="spin" width="20" height="20" />
                <span>正在读取近期作品…</span>
              </div>

              <div v-else-if="!job && initialStageLoaded" class="ka-stage-placeholder">
                <Icon icon="lucide:image" width="24" height="24" />
                <span>暂无近期画作，在左侧输入提示词后点击「立即生成」开始创作</span>
              </div>
            </div>
          </div>
        </section>

        <!-- ---------- PAGE 3: 视频 (Compact aigate-Style Video Studio + Mobile Segmented Pane) ---------- -->
        <section
          v-else-if="activeView === 'video'"
          key="video"
          class="ka-workbench"
          :class="`is-mobile-${mobileVideoPane}`"
        >
          <div class="ka-mobile-studio-switch">
            <SegmentedTabs
              v-model="mobileVideoPane"
              :options="mobileVideoPaneOptions"
              variant="capsule"
              size="sm"
              block
              aria-label="视频工作区切换"
            />
          </div>

          <aside class="ka-control-card" aria-label="视频控制栏">
            <div class="ka-control-scroll">
            <div v-if="!isVideoUpscaleMode" class="ka-field">
              <div class="ka-label">
                <span>运镜与动作描述</span>
                <button
                  type="button"
                  class="ka-link"
                  title="输入 @ 或点击此处选择/上传图片、视频或音频引用"
                  @click="videoMentionEl?.openMenuAtCursor()"
                >
                  @ 引用素材
                </button>
              </div>
              <PromptMentionPopover
                ref="videoMentionEl"
                v-model="videoForm.prompt"
                :items="videoMentionItems"
                :image-count="totalVideoRefImages"
                :video-count="totalVideoRefVideos"
                :audio-count="totalVideoRefAudios"
                :can-upload-image="!isSeedanceEditOrExtend && totalVideoRefImages < maxVideoRefImages && totalVideoAllRefs < maxTotalVideoRefs"
                :can-pick-gallery-image="!isSeedanceEditOrExtend && totalVideoRefImages < maxVideoRefImages && totalVideoAllRefs < maxTotalVideoRefs && allImageAssets.length > 0"
                :can-upload-video="(isSeedanceEditOrExtend && totalVideoRefVideos < 1) || (!isSeedanceEditOrExtend && Boolean(currentVideoSpec.supports_reference_videos) && (Boolean(currentVideoSpec.allow_frames_with_references) || !videoLastFramePreview) && totalVideoRefVideos < maxVideoRefVideos && totalVideoAllRefs < maxTotalVideoRefs)"
                :can-pick-gallery-video="allVideoAssets.length > 0 && ((isSeedanceEditOrExtend && totalVideoRefVideos < 1) || (!isSeedanceEditOrExtend && Boolean(currentVideoSpec.supports_reference_videos) && (Boolean(currentVideoSpec.allow_frames_with_references) || !videoLastFramePreview) && totalVideoRefVideos < maxVideoRefVideos && totalVideoAllRefs < maxTotalVideoRefs))"
                :can-upload-audio="!isSeedanceEditOrExtend && Boolean(currentVideoSpec.supports_reference_audios) && (Boolean(currentVideoSpec.allow_frames_with_references) || !videoLastFramePreview) && totalVideoRefAudios < maxVideoRefAudios && totalVideoAllRefs < maxTotalVideoRefs"
                :syntax-mode="videoForm.model.toLowerCase() === 'minimax-h3' ? 'minimax' : 'at'"
                :placeholder="isVideoEditOrExtend
                  ? (videoForm.task_mode === 'extend' ? `描述从原视频结尾自然顺延的动作、镜头走向与氛围；输入 @ 关联 ${formatVideoClipTag(1)}… (Cmd/Ctrl + Enter 生成)` : `描述对原视频画面的改写编辑要求；输入 @ 关联 ${formatVideoClipTag(1)}…`)
                  : (isGrokSingleFirstFrame ? '描述运镜与动作（Grok 首帧模式可留空直接生成）…' : `描述主体动作与镜头运动；输入 @ 可直接关联 ${formatVideoImgTag(1)} / ${formatVideoClipTag(1)}… (Cmd/Ctrl + Enter 生成)`)"
                @submit="!isVideoSubmitLocked && canSubmitVideo && createVideoJob()"
                @request-upload-image="onVideoMentionRequestUploadImage"
                @request-pick-gallery-image="onVideoMentionRequestPickImage"
                @request-upload-video="onVideoMentionRequestUploadVideo"
                @request-pick-gallery-video="onVideoMentionRequestPickVideo"
                @request-upload-audio="onVideoMentionRequestUploadAudio"
                @highlight-asset="pulseHighlightAsset"
              />
            </div>

            <div class="ka-field">
              <div class="ka-label"><span>模型</span></div>
              <CustomSelect
                :model-value="resolveScopedModelValue(videoForm.connection_id, videoForm.model, videoModelSelectOptions)"
                :options="videoModelSelectOptions"
                variant="field"
                :unconfigured="!hasAnyReadyKey"
                :placeholder="!hasAnyReadyKey ? '请先配置密钥' : '选择视频模型'"
                search-placeholder="搜索视频模型或分组…"
                empty-text="当前密钥下暂无视频模型"
                show-empty-action
                empty-action-label="添加密钥"
                allow-custom
                :min-menu-width="368"
                @update:model-value="onPickScopedVideoModel($event)"
                @intercept="openSettings('connections')"
                @empty-action="openSettings('connections'); startNewConnection()"
              />
            </div>

            <div v-if="currentVideoSpec.modes.length > 1" class="ka-field">
              <div class="ka-label"><span>创作模式</span></div>
              <SegmentedTabs
                :model-value="videoForm.task_mode"
                :options="videoTaskModeOptions"
                variant="capsule"
                size="sm"
                block
                aria-label="视频创作模式"
                @update:model-value="onSwitchVideoTaskMode(String($event))"
              />
            </div>

            <!-- Dedicated 2x Video Upscale source panel -->
            <template v-if="isVideoUpscaleMode">
              <div class="ka-field" style="padding: 11px 12px; border-radius: 13px; background: var(--st-inset); border: 1px solid var(--st-border); gap: 9px">
                <div class="ka-label">
                  <span>待超分源视频 ({{ Math.min(1, totalVideoRefVideos) }}/1 必选)</span>
                  <div style="display: inline-flex; align-items: center; gap: 10px">
                    <button v-if="allVideoAssets.length" type="button" class="ka-link" @click="videoVideoAssetPickerOpen = !videoVideoAssetPickerOpen">
                      {{ videoVideoAssetPickerOpen ? '收起作品' : '作品选视频' }}
                    </button>
                  </div>
                </div>
                <input ref="videoRefVideoInput" type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" style="display: none" @change="onVideoRefVideoPick" />
                <div class="ka-ref-grid">
                  <div
                    v-for="clip in videoClipQueue.slice(0, 1)"
                    :key="clip.id"
                    class="ka-ref-tile is-ordered"
                    :title="clip.name"
                  >
                    <video
                      v-if="clip.previewUrl"
                      :src="clip.previewUrl"
                      muted
                      playsinline
                      preload="metadata"
                      style="width: 100%; height: 100%; object-fit: cover"
                    ></video>
                    <div v-else style="width: 100%; height: 100%; display: grid; place-items: center; color: var(--st-text-2)">
                      <Icon icon="lucide:film" width="16" height="16" />
                    </div>
                    <span class="ka-ref-idx-badge" style="cursor: default">
                      {{ clip.durationSeconds ? `${Math.round(clip.durationSeconds)}s` : '2×超分' }}
                    </span>
                    <button type="button" class="ka-ref-del" @click.stop="removeVideoClipItem(clip.id)">
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </div>
                  <button
                    v-if="totalVideoRefVideos < 1"
                    type="button"
                    class="ka-ref-dash is-ordered"
                    title="上传本地待超分视频 (.mp4 / .mov / .webm，最大 200MB)"
                    @click="videoRefVideoInput?.click()"
                  >
                    <Icon icon="lucide:upload" width="17" height="17" />
                  </button>
                </div>
                <div v-if="videoVideoAssetPickerOpen && allVideoAssets.length" style="padding: 8px; background: var(--st-bg); border-radius: 10px; display: flex; flex-direction: column; gap: 7px">
                  <div class="ka-picker-scope-bar" style="align-self: flex-start">
                    <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'all' }" @click="refPickerScope = 'all'">全部作品</button>
                    <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'starred' }" @click="refPickerScope = 'starred'">星标常用</button>
                  </div>
                  <div v-if="scopedPickerVideos.length" class="ka-ref-grid">
                    <div
                      v-for="vid in scopedPickerVideos.slice(0, 12)"
                      :key="vid.id"
                      role="button"
                      tabindex="0"
                      class="ka-ref-tile ka-picker-tile"
                      style="width: 54px; height: 40px"
                      :title="`选用「${vid.name}」进行 2 倍超分`"
                      @click="pickGalleryVideoForRef(vid, true)"
                      @keydown.enter.prevent="pickGalleryVideoForRef(vid, true)"
                    >
                      <video :src="vid.url" muted playsinline preload="metadata" style="width: 100%; height: 100%; object-fit: cover"></video>
                    </div>
                  </div>
                </div>
                <small style="font-size: 11.5px; color: var(--st-text-3); line-height: 1.5">
                  将输入视频宽高精确放大 <strong>2×</strong>（如 720P 升至 1440P、1080P 升至 4K），完整保留原视频音轨；支持最大 200MB 本地直传。
                </small>
              </div>
            </template>

            <!-- Dedicated single-video source panel for Seedance 2.5 / Muse 2.0 single-video edit or extend -->
            <template v-else-if="isSeedanceEditOrExtend">
              <div class="ka-field" style="padding: 10px 12px; border-radius: 12px; background: var(--st-inset); border: 1px solid var(--st-border); gap: 8px">
                <div class="ka-label">
                  <span>原视频素材 ({{ Math.min(1, totalVideoRefVideos) }}/1 必填)</span>
                  <div style="display: inline-flex; align-items: center; gap: 10px">
                    <button v-if="allVideoAssets.length" type="button" class="ka-link" @click="videoVideoAssetPickerOpen = !videoVideoAssetPickerOpen">
                      作品选视频
                    </button>
                    <button type="button" class="ka-link" @click="videoVideoUrlOpen = !videoVideoUrlOpen">
                      视频链接
                    </button>
                  </div>
                </div>
                <input ref="videoRefVideoInput" type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" style="display: none" @change="onVideoRefVideoPick" />
                <div class="ka-ref-grid">
                  <div
                    v-for="(clip, cIdx) in videoClipQueue.slice(0, 1)"
                    :key="clip.id"
                    class="ka-ref-tile is-ordered"
                    :class="{ 'is-highlighted': highlightedAssetKey === clip.id }"
                    :title="clip.name"
                  >
                    <video
                      v-if="clip.previewUrl"
                      :src="clip.previewUrl"
                      muted
                      playsinline
                      preload="metadata"
                      style="width: 100%; height: 100%; object-fit: cover"
                    ></video>
                    <div v-else style="width: 100%; height: 100%; display: grid; place-items: center; color: var(--st-text-2)">
                      <Icon icon="lucide:film" width="16" height="16" />
                    </div>
                    <button type="button" class="ka-ref-idx-badge" @click.stop="insertVideoRefTag(`@视频${cIdx + 1}`)">
                      @视频{{ cIdx + 1 }}
                    </button>
                    <button type="button" class="ka-ref-del" @click.stop="removeVideoClipItem(clip.id)">
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </div>
                  <button
                    v-if="totalVideoRefVideos < 1"
                    type="button"
                    class="ka-ref-dash is-ordered"
                    title="上传本地原视频 (.mp4 / .mov / .webm，上限 256MB)"
                    @click="videoRefVideoInput?.click()"
                  >
                    <Icon icon="lucide:video" width="17" height="17" />
                  </button>
                </div>
                <div v-if="videoVideoAssetPickerOpen && boardVideoAssets.length" class="ka-ref-grid" style="padding: 6px; background: var(--st-bg); border-radius: 9px">
                  <div
                    v-for="vid in boardVideoAssets.slice(0, 8)"
                    :key="vid.id"
                    role="button"
                    tabindex="0"
                    class="ka-ref-tile ka-picker-tile"
                    style="width: 52px; height: 40px"
                    :title="`选用「${vid.name}」`"
                    @click="pickGalleryVideoForRef(vid, true)"
                    @keydown.enter.prevent="pickGalleryVideoForRef(vid, true)"
                  >
                    <video :src="vid.url" muted playsinline preload="metadata" style="width: 100%; height: 100%; object-fit: cover"></video>
                    <button
                      type="button"
                      class="ka-ref-del"
                      title="删除此引用视频"
                      aria-label="删除此引用视频"
                      @click.stop="deleteQuickReferenceAsset(vid)"
                    >
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </div>
                </div>
                <div v-if="videoVideoUrlOpen" style="display: flex; gap: 6px">
                  <input
                    v-model="videoVideoUrlDraft"
                    type="url"
                    class="ka-input"
                    style="height: 30px; font-size: 12px"
                    placeholder="粘贴公网 https://...mp4 视频链接"
                    @keydown.enter.prevent="addVideoRefVideoUrl(true)"
                  />
                  <button type="button" class="ka-btn sm" style="height: 30px; flex-shrink: 0" @click="addVideoRefVideoUrl(true)">填入</button>
                </div>
                <small style="font-size: 11.5px; color: var(--st-text-3); line-height: 1.45">
                  {{
                    videoForm.model.toLowerCase() === 'muse-video'
                      ? 'Muse 2.0 续拍延长：传入 1 段源视频，按下方时长在结尾无缝续写（720p 原生音画）。'
                      : (videoForm.task_mode === 'extend'
                          ? 'Seedance 2.5 续拍延长：仅传 1 段源视频从结尾续拍，最高 720p（如需 1080P/4K 或混搭图/音请切至 seedance2.6）。'
                          : 'Seedance 2.5 视频编辑：仅传 1 段源视频改写画面，最高 720p（如需 1080P/4K 或混搭图/音请切至 seedance2.6）。')
                  }}
                </small>
              </div>
            </template>

            <!-- Multimodal references in standard generate mode -->
            <template v-else>
              <div class="ka-field-row" style="align-items: flex-start; gap: 10px">
                <div class="ka-field" style="flex: 1; min-width: 0">
                  <div class="ka-label">
                    <span>{{ totalVideoRefImages > 0 ? `参考图 (${totalVideoRefImages}/${maxVideoRefImages})` : '首帧 / 参考图' }}</span>
                    <div class="ka-inline-actions">
                      <button v-if="allImageAssets.length" type="button" class="ka-link" @click="videoAssetPickerOpen = !videoAssetPickerOpen">
                        {{ videoAssetPickerOpen ? '收起' : '选图' }}
                      </button>
                      <button type="button" class="ka-link" @click="videoImageUrlOpen = !videoImageUrlOpen">
                        链接
                      </button>
                    </div>
                  </div>
                  <input ref="videoFileInput" type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif" style="display: none" @change="onVideoFilePick" />
                  <div
                    class="ka-ref-grid"
                    @dragover.prevent
                    @drop.prevent="onVideoImageDrop"
                  >
                    <div
                      v-for="(vImg, vIdx) in videoImageQueue"
                      :key="vImg.id"
                      class="ka-ref-tile is-ordered"
                      :class="{
                        'is-highlighted': highlightedAssetKey === vImg.id,
                        'is-drop-target': dragSortOverKey === `vimg:${vIdx}`,
                      }"
                      :title="`第 ${vIdx + 1} 张参考图：${vImg.name}（拖拽或点击底部箭头可调整上传顺序）`"
                      draggable="true"
                      @dragstart="onRefTileDragStart('vimg', vIdx, $event)"
                      @dragover.prevent="onRefTileDragOver('vimg', vIdx)"
                      @dragleave="onRefTileDragLeave('vimg', vIdx)"
                      @drop.stop.prevent="onRefTileDrop('vimg', vIdx)"
                      @dragend="onRefTileDragEnd"
                    >
                      <img :src="vImg.previewUrl" :alt="vImg.name" referrerpolicy="no-referrer" />
                      <button
                        type="button"
                        class="ka-ref-idx-badge"
                        :title="`点击在提示词插入 ${formatVideoImgTag(vIdx + 1)}`"
                        @click.stop="insertVideoRefTag(formatVideoImgTag(vIdx + 1))"
                      >
                        {{ formatVideoImgBadge(vIdx) }}
                      </button>
                      <button type="button" class="ka-ref-del" title="移除此参考图" @click.stop="removeVideoImageItem(vImg.id)">
                        <Icon icon="lucide:x" width="10" height="10" />
                      </button>
                      <div v-if="videoImageQueue.length > 1" class="ka-ref-order-bar">
                        <button
                          type="button"
                          class="ka-ref-move-btn"
                          :disabled="vIdx === 0"
                          title="向前移动顺位"
                          @click.stop="moveVideoImageOrder(vIdx, -1)"
                        >
                          <Icon icon="lucide:arrow-left" width="10" height="10" />
                        </button>
                        <button
                          type="button"
                          class="ka-ref-move-btn"
                          :disabled="vIdx === videoImageQueue.length - 1"
                          title="向后移动顺位"
                          @click.stop="moveVideoImageOrder(vIdx, 1)"
                        >
                          <Icon icon="lucide:arrow-right" width="10" height="10" />
                        </button>
                      </div>
                    </div>
                    <button
                      v-if="totalVideoRefImages < maxVideoRefImages && totalVideoAllRefs < maxTotalVideoRefs"
                      type="button"
                      class="ka-ref-dash is-ordered"
                      :title="`上传首帧或多张参考图（当前模型最多 ${maxVideoRefImages} 张，可拖拽调序）`"
                      @click="videoFileInput?.click()"
                    >
                      <Icon icon="lucide:plus" width="17" height="17" />
                    </button>
                  </div>
                </div>

                <div v-if="currentVideoSpec.supports_last_frame && (currentVideoSpec.allow_frames_with_references || (!totalVideoRefVideos && !totalVideoRefAudios))" class="ka-field" style="flex: 0 0 60px; min-width: 0">
                  <div class="ka-label">
                    <span style="white-space: nowrap">尾帧</span>
                  </div>
                  <input ref="videoLastFrameInput" type="file" accept="image/png,image/jpeg,image/webp" style="display: none" @change="onVideoLastFramePick" />
                  <div class="ka-ref-grid">
                    <div v-if="videoLastFramePreview" class="ka-ref-tile is-ordered" style="cursor: default">
                      <img :src="videoLastFramePreview" alt="尾帧" />
                      <span class="ka-ref-idx-badge" style="cursor: default">尾帧</span>
                      <button type="button" class="ka-ref-del" @click="clearVideoLastFrame"><Icon icon="lucide:x" width="10" height="10" /></button>
                    </div>
                    <button v-else type="button" class="ka-ref-dash is-ordered" title="上传尾帧过渡图 (last_frame)" @click="videoLastFrameInput?.click()">
                      <Icon icon="lucide:plus" width="17" height="17" />
                    </button>
                  </div>
                </div>
              </div>

              <div v-if="videoForm.model.toLowerCase() === 'grok-imagine-video-1.5' && totalVideoRefImages === 1 && !videoLastFramePreview" style="display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: -4px">
                <small style="font-size: 11.5px; color: var(--st-text-3)">单图用途：</small>
                <div style="display: inline-flex; gap: 6px">
                  <button
                    type="button"
                    class="ka-filter-pill"
                    style="height: 24px; padding: 0 9px; font-size: 11.5px"
                    :class="{ active: videoForm.grok_ref_mode !== 'reference' }"
                    @click="videoForm.grok_ref_mode = 'first_frame'"
                  >
                    首帧起始 (可免词/1080p)
                  </button>
                  <button
                    type="button"
                    class="ka-filter-pill"
                    style="height: 24px; padding: 0 9px; font-size: 11.5px"
                    :class="{ active: videoForm.grok_ref_mode === 'reference' }"
                    @click="videoForm.grok_ref_mode = 'reference'; if (videoForm.resolution === '1080p') videoForm.resolution = '720p'"
                  >
                    主体参考 (最高720p)
                  </button>
                </div>
              </div>

              <div v-if="videoAssetPickerOpen && allImageAssets.length" style="margin-top: -4px; padding: 8px; background: var(--st-inset); border-radius: 10px; display: flex; flex-direction: column; gap: 7px">
                <div class="ka-picker-scope-bar" style="align-self: flex-start">
                  <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'all' }" @click="refPickerScope = 'all'">全部作品</button>
                  <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'starred' }" @click="refPickerScope = 'starred'">星标常用</button>
                </div>
                <div v-if="scopedPickerImages.length" class="ka-ref-grid">
                  <div
                    v-for="img in scopedPickerImages.slice(0, 16)"
                    :key="img.id"
                    role="button"
                    tabindex="0"
                    class="ka-ref-tile ka-picker-tile"
                    style="width: 46px; height: 46px"
                    :title="`点击追加「${img.name}」为参考图`"
                    @click="pickGalleryImageForVideo(img)"
                    @keydown.enter.prevent="pickGalleryImageForVideo(img)"
                  >
                    <img :src="img.url" alt="" />
                    <button
                      type="button"
                      class="ka-ref-del"
                      title="删除此引用图片"
                      aria-label="删除此引用图片"
                      @click.stop="deleteQuickReferenceAsset(img)"
                    >
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </div>
                </div>
                <div v-else style="font-size: 11.5px; color: var(--st-text-3)">{{ refPickerScope === 'starred' ? '暂无星标图片，可在作品右上角点星标收藏' : '作品库暂无图片' }}</div>
              </div>

              <div v-if="videoImageUrlOpen" style="display: flex; gap: 6px; margin-top: -4px">
                <input
                  v-model="videoImageUrlDraft"
                  type="url"
                  class="ka-input"
                  style="height: 30px; font-size: 12px"
                  placeholder="粘贴公网 https://... 参考图链接"
                  @keydown.enter.prevent="addVideoRefImageUrl"
                />
                <button type="button" class="ka-btn sm" style="height: 30px; flex-shrink: 0" @click="addVideoRefImageUrl">添加</button>
              </div>

              <!-- Compact Multimodal Add Pills when Reference Video / Audio / Driving Audio are Empty -->
              <div
                v-if="(currentVideoSpec.allow_frames_with_references || !videoLastFramePreview) && ((currentVideoSpec.supports_reference_videos && !videoRefPanelOpen && totalVideoRefVideos === 0) || (currentVideoSpec.supports_reference_audios && !videoAudioPanelOpen && totalVideoRefAudios === 0) || (currentVideoSpec.supports_driving_audio && !videoDrivingAudioFile && !videoForm.driving_audio_url.trim()))"
                class="ka-chip-row"
              >
                <button
                  v-if="currentVideoSpec.supports_reference_videos && !videoRefPanelOpen && totalVideoRefVideos === 0"
                  type="button"
                  class="ka-btn sm"
                  @click="videoRefPanelOpen = true"
                >
                  <Icon icon="lucide:video" width="13" height="13" />
                  <span>+ 参考视频</span>
                </button>
                <button
                  v-if="currentVideoSpec.supports_reference_audios && !videoAudioPanelOpen && totalVideoRefAudios === 0"
                  type="button"
                  class="ka-btn sm"
                  @click="videoAudioPanelOpen = true"
                >
                  <Icon icon="lucide:music" width="13" height="13" />
                  <span>+ 参考音频</span>
                </button>
                <button
                  v-if="currentVideoSpec.supports_driving_audio && !videoDrivingAudioFile && !videoForm.driving_audio_url.trim()"
                  type="button"
                  class="ka-btn sm"
                  title="上传对口型驱动音频 (driving_audio)"
                  @click="videoDrivingAudioInput?.click()"
                >
                  <Icon icon="lucide:mic" width="13" height="13" />
                  <span>+ 对口型驱动音频</span>
                </button>
              </div>
              <input
                ref="videoDrivingAudioInput"
                type="file"
                accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,audio/flac,.mp3,.wav,.m4a,.aac,.ogg,.flac"
                hidden
                @change="onVideoDrivingAudioPick"
              />
              <div v-if="currentVideoSpec.supports_driving_audio && (videoDrivingAudioFile || videoForm.driving_audio_url.trim() || videoDrivingAudioOpen)" class="ka-field">
                <div class="ka-label">
                  <span>对口型驱动音频 (driving_audio)</span>
                  <div class="ka-inline-actions">
                    <button type="button" class="ka-link" @click="videoDrivingAudioOpen = !videoDrivingAudioOpen">音频链接</button>
                    <button type="button" class="ka-link" @click="clearVideoDrivingAudio">清除</button>
                  </div>
                </div>
                <div v-if="videoDrivingAudioFile" class="ka-chip-row">
                  <span class="ka-pill ok">
                    <Icon icon="lucide:mic" width="12" height="12" />
                    <span class="ka-truncate-140">{{ videoDrivingAudioFile.name }}</span>
                    <button type="button" class="ka-icon-btn ka-xs-icon" @click="clearVideoDrivingAudio">
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </span>
                </div>
                <div v-if="videoDrivingAudioOpen || videoForm.driving_audio_url.trim()" class="ka-inline-input-row">
                  <input
                    v-model="videoForm.driving_audio_url"
                    type="url"
                    class="ka-input"
                    style="height: 30px; font-size: 12px"
                    placeholder="粘贴 https://...mp3/.wav 对口型驱动音频链接"
                    @keydown.enter.prevent="videoDrivingAudioOpen = false"
                  />
                </div>
              </div>

              <!-- Reference Videos (Expanded on demand or when populated) -->
              <div v-if="currentVideoSpec.supports_reference_videos && (currentVideoSpec.allow_frames_with_references || !videoLastFramePreview) && (videoRefPanelOpen || totalVideoRefVideos > 0)" class="ka-field">
                <div class="ka-label">
                  <span>{{ totalVideoRefVideos > 0 ? `参考视频 (${totalVideoRefVideos}/${maxVideoRefVideos})` : `参考视频 (最多 ${maxVideoRefVideos} 段)` }}</span>
                  <div class="ka-inline-actions">
                    <button v-if="allVideoAssets.length" type="button" class="ka-link" @click="videoVideoAssetPickerOpen = !videoVideoAssetPickerOpen">
                      作品选视频
                    </button>
                    <button type="button" class="ka-link" @click="videoVideoUrlOpen = !videoVideoUrlOpen">
                      视频链接
                    </button>
                    <button v-if="totalVideoRefVideos === 0" type="button" class="ka-link" @click="videoRefPanelOpen = false">
                      收起
                    </button>
                  </div>
                </div>
                <input ref="videoRefVideoInput" type="file" multiple accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" style="display: none" @change="onVideoRefVideoPick" />
                <div class="ka-ref-grid">
                  <div
                    v-for="(clip, cIdx) in videoClipQueue"
                    :key="clip.id"
                    class="ka-ref-tile is-ordered"
                    :class="{
                      'is-highlighted': highlightedAssetKey === clip.id,
                      'is-drop-target': dragSortOverKey === `vclip:${cIdx}`,
                    }"
                    :title="`第 ${cIdx + 1} 段参考视频：${clip.name}${clip.durationSeconds ? ` (${Math.round(clip.durationSeconds)}s)` : ''}`"
                    draggable="true"
                    @dragstart="onRefTileDragStart('vclip', cIdx, $event)"
                    @dragover.prevent="onRefTileDragOver('vclip', cIdx)"
                    @dragleave="onRefTileDragLeave('vclip', cIdx)"
                    @drop.stop.prevent="onRefTileDrop('vclip', cIdx)"
                    @dragend="onRefTileDragEnd"
                  >
                    <video
                      v-if="clip.previewUrl"
                      :src="clip.previewUrl"
                      muted
                      playsinline
                      preload="metadata"
                      style="width: 100%; height: 100%; object-fit: cover"
                    ></video>
                    <div v-else style="width: 100%; height: 100%; display: grid; place-items: center; color: var(--st-text-2)">
                      <Icon icon="lucide:film" width="16" height="16" />
                    </div>
                    <button
                      type="button"
                      class="ka-ref-idx-badge"
                      :title="`点击在提示词插入 ${formatVideoClipTag(cIdx + 1)}`"
                      @click.stop="insertVideoRefTag(formatVideoClipTag(cIdx + 1))"
                    >
                      {{ formatVideoClipTag(cIdx + 1) }}
                    </button>
                    <button type="button" class="ka-ref-del" title="移除此参考视频" @click.stop="removeVideoClipItem(clip.id)">
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                    <div v-if="videoClipQueue.length > 1" class="ka-ref-order-bar">
                      <button
                        type="button"
                        class="ka-ref-move-btn"
                        :disabled="cIdx === 0"
                        title="向前移动顺位"
                        @click.stop="moveVideoClipOrder(cIdx, -1)"
                      >
                        <Icon icon="lucide:arrow-left" width="10" height="10" />
                      </button>
                      <button
                        type="button"
                        class="ka-ref-move-btn"
                        :disabled="cIdx === videoClipQueue.length - 1"
                        title="向后移动顺位"
                        @click.stop="moveVideoClipOrder(cIdx, 1)"
                      >
                        <Icon icon="lucide:arrow-right" width="10" height="10" />
                      </button>
                    </div>
                  </div>
                  <button
                    v-if="totalVideoRefVideos < maxVideoRefVideos && totalVideoAllRefs < maxTotalVideoRefs"
                    type="button"
                    class="ka-ref-dash is-ordered"
                    :title="`上传本地参考视频 (.mp4 / .mov / .webm，单段上限 256MB，最多 ${maxVideoRefVideos} 段)`"
                    @click="videoRefVideoInput?.click()"
                  >
                    <Icon icon="lucide:video" width="17" height="17" />
                  </button>
                </div>
                <div v-if="videoVideoAssetPickerOpen && allVideoAssets.length" style="padding: 8px; background: var(--st-inset); border-radius: 10px; display: flex; flex-direction: column; gap: 7px">
                  <div class="ka-picker-scope-bar" style="align-self: flex-start">
                    <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'all' }" @click="refPickerScope = 'all'">全部作品</button>
                    <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'starred' }" @click="refPickerScope = 'starred'">星标常用</button>
                  </div>
                  <div v-if="scopedPickerVideos.length" class="ka-ref-grid">
                    <div
                      v-for="vid in scopedPickerVideos.slice(0, 12)"
                      :key="vid.id"
                      role="button"
                      tabindex="0"
                      class="ka-ref-tile ka-picker-tile"
                      style="width: 52px; height: 40px"
                      :title="`点击添加「${vid.name}」为参考视频`"
                      @click="pickGalleryVideoForRef(vid, false)"
                      @keydown.enter.prevent="pickGalleryVideoForRef(vid, false)"
                    >
                      <video :src="vid.url" muted playsinline preload="metadata" style="width: 100%; height: 100%; object-fit: cover"></video>
                      <button
                        type="button"
                        class="ka-ref-del"
                        title="删除此引用视频"
                        aria-label="删除此引用视频"
                        @click.stop="deleteQuickReferenceAsset(vid)"
                      >
                        <Icon icon="lucide:x" width="10" height="10" />
                      </button>
                    </div>
                  </div>
                  <div v-else style="font-size: 11.5px; color: var(--st-text-3)">{{ refPickerScope === 'starred' ? '暂无星标视频' : '作品库暂无视频' }}</div>
                </div>
                <div v-if="videoVideoUrlOpen" style="display: flex; gap: 6px">
                  <input
                    v-model="videoVideoUrlDraft"
                    type="url"
                    class="ka-input"
                    style="height: 30px; font-size: 12px"
                    placeholder="粘贴公网 https://...mp4 参考视频链接"
                    @keydown.enter.prevent="addVideoRefVideoUrl(false)"
                  />
                  <button type="button" class="ka-btn sm" style="height: 30px; flex-shrink: 0" @click="addVideoRefVideoUrl(false)">添加</button>
                </div>
              </div>

              <!-- Reference Audios (Expanded on demand or when populated) -->
              <div v-if="currentVideoSpec.supports_reference_audios && (currentVideoSpec.allow_frames_with_references || !videoLastFramePreview) && (videoAudioPanelOpen || totalVideoRefAudios > 0)" class="ka-field">
                <div class="ka-label">
                  <span>{{ totalVideoRefAudios > 0 ? `参考音频 (${totalVideoRefAudios}/${maxVideoRefAudios})` : `参考音频 (最多 ${maxVideoRefAudios} 段)` }}</span>
                  <div class="ka-inline-actions">
                    <button type="button" class="ka-link" @click="videoAudioUrlOpen = !videoAudioUrlOpen">
                      音频链接
                    </button>
                    <button v-if="totalVideoRefAudios === 0" type="button" class="ka-link" @click="videoAudioPanelOpen = false">
                      收起
                    </button>
                  </div>
                </div>
                <input ref="videoRefAudioInput" type="file" multiple accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,audio/flac,.mp3,.wav,.m4a,.aac,.ogg,.flac" hidden @change="onVideoRefAudioPick" />
                <div class="ka-chip-row">
                  <span
                    v-for="(aud, aIdx) in videoAudioQueue"
                    :key="aud.id"
                    class="ka-pill"
                    :class="{ ok: highlightedAssetKey === aud.id }"
                    :title="`第 ${aIdx + 1} 段参考音频：${aud.name}（点击标签插入 ${formatVideoAudioTag(aIdx + 1)}）`"
                  >
                    <button
                      type="button"
                      class="ka-link"
                      @click="insertVideoRefTag(formatVideoAudioTag(aIdx + 1))"
                    >
                      {{ formatVideoAudioBadge(aIdx + 1) }}
                    </button>
                    <span class="ka-truncate-140">{{ aud.name }}</span>
                    <button type="button" class="ka-icon-btn ka-xs-icon" @click="removeVideoAudioItem(aud.id)">
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </span>
                  <button
                    v-if="totalVideoRefAudios < maxVideoRefAudios && totalVideoAllRefs < maxTotalVideoRefs"
                    type="button"
                    class="ka-btn sm"
                    :title="`上传本地参考音频 (.mp3 / .wav / .m4a，单段上限 30MB，最多 ${maxVideoRefAudios} 段)`"
                    @click="videoRefAudioInput?.click()"
                  >
                    <Icon icon="lucide:music" width="13" height="13" />
                    <span>上传音频</span>
                  </button>
                </div>
                <div v-if="videoAudioUrlOpen" class="ka-inline-input-row">
                  <input
                    v-model="videoAudioUrlDraft"
                    type="url"
                    class="ka-input"
                    placeholder="粘贴公网 https://...mp3/.wav 音频链接"
                    @keydown.enter.prevent="addVideoRefAudioUrl"
                  />
                  <button type="button" class="ka-btn sm" @click="addVideoRefAudioUrl">添加</button>
                </div>
              </div>
            </template>

            <template v-if="!isVideoUpscaleMode">
              <div class="ka-field">
                <div class="ka-label">
                  <span>画幅比例</span>
                  <small v-if="currentVideoSpec.requires_auto_ratio_for_last_frame && videoLastFramePreview" class="ka-label-hint">
                    首尾帧自动贴合首帧比例
                  </small>
                </div>
                <div class="ka-ratio-grid is-compact" :class="currentVideoSpec.ratios.length > 4 ? 'cols-3' : 'cols-4'">
                  <button
                    v-for="r in currentVideoSpec.ratios"
                    :key="r"
                    type="button"
                    class="ka-ratio-tile"
                    :class="{ active: videoForm.aspect_ratio === r }"
                    @click="videoForm.aspect_ratio = r"
                  >
                    <span class="ka-ratio-shape" :style="ratioShapeStyle(r)"></span>
                    <span>{{ r }}</span>
                  </button>
                </div>
              </div>

              <div class="ka-field">
                <div class="ka-label">
                  <span>视频清晰度</span>
                  <small v-if="videoResolutionCapHint" class="ka-label-hint">{{ videoResolutionCapHint }}</small>
                </div>
                <SegmentedTabs
                  v-model="videoForm.resolution"
                  :options="videoResolutionTabOptions"
                  variant="capsule"
                  size="sm"
                  block
                  aria-label="视频清晰度"
                />
              </div>

              <div class="ka-field">
                <div class="ka-label">
                  <span>{{ videoForm.task_mode === 'extend' ? '续拍新增时长' : '镜头时长' }}</span>
                  <small v-if="Number(videoForm.seconds) === -1 && currentVideoSpec.supports_auto_seconds" class="ka-label-hint">模型智能判定时长</small>
                  <label v-else class="ka-unit-capsule" :title="`${currentVideoSpec.min_seconds}-${currentVideoSpec.max_seconds} 秒`">
                    <input
                      v-model.number="videoForm.seconds"
                      type="number"
                      :min="currentVideoSpec.min_seconds"
                      :max="currentVideoSpec.max_seconds"
                      @change="videoForm.seconds = Math.max(currentVideoSpec.min_seconds, Math.min(currentVideoSpec.max_seconds, Math.round(Number(videoForm.seconds) || currentVideoSpec.default_seconds)))"
                    />
                    <span>秒</span>
                  </label>
                </div>
                <SegmentedTabs
                  :model-value="(Number(videoForm.seconds) === -1 && currentVideoSpec.supports_auto_seconds) ? -1 : (availableVideoSeconds.includes(Number(videoForm.seconds)) ? Number(videoForm.seconds) : 0)"
                  :options="videoSecondsTabOptions"
                  variant="capsule"
                  size="sm"
                  block
                  aria-label="镜头时长"
                  @update:model-value="(Number($event) === -1 || Number($event) > 0) && (videoForm.seconds = Number($event))"
                />
              </div>

              <div v-if="hasVideoAdvancedControls" class="ka-adv-box">
                <button
                  type="button"
                  class="ka-adv-toggle"
                  :class="{ open: videoAdvancedOpen }"
                  @click="toggleAdvancedPanel('video', $event)"
                >
                  <div class="ka-adv-toggle-left">
                    <Icon icon="lucide:sliders-horizontal" width="13" height="13" />
                    <span>音轨与高级选项</span>
                    <span v-if="videoAdvancedSummary" class="ka-pill">{{ videoAdvancedSummary }}</span>
                  </div>
                  <Icon icon="lucide:chevron-down" width="13.5" height="13.5" class="ka-adv-chevron" :class="{ rotated: videoAdvancedOpen }" />
                </button>

                <div v-if="videoAdvancedOpen" class="ka-adv-body">
                  <div v-if="currentVideoSpec.supports_audio_toggle" class="ka-field">
                    <div class="ka-label"><span>原生音轨输出</span></div>
                    <SegmentedTabs
                      :model-value="videoForm.generate_audio ? 'on' : 'off'"
                      :options="videoAudioToggleOptions"
                      variant="capsule"
                      size="sm"
                      block
                      aria-label="原生音轨开关"
                      @update:model-value="videoForm.generate_audio = $event === 'on'"
                    />
                  </div>

                  <div v-if="currentVideoSpec.supports_mute_voice" class="ka-field">
                    <div class="ka-label"><span>人声配音与音效</span></div>
                    <SegmentedTabs
                      :model-value="videoForm.mute_voice ? 'mute' : 'full'"
                      :options="museVoiceToggleOptions"
                      variant="capsule"
                      size="sm"
                      block
                      aria-label="人声控制"
                      @update:model-value="videoForm.mute_voice = $event === 'mute'"
                    />
                  </div>

                  <div v-if="videoForm.model.toLowerCase() === 'minimax-h3'" class="ka-field">
                    <div class="ka-label"><span>镜头戏剧风格</span></div>
                    <SegmentedTabs
                      v-model="videoForm.style"
                      :options="minimaxStyleOptions"
                      variant="capsule"
                      size="sm"
                      block
                      aria-label="MiniMax H3 风格"
                    />
                  </div>

                  <div v-if="currentVideoSpec.supports_seed" class="ka-field">
                    <div class="ka-label"><span>固定随机种子 (Seed)</span></div>
                    <div class="ka-inline-input-row">
                      <input
                        v-model="videoForm.seed"
                        type="number"
                        min="0"
                        max="2147483647"
                        class="ka-input"
                        placeholder="随机种子 (可选)"
                      />
                      <button
                        type="button"
                        class="ka-btn sm"
                        @click="videoForm.seed = String(Math.floor(Math.random() * 2147483647))"
                      >
                        随机
                      </button>
                      <button
                        v-if="videoForm.seed !== ''"
                        type="button"
                        class="ka-btn sm"
                        @click="videoForm.seed = ''"
                      >
                        清空
                      </button>
                    </div>
                  </div>

                  <div class="ka-field">
                    <div class="ka-label">
                      <span>自定义扩展参数 (Extra JSON)</span>
                      <small class="ka-label-hint">原样合并透传上游</small>
                    </div>
                    <textarea
                      v-model="videoForm.extra_body"
                      rows="2"
                      class="ka-extra-json-textarea"
                      placeholder='可选 JSON 对象，例如 {"prompt_optimizer": true}'
                    ></textarea>
                  </div>
                </div>
              </div>
            </template>
            </div>

            <div class="ka-control-foot">
              <button
                type="button"
                class="ka-btn primary ka-submit-cta"
                :disabled="isVideoSubmitLocked || !canSubmitVideo"
                @click="createVideoJob"
              >
                <Icon v-if="isVideoSubmitLocked" icon="lucide:loader-circle" class="spin" width="15" height="15" />
                <span>
                  {{
                    videoSubmitting
                      ? '正在提交视频任务…'
                      : isVideoSubmitLocked
                        ? '内置密钥运行中（限 1 并发）'
                        : (isVideoUpscaleMode && totalVideoRefVideos !== 1
                            ? '请先选入 1 段待超分视频'
                            : (isVideoEditOrExtend && totalVideoRefVideos < 1
                                ? '请先选入至少 1 段源视频'
                                : videoSubmitButtonText))
                  }}
                </span>
              </button>
            </div>
          </aside>

          <div ref="videoStageCardEl" class="ka-stage-card">
            <header class="ka-stage-head">
              <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
                <strong style="max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                  {{ videoJob ? deriveSmartJobTitle(videoJob.prompt, videoJob.name, 'video') : '视频放映舞台' }}
                </strong>
                <span v-if="videoJob" class="ka-pill">{{ videoJob.model }}</span>
                <span class="ka-pill">{{ videoJob ? `${videoJob.resolution || videoForm.resolution} / ${videoJob.aspect_ratio || videoForm.aspect_ratio} / ${Number(videoJob.seconds || videoForm.seconds) === -1 ? '自动时长' : `${videoJob.seconds || videoForm.seconds}s`}` : `${videoForm.resolution} / ${videoForm.aspect_ratio} / ${Number(videoForm.seconds) === -1 ? '自动时长' : `${videoForm.seconds}s`}` }}</span>
                <span v-if="videoJob?.status === 'completed'" class="ka-pill ok">已完成</span>
              </div>

              <div style="display: flex; align-items: center; gap: 8px">
                <button
                  v-if="totalExpiredAssetCount > 0"
                  type="button"
                  class="ka-btn sm danger"
                  :disabled="cleaningExpiredBusy"
                  title="扫描全库并一键清理所有外链已过期失效的历史记录"
                  @click="cleanupBrokenBoardImages"
                >
                  <Icon :icon="cleaningExpiredBusy ? 'lucide:loader-circle' : 'lucide:trash-2'" :class="{ spin: cleaningExpiredBusy }" width="12.5" height="12.5" />
                  <span>清理失效项 ({{ totalExpiredAssetCount }})</span>
                </button>
                <StageHistoryPopover
                  :items="videoHistoryItems"
                  :active-id="videoJob?.id || ''"
                  media-type="video"
                  wall-label="近期样片墙"
                  panel-title="视频创作记录"
                  @select="onPickVideoHistory"
                  @refill="refillFromVideoHistory"
                  @delete="deleteHistoryJobItem"
                  @delete-many="deleteHistoryJobIds"
                />
                <button
                  v-if="videoJob?.status === 'completed' && activeKlingDraftTaskId"
                  type="button"
                  class="ka-btn sm primary"
                  :disabled="isVideoSubmitLocked"
                  title="基于当前 480P 样片一键转正为同画面、同时长、同画幅的 1080P 高清正片"
                  @click="upgradeKlingDraftToMaster"
                >
                  <Icon icon="lucide:sparkles" width="12.5" height="12.5" />
                  <span>一键转 1080P 正片</span>
                </button>
                <button
                  v-if="activeStageVideoAsset && videoJob?.model !== '视频超分'"
                  type="button"
                  class="ka-btn sm"
                  title="将当前成片宽高放大 2 倍增强清晰度"
                  @click="sendVideoAssetToUpscale(activeStageVideoAsset)"
                >
                  2× 超分
                </button>
                <button
                  v-if="activeStageVideoAsset"
                  type="button"
                  class="ka-btn sm"
                  title="以当前成片作为原视频继续续拍延长 (Seedance 2.6 / 2.5 / Muse 2.0)"
                  @click="sendVideoAssetToWorkbench(activeStageVideoAsset, 'extend')"
                >
                  续拍延长
                </button>
                <a
                  v-if="videoDownloadUrl"
                  :href="videoDownloadUrl"
                  download
                  class="ka-btn sm primary"
                  @click.prevent.stop="downloadMediaFile(rawVideoStageUrl, videoJob?.result?.videos?.[0]?.output || `${deriveSmartJobTitle(videoJob?.prompt, videoJob?.name, 'video')}.mp4`)"
                >下载 MP4</a>
                <button v-if="videoJob" type="button" class="ka-btn sm" @click="resetVideoCreation">新建</button>
              </div>
            </header>

            <div v-if="runningVideoJobs.length > 0" class="ka-parallel-strip">
              <div class="ka-parallel-strip-left">
                <span class="ka-parallel-badge">
                  <Icon icon="lucide:loader-circle" class="spin" width="12.5" height="12.5" />
                  <span>后台渲染 ({{ runningVideoJobs.length }})</span>
                </span>
                <button
                  v-for="rv in runningVideoJobs"
                  :key="rv.id"
                  type="button"
                  class="ka-parallel-pill"
                  :class="{ active: videoJob?.id === rv.id }"
                  :title="rv.prompt || rv.model"
                  @click="focusRunningVideoJob(rv)"
                >
                  <strong>{{ rv.model }}</strong>
                  <span>{{ extractJobProgressPercent(rv) > 0 ? `${extractJobProgressPercent(rv)}%` : '渲染中' }}</span>
                </button>
              </div>
              <small v-if="!isVideoOnPreset" class="ka-parallel-hint">左侧可随时切换其他视频模型并行提交</small>
              <small v-else class="ka-parallel-hint">预设连接限 1 并发，添加个人密钥可多任务并行</small>
            </div>

            <div class="ka-stage-body" :style="{ display: 'flex', flexDirection: 'column', gap: '18px', justifyContent: boardVideoAssets.length ? 'flex-start' : 'center' }">
              <div class="ka-video-theater">
                <video
                  v-if="videoJob?.result?.videos?.[0]?.url"
                  :src="videoJob.result.videos[0].url"
                  controls
                  autoplay
                  loop
                  playsinline
                  style="width: 100%; height: 100%; object-fit: contain"
                ></video>
                <div v-else-if="videoJob && ['queued', 'running'].includes(videoJob.status)" style="display: grid; gap: 10px; place-items: center; color: var(--st-text-2); font-size: 13px; width: min(280px, 84%)">
                  <Icon icon="lucide:loader-circle" class="spin" width="22" height="22" />
                  <span>
                    云端正在渲染视频
                    <template v-if="extractJobProgressPercent(videoJob) > 0">
                      {{ extractJobProgressPercent(videoJob) }}%
                    </template>
                    ({{ videoElapsed }}s)
                  </span>
                  <div class="ka-shimmer-track">
                    <div
                      v-if="extractJobProgressPercent(videoJob) > 0"
                      class="ka-progress-fill"
                      :style="{ width: `${Math.max(5, extractJobProgressPercent(videoJob))}%` }"
                    ></div>
                    <div v-else class="ka-shimmer-bar"></div>
                  </div>
                </div>
                <div v-else-if="videoJob?.error" class="ka-stage-error-card is-compact">
                  <button
                    type="button"
                    class="ka-slot-err-close"
                    title="关闭报错提示"
                    @click="videoJob = null"
                  >
                    <Icon icon="lucide:x" width="14" height="14" />
                  </button>
                  <div class="ka-stage-err-badge">
                    <Icon icon="lucide:triangle-alert" width="17" height="17" />
                  </div>
                  <strong class="ka-stage-err-title">{{ parseFriendlyJobError(videoJob.error).title }}</strong>
                  <p class="ka-stage-err-desc">{{ parseFriendlyJobError(videoJob.error).summary }}</p>
                  <div class="ka-stage-err-actions">
                    <button type="button" class="ka-btn sm primary" :disabled="isVideoSubmitLocked" @click="createVideoJob">
                      <Icon icon="lucide:rotate-ccw" width="13" height="13" />
                      <span>重新生成</span>
                    </button>
                    <button type="button" class="ka-btn sm danger" @click="deleteCurrentVideoJob">
                      <Icon icon="lucide:trash-2" width="13" height="13" />
                      <span>删除此条记录</span>
                    </button>
                    <button type="button" class="ka-btn sm" @click="videoJob = null">关闭</button>
                  </div>
                </div>
                <div v-else style="display: grid; gap: 8px; place-items: center; color: var(--st-text-3); font-size: 12.5px">
                  <Icon icon="lucide:clapperboard" width="24" height="24" />
                  <span>提交运镜提示词或首帧图像后在此预览播放</span>
                </div>
              </div>

              <div v-if="boardVideoAssets.length">
                <div style="font-size: 12px; color: var(--st-text-3); margin-bottom: 10px; display: flex; align-items: center; justify-content: space-between">
                  <span>近期生成样片 ({{ boardVideoAssets.length }})</span>
                  <small>点星标可收藏常用参考</small>
                </div>
                <div class="ka-video-samples-grid">
                  <article v-for="vid in boardVideoAssets" :key="vid.id" class="ka-art-card" style="margin-bottom: 0; cursor: pointer" @click="openGalleryImage(vid)">
                    <button
                      type="button"
                      class="ka-card-star-btn"
                      :class="{ 'is-starred': Boolean(vid.starred) }"
                      :title="vid.starred ? '取消星标常用' : '设为星标常用'"
                      @click.stop="toggleStarAsset(vid)"
                    >
                      <Icon :icon="vid.starred ? 'lucide:star-filled' : 'lucide:star'" width="13" height="13" />
                    </button>
                    <video :src="vid.url" muted loop playsinline preload="auto" style="aspect-ratio: 16 / 9; object-fit: cover" @loadeddata="primeVideoThumb" @mouseenter="($event.target as HTMLVideoElement).play()" @mouseleave="($event.target as HTMLVideoElement).pause()"></video>
                    <div class="ka-card-scrim" aria-hidden="true"></div>
                    <div class="ka-hover-dock" @click.stop>
                      <button type="button" class="ka-dock-btn" title="带入左侧复用该视频提示词" @click="reuseVideoAssetPrompt(vid)">
                        <Icon icon="lucide:sparkles" width="13" height="13" />
                        <span>同款词</span>
                      </button>
                      <span class="ka-dock-sep" aria-hidden="true"></span>
                      <button type="button" class="ka-dock-btn" title="设为参考视频或续拍延长" @click="sendVideoAssetToWorkbench(vid, 'extend')">
                        <Icon icon="lucide:fast-forward" width="13" height="13" />
                        <span>续拍</span>
                      </button>
                      <span class="ka-dock-sep" aria-hidden="true"></span>
                      <button type="button" class="ka-dock-btn" title="作为运镜/动作参考视频" @click="sendVideoAssetToWorkbench(vid, 'generate')">
                        <Icon icon="lucide:video" width="13" height="13" />
                        <span>参考</span>
                      </button>
                      <span class="ka-dock-sep" aria-hidden="true"></span>
                      <button type="button" class="ka-dock-btn" title="送入 2 倍视频超分放大清晰度" @click="sendVideoAssetToUpscale(vid)">
                        <Icon icon="lucide:maximize-2" width="12.5" height="12.5" />
                        <span>2×超分</span>
                      </button>
                      <span class="ka-dock-sep" aria-hidden="true"></span>
                      <a
                        :href="downloadHref(vid.url)"
                        :download="vid.name"
                        class="ka-dock-btn"
                        title="下载视频"
                        @click.prevent.stop="downloadMediaFile(vid.url, vid.name)"
                      >
                        <Icon icon="lucide:download" width="13" height="13" />
                        <span>下载</span>
                      </a>
                    </div>
                  </article>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- ---------- PAGE 4: 提示词集 (Open-Source Curated Prompt Library) ---------- -->
        <section v-else-if="activeView === 'prompts'" key="prompts" class="ka-hub-page">
          <div class="ka-hub-inner">
            <div class="ka-search-row is-prompt-toolbar">
              <div class="ka-search-input-wrap">
                <Icon icon="lucide:search" width="15" height="15" style="color: var(--st-text-3); flex-shrink: 0" />
                <input v-model="filters.keyword" type="search" placeholder="搜索灵感橱窗标题或风格标签…" />
                <button v-if="hasFilters" type="button" class="ka-link" @click="clearFilters">清除</button>
              </div>

              <CustomSelect
                v-if="categories.length"
                v-model="filters.category"
                :options="promptCategoryOptions"
                variant="compact"
                placeholder="全部分类"
                search-placeholder="筛选分类…"
                :min-menu-width="180"
                class="ka-prompt-cat-select"
              />
            </div>

            <div class="ka-chip-row">
              <button type="button" class="ka-filter-pill" :class="{ active: filters.source === 'all' }" @click="browseSource('all')">
                全部 ({{ library.prompt_count.toLocaleString() }})
              </button>
              <button
                v-for="src in library.sources"
                :key="src.id"
                type="button"
                class="ka-filter-pill"
                :class="{ active: filters.source === src.id }"
                @click="browseSource(src.id)"
              >
                <span>{{ sourceShortName(src) }}</span>
                <span style="opacity: 0.65">{{ src.count || 0 }}</span>
              </button>
            </div>

            <div v-if="prompts.length" class="ka-true-masonry">
              <div
                v-for="(col, colIdx) in balancedPromptColumns"
                :key="colIdx"
                class="ka-masonry-col"
              >
                <article v-for="item in col" :key="item.id" class="ka-art-card" @click="openPromptDetail(item)">
                  <template v-if="preview(item)">
                    <div v-if="!isImgLoaded(preview(item))" class="ka-img-shimmer is-prompt-thumb" aria-hidden="true"></div>
                    <img
                      :src="preview(item)"
                      :alt="item.title"
                      referrerpolicy="no-referrer"
                      loading="lazy"
                      class="ka-progressive-img"
                      :class="{ 'is-loaded': isImgLoaded(preview(item)) }"
                      @load="markImgLoaded(preview(item))"
                      @error="onPreviewError(item); markImgLoaded(preview(item))"
                    />
                  </template>
                  <div v-else style="padding: 16px; font-size: 12px; color: var(--st-text-2); line-height: 1.55">
                    {{ (item.prompt || item.prompt_teaser || '精选开源创作提示词').slice(0, 120) }}
                  </div>
                  <div class="ka-prompt-card-foot">
                    <strong class="ka-prompt-card-title">{{ item.title }}</strong>
                    <button
                      type="button"
                      class="ka-btn xs"
                      @click.stop="onPromptCardAction(item)"
                    >
                      <span>做同款</span>
                    </button>
                  </div>
                </article>
              </div>
            </div>

            <div ref="loadSentinel" style="text-align: center; padding: 18px 0; font-size: 12px; color: var(--st-text-3)">
              <span v-if="loadingPrompts"><Icon icon="lucide:loader-circle" class="spin" width="14" height="14" /> 正在加载更多提示词…</span>
            </div>
          </div>
        </section>

        <!-- ---------- PAGE 5: 作品归档 (Capsule Media Switcher + Custom Sort Select) ---------- -->
        <section v-else key="gallery" ref="stageScrollEl" class="ka-hub-page">
          <div class="ka-hub-inner">
            <div class="ka-gallery-toolbar">
              <div class="ka-gallery-tabs-wrap">
                <SegmentedTabs
                  :model-value="galleryMediaType"
                  :options="galleryMediaTabOptions"
                  variant="capsule"
                  size="sm"
                  :block="windowWidth <= 820"
                  aria-label="作品筛选"
                  @update:model-value="setGalleryMediaType($event)"
                />
              </div>

              <div class="ka-gallery-controls-row">
                <div class="ka-search-input-wrap ka-gallery-search">
                  <Icon icon="lucide:search" width="14" height="14" style="color: var(--st-text-3); flex-shrink: 0" />
                  <input v-model="galleryKeyword" type="search" placeholder="搜索作品或模型…" />
                </div>

                <CustomSelect
                  v-model="gallerySort"
                  :options="gallerySortOptions"
                  variant="compact"
                  :searchable="false"
                  :min-menu-width="150"
                  class="ka-gallery-sort-select"
                  @update:model-value="resetGallery(1)"
                />

                <button
                  v-if="totalExpiredAssetCount > 0"
                  type="button"
                  class="ka-btn sm danger"
                  :disabled="cleaningExpiredBusy"
                  title="扫描全库并一键清理所有外链已过期失效的历史记录"
                  @click="cleanupBrokenBoardImages"
                >
                  <Icon :icon="cleaningExpiredBusy ? 'lucide:loader-circle' : 'lucide:trash-2'" :class="{ spin: cleaningExpiredBusy }" width="12.5" height="12.5" />
                  <span>清理失效 ({{ totalExpiredAssetCount }})</span>
                </button>
                <button type="button" class="ka-btn sm" @click="toggleGalleryPage">
                  {{ galleryPageSelected ? '取消全选' : (windowWidth <= 520 ? '全选' : '全选本页') }}
                </button>
                <button v-if="gallerySelectionCount" type="button" class="ka-btn sm primary" :disabled="galleryActionBusy" @click="downloadGalleryArchive">
                  打包 ({{ gallerySelectionCount }})
                </button>
                <button v-if="gallerySelectionCount" type="button" class="ka-btn sm danger" :disabled="galleryActionBusy" @click="runGalleryAction('delete')">
                  删除 ({{ gallerySelectionCount }})
                </button>
                <button v-if="runtimeMode === 'local'" type="button" class="ka-btn sm" @click="openStorageFolder">打开目录</button>
              </div>
            </div>

            <div v-if="galleryItems.length" class="ka-gallery-grid">
              <article v-for="item in galleryItems" :key="item.id" class="ka-art-card" :class="{ 'is-broken-card': isImgBroken(item) }" style="margin-bottom: 0">
                <div style="aspect-ratio: 4 / 3; overflow: hidden; background: var(--st-inset); position: relative; cursor: pointer" @click="!isImgBroken(item) && openGalleryImage(item)">
                  <button
                    type="button"
                    class="ka-gallery-check"
                    :class="{ checked: isGallerySelected(item.id) }"
                    @click.stop="toggleGalleryItem(item.id)"
                  >
                    <Icon v-if="isGallerySelected(item.id)" icon="lucide:check" width="13" height="13" />
                  </button>
                  <button
                    v-if="!isImgBroken(item)"
                    type="button"
                    class="ka-card-star-btn"
                    :class="{ 'is-starred': Boolean(item.starred) }"
                    :title="item.starred ? '取消星标常用' : '设为星标常用'"
                    @click.stop="toggleStarAsset(item)"
                  >
                    <Icon :icon="item.starred ? 'lucide:star-filled' : 'lucide:star'" width="13" height="13" />
                  </button>
                  <div v-if="isImgBroken(item)" class="ka-broken-art-card" style="height: 100%; min-height: 0; cursor: default" @click.stop>
                    <Icon icon="lucide:triangle-alert" width="17" height="17" />
                    <strong>历史临时外链已过期</strong>
                    <div class="ka-broken-card-actions">
                      <button v-if="item.prompt" type="button" class="ka-btn sm" @click.stop="reuseArtworkRecipe(item)">
                        <span>复用提示词</span>
                      </button>
                      <button type="button" class="ka-btn sm danger" @click.stop="deleteQuickReferenceAsset(item)">
                        <span>移除</span>
                      </button>
                    </div>
                  </div>
                  <video v-else-if="item.media_type === 'video'" :src="item.url" muted loop playsinline preload="auto" style="width: 100%; height: 100%; object-fit: cover" @loadeddata="primeVideoThumb" @error="onBoardImgError(item)" @mouseenter="($event.target as HTMLVideoElement).play()" @mouseleave="($event.target as HTMLVideoElement).pause()"></video>
                  <img v-else :src="item.thumb_url || item.url" :alt="item.name" loading="lazy" style="width: 100%; height: 100%; object-fit: cover" @load="onBoardImgLoad(item)" @error="onBoardImgError(item)" />
                </div>
                <div style="padding: 11px 13px; display: flex; align-items: center; justify-content: space-between; gap: 6px">
                  <span style="font-size: 12px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">{{ item.name }}</span>
                  <div v-if="item.media_type !== 'video' && !isImgBroken(item)" style="display: flex; gap: 4px; flex-shrink: 0">
                    <button
                      type="button"
                      class="ka-btn sm"
                      style="height: 24px; padding: 0 8px; font-size: 11px"
                      title="复制原图到剪贴板"
                      :disabled="isImageCopying(item.id || item.url)"
                      @click="copyMediaImage(item.url, item.id || item.url)"
                    >
                      {{ isImageCopied(item.id || item.url) ? '已复制' : '复制' }}
                    </button>
                    <button type="button" class="ka-btn sm" style="height: 24px; padding: 0 9px; font-size: 11px" @click="sendAssetToImage(item)">改图</button>
                    <button type="button" class="ka-btn sm" style="height: 24px; padding: 0 9px; font-size: 11px" @click="sendAssetToVideo(item)">转视频</button>
                  </div>
                  <span v-else class="ka-pill">MP4</span>
                </div>
              </article>
            </div>

            <div v-else-if="loadingGallery" class="ka-stage-placeholder is-loading" style="min-height: 240px" aria-live="polite">
              <Icon icon="lucide:loader-circle" class="spin" width="22" height="22" />
              <span>正在加载作品库…</span>
            </div>

            <div v-else style="padding: 64px 20px; text-align: center; color: var(--st-text-3); font-size: 13px">
              {{ galleryMediaType === 'starred' ? '当前暂无星标收藏作品' : '当前暂无作品记录' }}
            </div>

            <div v-if="galleryPageCount > 1" style="display: flex; justify-content: center; align-items: center; gap: 8px; margin-top: 12px">
              <button type="button" class="ka-btn sm" :disabled="galleryPage <= 1" @click="goGalleryPage(galleryPage - 1)">上一页</button>
              <span class="ka-pill">{{ galleryPage }} / {{ galleryPageCount }}</span>
              <button type="button" class="ka-btn sm" :disabled="galleryPage >= galleryPageCount" @click="goGalleryPage(galleryPage + 1)">下一页</button>
            </div>
          </div>
        </section>
      </Transition>
    </main>

    <!-- Native Frosted Capsule Glider Bottom Bar (aigate .ios-tabbar, <= 820px) -->
    <nav ref="iosTabbarEl" class="ios-tabbar" aria-label="移动端主导航">
      <div class="ios-tabbar-inner">
        <SegmentedTabs
          :model-value="activeView"
          :options="mobileTabOptions"
          variant="capsule"
          size="sm"
          block
          aria-label="移动端主导航"
          @update:model-value="switchView($event)"
        />
      </div>
    </nav>

    <!-- Teleported Assistant Message Overflow Menu / Model Picker -->
    <Teleport to="body">
      <template v-if="activeMoreMenuMsg">
        <div
          v-if="windowWidth <= 820"
          class="ka-sheet-backdrop"
          @click="closeMsgMoreMenu"
        ></div>
        <div
          ref="msgMorePopoverEl"
          class="ka-msg-more-popover"
          :class="{
            'is-mobile-sheet': windowWidth <= 820,
            'is-models-view': msgMoreSubView === 'models',
          }"
          :style="windowWidth <= 820 ? undefined : retryMenuFloatingStyle"
          @click.stop
        >
          <div v-if="windowWidth <= 820" class="ka-sheet-handle"></div>

          <template v-if="msgMoreSubView === 'actions'">
            <div v-if="windowWidth <= 820" class="ka-retry-model-head">
              <span>消息操作</span>
              <button type="button" class="ka-icon-btn ka-xs-icon" aria-label="关闭" @click="closeMsgMoreMenu">
                <Icon icon="lucide:x" width="14" height="14" />
              </button>
            </div>
            <div class="ka-msg-more-list">
              <button
                v-if="retryModelOptions.length > 1"
                type="button"
                class="ka-msg-more-item"
                :disabled="isAgentRunning"
                @click="msgMoreSubView = 'models'; msgMoreFromActions = true"
              >
                <Icon icon="lucide:chevrons-up-down" width="14" height="14" />
                <span>换模型重跑</span>
                <Icon icon="lucide:chevron-right" width="13.5" height="13.5" style="margin-left: auto; opacity: 0.55" />
              </button>
              <button
                v-if="!activeMoreMenuMsg.is_error && (activeMoreMenuMsg.stopped || activeMoreMenuMsg.content)"
                type="button"
                class="ka-msg-more-item"
                :disabled="isAgentRunning"
                @click="continueAssistantMessage(activeMoreMenuMsg); closeMsgMoreMenu()"
              >
                <Icon icon="lucide:fast-forward" width="14" height="14" />
                <span>继续往下生成</span>
              </button>
              <button
                type="button"
                class="ka-msg-more-item"
                @click="branchFromChatMessage(activeMoreMenuMsg); closeMsgMoreMenu()"
              >
                <Icon icon="lucide:git-branch" width="14" height="14" />
                <span>从此处分支对话</span>
              </button>
              <div class="ka-more-divider"></div>
              <button
                type="button"
                class="ka-msg-more-item is-danger"
                :disabled="isAgentRunning"
                @click="deleteChatMessage(activeMoreMenuMsg, false); closeMsgMoreMenu()"
              >
                <Icon icon="lucide:trash-2" width="14" height="14" />
                <span>删除此条回复</span>
              </button>
            </div>
          </template>

          <template v-else>
            <div class="ka-retry-model-head">
              <button
                v-if="msgMoreFromActions"
                type="button"
                class="ka-more-back-btn"
                @click="msgMoreSubView = 'actions'"
              >
                <Icon icon="lucide:arrow-left" width="13" height="13" />
                <span>返回</span>
              </button>
              <span>选择模型重跑</span>
              <button
                v-if="windowWidth <= 820"
                type="button"
                class="ka-icon-btn ka-xs-icon"
                style="margin-left: auto"
                aria-label="关闭"
                @click="closeMsgMoreMenu"
              >
                <Icon icon="lucide:x" width="14" height="14" />
              </button>
            </div>
            <div class="ka-retry-model-list">
              <button
                v-for="opt in retryModelOptions"
                :key="String(opt.value)"
                type="button"
                class="ka-retry-model-item"
                :class="{ active: opt.label === cleanMsgModelLabel(activeMoreMenuMsg.model) }"
                @click="regenerateWithModelOption(activeMoreMenuMsg, opt); closeMsgMoreMenu()"
              >
                <span class="ka-retry-model-name">{{ opt.label }}</span>
                <small v-if="opt.group" class="ka-retry-model-group">{{ opt.group }}</small>
              </button>
            </div>
          </template>
        </div>
      </template>
    </Teleport>

    <!-- ==================== MODALS ==================== -->
    <SettingsModal
      :open="connectionOpen"
      :section="settingsSection"
      :runtime-mode="runtimeMode"
      :is-bridged-local="isBridgedLocal"
      :bridge-url="bridgeUrl"
      :bridge-url-draft="bridgeUrlDraft"
      :bridge-token-draft="bridgeTokenDraft"
      :connecting-bridge="connectingBridge"
      :connections="connections"
      :editing-connection-id="editingConnectionId"
      :editing-connection="editingConnection"
      :connection-form="connectionForm"
      :testing-connection="testingConnection"
      :saving-connection="savingConnection"
      :synced-counts="syncedCounts"
      :storage-status="storageStatus"
      :expired-count="totalExpiredAssetCount"
      :storage-draft-path="storageDraftPath"
      :storage-busy="storageBusy"
      :request-timeout="requestTimeout"
      :network-retries="networkRetries"
      :format-bytes-fn="formatBytes"
      :agent-setup-tab="agentSetupTab"
      :agent-setup-tab-options="agentSetupTabOptions"
      :local-cli-runtimes="localCliRuntimes"
      :selected-setup-runtime="selectedSetupRuntime"
      :current-setup-prompt-text="currentSetupPromptText"
      :copied-setup-prompt="copiedSetupPrompt"
      :cli-custom-path-draft="cliCustomPathDraft"
      :probing-cli-runtimes="probingCliRuntimes"
      :installing-cli-runtime="installingCliRuntime"
      :agent-engine="agentEngine"
      @close="closeConnection"
      @update:section="settingsSection = $event"
      @new-connection="startNewConnection"
      @select-connection="selectConnectionEditor"
      @delete-connection="deleteConnection"
      @update-form="Object.assign(connectionForm, $event)"
      @test-connection="testConnection"
      @save-connection="saveConnection"
      @update:storage-draft-path="storageDraftPath = $event"
      @pick-folder="chooseStorageFolder"
      @open-folder="openStorageFolder"
      @reset-folder="resetStorageFolder"
      @save-folder="saveStorageFolder"
      @persist-browser="persistBrowserStorage"
      @clear-browser="clearBrowserWorkspace"
      @cleanup-expired="cleanupBrokenBoardImages"
      @bind-local-dir="bindBrowserLocalDir"
      @regrant-local-dir="regrantBrowserLocalDir"
      @unbind-local-dir="unbindBrowserLocalDir"
      @sync-local-dir="syncBrowserLocalDir"
      @export-backup="exportWorkspaceBackup"
      @import-backup="importWorkspaceBackup($event)"
      @update:request-timeout="setRequestTimeout($event)"
      @update:network-retries="setNetworkRetries($event)"
      @switch-agent-tab="onSwitchAgentSetupTab($event)"
      @copy-ai-prompt="copyAiSetupPrompt"
      @pick-agent-engine="onPickAgentEngine($event); closeConnection()"
      @update:cli-custom-path-draft="cliCustomPathDraft = $event"
      @refresh-all-cli="refreshAllCliRuntimes"
      @save-detect-cli="saveAndDetectCliEngine"
      @install-cli="installAndConnectCliEngine"
      @update:bridge-url-draft="bridgeUrlDraft = $event"
      @update:bridge-token-draft="bridgeTokenDraft = $event"
      @connect-bridge="connectLocalBridge"
      @disconnect-bridge="disconnectLocalBridge"
    />

    <UpdateModal
      :open="updaterOpen"
      :app-version="appVersion"
      :latest-version="updateStatus.latestVersion"
      :checking="updateStatus.checking"
      :update-available="updateAvailable"
      :updating="updatingSystem"
      :runtime-mode="runtimeMode"
      :is-bridged-local="isBridgedLocal"
      @close="updaterOpen = false"
      @check="checkForUpdates(true)"
      @run-update="runOneClickUpdate"
    />

    <MediaLightboxModal
      :item="selectedImage"
      :source="imageViewerSource"
      :dimensions="selectedImage ? pixelDimensions(selectedImage) : ''"
      :formatted-bytes="selectedImage?.bytes ? formatBytes(selectedImage.bytes) : ''"
      :prompt-view="selectedPromptView"
      :is-copying="Boolean(selectedImage && isImageCopying(selectedImage.id || selectedImage.url))"
      :is-copied="Boolean(selectedImage && isImageCopied(selectedImage.id || selectedImage.url))"
      :can-append-image-ref="inputImages.length > 0 && inputImages.length < MAX_INPUT_IMAGES"
      :download-href="viewerDownloadUrl"
      @close="closeImageViewer"
      @copy-image="selectedImage && copyMediaImage(selectedImage.url, selectedImage.id || selectedImage.url)"
      @copy-prompt="copyPrompt($event)"
      @fill-prompt="fillOnlyPromptFromViewer"
      @reuse-recipe="selectedImage && reuseArtworkRecipe(selectedImage, true)"
      @append-ref="sendAssetToImage($event, { append: true, syncPrompt: false })"
      @use-as-image-ref="selectedImage && sendAssetToImage(selectedImage, { append: false, syncPrompt: true })"
      @append-as-image-ref="selectedImage && sendAssetToImage(selectedImage, { append: true, syncPrompt: false })"
      @send-to-video="selectedImage && sendAssetToVideo(selectedImage)"
      @apply-prompt-card="applyPromptFromViewer"
      @video-action="selectedImage && sendVideoAssetToWorkbench(selectedImage, $event)"
      @reuse-video-prompt="selectedImage && (reuseVideoAssetPrompt(selectedImage), closeImageViewer(), void switchView('video'))"
      @toggle-star="selectedImage && toggleStarAsset(selectedImage)"
      @upscale-video="selectedImage && sendVideoAssetToUpscale(selectedImage)"
      @download="selectedImage && downloadMediaFile(selectedImage.url, selectedImage.name)"
      @delete="selectedImage && runGalleryAction('delete', selectedImage.id)"
    />

    <ConfirmDialog
      :confirmation="confirmation"
      @resolve="resolveConfirmation($event)"
    />

    <!-- Unified Sonner-Style Toaster -->
    <TransitionGroup name="ka-toast" tag="div" class="ka-toaster" aria-live="polite">
      <div
        v-for="item in toasts"
        :key="item.id"
        class="ka-toast-item"
        :class="`tone-${item.type}`"
        role="status"
        @click="removeToast(item.id)"
      >
        <Icon
          :icon="item.type === 'success' ? 'lucide:circle-check' : item.type === 'warning' ? 'lucide:triangle-alert' : item.type === 'error' ? 'lucide:circle-x' : 'lucide:info'"
          width="16"
          height="16"
          class="ka-toast-icon"
        />
        <span class="ka-toast-text">{{ item.message }}</span>
      </div>
    </TransitionGroup>
  </div>
</template>

<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import packageInfo from '../package.json'
import AgentInspector, { type InspectorEntry } from './components/AgentInspector.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import CustomSelect, { type SelectOption } from './components/CustomSelect.vue'
import MediaLightboxModal from './components/MediaLightboxModal.vue'
import PromptMentionPopover, { type MentionAssetItem } from './components/PromptMentionPopover.vue'
import SegmentedTabs, { type TabOption } from './components/SegmentedTabs.vue'
import SettingsModal from './components/SettingsModal.vue'
import StageHistoryPopover, { type HistoryRecordItem } from './components/StageHistoryPopover.vue'
import TopNavbar from './components/TopNavbar.vue'
import UpdateModal from './components/UpdateModal.vue'
import {
  getCatalogModel,
  imageModelProtocol,
  isBanana3Family,
  isExactImageModel,
  isGptImage26Model,
  isNanoBananaModel,
  modelQualityOptions,
  modelRatioOptions,
  modelResolutionOptions,
  normalizeNanoBananaSize,
  supportsImageMask,
  supportsMultimodalDocVideoImageInput,
  supportsSvgOutput,
  supportsTransparentBackground,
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
  IMAGE_SIZE_PRESETS,
  constrainImageSizeValue,
  geminiImageSizePixels,
  imageSizeFor,
  imageSizeLabel,
  imageSizePreset,
  type ImageRatio,
  type ImageResolution,
} from './imageSizes'
import {
  clearSavedLocalBridge,
  createStudioRuntime,
  deriveSmartJobTitle,
  getSavedLocalBridge,
  registerEphemeralMediaBlob,
  releaseEphemeralMediaRefs,
  verifyAndSaveLocalBridge,
  type AgentStreamEvent,
  type RuntimeMode,
  type StudioRuntime,
} from './studioRuntime'
import { extractActiveThinkingHeadline, renderMarkdownHtml, renderPromptPreviewHtml, renderThinkingHtml } from './markdown'
import { compareVersions, fetchLatestStudioVersion } from './updateChecker'

type ToastTone = 'success' | 'info' | 'warning' | 'error'
type ToastEntry = { id: string; type: ToastTone; message: string }
type Prompt = {
  id: string
  title: string
  prompt: string
  prompt_teaser?: string
  locked?: boolean
  preview?: string
  category?: string
  sub_category?: string
  source_id?: string
  source_name?: string
  image_model?: string
}

type Job = Record<string, any>
type SavedReferenceItem = { id: string; name: string; url: string }
type JobSummary = {
  id: string
  media_type?: 'image' | 'video'
  project_id?: string
  name: string
  status: string
  created_at: string
  updated_at?: string
  model: string
  prompt?: string
  full_prompt?: string
  submitted_aspect_ratio?: string
  submitted_image_size?: string
  reference_count?: number
  count: number
  concurrency: number
  succeeded?: number
  failed?: number
  thumbnail_url?: string
  video_url?: string
  error?: string
}

type GalleryItem = {
  id: string
  media_type?: 'image' | 'video'
  project_id?: string
  starred?: boolean
  prompt_teaser?: string
  locked?: boolean
  name: string
  bytes: number
  created_at: string
  url: string
  thumb_url?: string
  has_local_blob?: boolean
  expired_remote?: boolean
  remote_url?: string
  prompt?: string
  model?: string
  size?: string
  aspect_ratio?: string
  submitted_aspect_ratio?: string
  submitted_image_size?: string
  references?: SavedReferenceItem[]
  reference_count?: number
  job_id?: string
  width?: number
  height?: number
}

type ConnectionProfile = {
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
  key_configured: boolean
  key_source: 'environment' | 'secure_storage' | 'session' | 'browser' | 'none'
  key_hint: string
  persistent_secret_storage: boolean
  readonly: boolean
  is_preset?: boolean
}

type SettingsTab = 'connections' | 'storage' | 'agents'
type WorkspaceView = 'agent' | 'create' | 'video' | 'prompts' | 'gallery'
type ColorTheme = 'light' | 'dark'
type ReferenceImage = { id: string; file: File; previewUrl: string; name?: string }
type ConfirmationOptions = {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'neutral' | 'danger'
}

const PAGE_SIZE = 28
const MAX_INPUT_IMAGES = 16
const MAX_INPUT_BYTES = 30 * 1024 * 1024
const MAX_VIDEO_REF_BYTES = 256 * 1024 * 1024
const MAX_AUDIO_REF_BYTES = 30 * 1024 * 1024
const MAX_TOTAL_UPLOAD_BYTES = 480 * 1024 * 1024
const INPUT_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const appVersion = packageInfo.version
const updateCheckUrl = 'https://api.github.com/repos/yukkcat/klong-studio/tags?per_page=20'
const rawPkgCheckUrl = 'https://raw.githubusercontent.com/yukkcat/klong-studio/main/skills/klong-image/web/package.json'
const updateCacheKey = 'klong-prompt-studio-update-check-v1'
const updateCacheMaxAge = 12 * 60 * 60 * 1000
const themeStorageKey = 'klong-studio-theme-v2'
const sidebarStorageKey = 'klong-studio-agent-sidebar-v1'
const approvalStorageKey = 'klong-studio-agent-approval-v1'

const token = document.querySelector<HTMLMetaElement>('meta[name="klong-token"]')?.content || ''
const runtimeMode = ref<RuntimeMode>('local')
const isBridgedLocal = ref(false)
const bridgeUrl = ref('')
const savedInitBridge = getSavedLocalBridge()
const bridgeUrlDraft = ref(savedInitBridge?.url || 'http://127.0.0.1:8765')
const bridgeTokenDraft = ref(savedInitBridge?.token || '')
const connectingBridge = ref(false)
const updaterOpen = ref(false)
const imageAdvancedOpen = ref(false)
const videoAdvancedOpen = ref(false)
function toggleAdvancedPanel(kind: 'image' | 'video', ev: MouseEvent) {
  const targetRef = kind === 'image' ? imageAdvancedOpen : videoAdvancedOpen
  targetRef.value = !targetRef.value
  if (targetRef.value) {
    const box = (ev.currentTarget as HTMLElement | null)?.closest('.ka-adv-box')
    void nextTick(() => {
      box?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    })
  }
}
const videoRefPanelOpen = ref(false)
const videoAudioPanelOpen = ref(false)
let studioRuntime: StudioRuntime | null = null
let runtimePromise: Promise<StudioRuntime> | null = null

const colorTheme = ref<ColorTheme>(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark')
document.documentElement.dataset.theme = colorTheme.value

const activeView = ref<WorkspaceView>('agent')
const stageScrollEl = ref<HTMLElement | null>(null)
const imageStageCardEl = ref<HTMLElement | null>(null)
const videoStageCardEl = ref<HTMLElement | null>(null)
const agentScrollEl = ref<HTMLElement | null>(null)
const iosTabbarEl = ref<HTMLElement | null>(null)
const msgMorePopoverEl = ref<HTMLElement | null>(null)
const agentInputEl = ref<HTMLTextAreaElement | null>(null)
const agentFileInput = ref<HTMLInputElement | null>(null)
const imageFileInput = ref<HTMLInputElement | null>(null)
const imageDocInput = ref<HTMLInputElement | null>(null)
const imageVideoInput = ref<HTMLInputElement | null>(null)
const maskFileInput = ref<HTMLInputElement | null>(null)
const videoFileInput = ref<HTMLInputElement | null>(null)
const videoLastFrameInput = ref<HTMLInputElement | null>(null)
const videoRefVideoInput = ref<HTMLInputElement | null>(null)
const videoRefAudioInput = ref<HTMLInputElement | null>(null)
const videoDrivingAudioInput = ref<HTMLInputElement | null>(null)
const imageMentionEl = ref<InstanceType<typeof PromptMentionPopover> | null>(null)
const videoMentionEl = ref<InstanceType<typeof PromptMentionPopover> | null>(null)
const pendingImageMentionOffset = ref<number | null>(null)
const pendingVideoMention = ref<{ modality: 'image' | 'video' | 'audio'; offset: number } | null>(null)
const highlightedAssetKey = ref('')
let highlightAssetTimer: ReturnType<typeof setTimeout> | null = null
const dragSortState = reactive<{ kind: '' | 'image' | 'vimg' | 'vclip'; fromIdx: number }>({ kind: '', fromIdx: -1 })
const dragSortOverKey = ref('')
const agentAssetPickerOpen = ref(false)
const agentDragOver = ref(false)
const uploadingAgentImage = ref(false)
const uploadedAgentAssets = reactive<Record<string, Record<string, any>>>({})
const imageAssetPickerOpen = ref(false)
const videoAssetPickerOpen = ref(false)
const videoVideoAssetPickerOpen = ref(false)
const videoImageUrlOpen = ref(false)
const videoVideoUrlOpen = ref(false)
const videoAudioUrlOpen = ref(false)

const initialSidebarOpen = (() => {
  if (typeof window !== 'undefined' && window.innerWidth <= 820) return false
  try {
    const saved = window.localStorage.getItem(sidebarStorageKey)
    if (saved === '0') return false
    if (saved === '1') return true
  } catch {}
  return true
})()
const agentSidebarOpen = ref<boolean>(initialSidebarOpen)
const initialApprovalMode = (() => {
  try {
    return window.localStorage.getItem(approvalStorageKey) === 'auto' ? 'auto' : 'manual'
  } catch {
    return 'manual'
  }
})()
const agentApprovalMode = ref<'manual' | 'auto'>(initialApprovalMode)
const approvingToolCall = ref<boolean>(false)
const agentInspectorOpen = ref<boolean>(false)
const agentInspectorIndex = ref<number>(0)
const rerunningInspectorJob = ref<boolean>(false)
const thinkExpandedMap = reactive<Record<string, boolean>>({})
const mobileImagePane = ref<'controls' | 'stage'>('controls')
const mobileVideoPane = ref<'controls' | 'stage'>('controls')

const headerNavOptions: TabOption<WorkspaceView>[] = [
  { value: 'agent', label: 'Agent', icon: 'lucide:sparkles' },
  { value: 'create', label: '图片', icon: 'lucide:image' },
  { value: 'video', label: '视频', icon: 'lucide:clapperboard' },
  { value: 'prompts', label: '提示词集', icon: 'lucide:book-open' },
  { value: 'gallery', label: '作品库', icon: 'lucide:layers' },
]

const mobileTabOptions: TabOption<WorkspaceView>[] = [
  { value: 'agent', label: 'Agent', icon: 'lucide:sparkles' },
  { value: 'create', label: '图片', icon: 'lucide:image' },
  { value: 'video', label: '视频', icon: 'lucide:clapperboard' },
  { value: 'prompts', label: '提示词', icon: 'lucide:book-open' },
  { value: 'gallery', label: '作品库', icon: 'lucide:layers' },
]

const mobileHeaderTitle = computed(() => {
  if (activeView.value === 'agent') {
    return activeAgentSession.value?.title || '小恐龙 Agent'
  }
  if (activeView.value === 'create') return '图片创作'
  if (activeView.value === 'video') return '视频创作'
  if (activeView.value === 'prompts') return '提示词集'
  return '作品库'
})

const primaryImageRatios: Exclude<ImageRatio, 'auto'>[] = ['1:1', '16:9', '9:16', '4:3', '3:4', '21:9']
const extendedImageRatios = computed<Exclude<ImageRatio, 'auto'>[]>(() => (
  modelRatioOptions(form.model).filter(
    (r): r is Exclude<ImageRatio, 'auto'> => r !== 'auto' && !primaryImageRatios.includes(r as Exclude<ImageRatio, 'auto'>),
  )
))
const moreImageRatiosOpen = ref<boolean>(false)

const banana3TaskTabOptions: TabOption<string>[] = [
  { value: '', label: '常规生图' },
  { value: 'upscale', label: '无损直超分' },
  { value: 'decompose', label: '多图层拆解' },
]
const imageBackgroundTabOptions: TabOption<string>[] = [
  { value: 'auto', label: '默认背景' },
  { value: 'transparent', label: '透明底 PNG' },
]
const imageThinkingTabOptions: TabOption<string>[] = [
  { value: 'auto', label: '自动' },
  { value: 'minimal', label: '极速' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '深度' },
]

const imageResolutionTabOptions = computed<TabOption<ImageResolution>[]>(() => {
  const allowed = form.task === 'upscale'
    ? (['2K', '4K', '8K'] as ImageResolution[])
    : modelResolutionOptions(form.model)
  return allowed.map((res) => ({
    value: res,
    label: res === 'auto' ? '自动' : res,
  }))
})
const outputFormatOptions = computed<SelectOption[]>(() => {
  const base: SelectOption[] = [
    { value: 'auto', label: '自动' },
    { value: 'png', label: 'PNG' },
    { value: 'jpeg', label: 'JPEG' },
    { value: 'webp', label: 'WebP' },
  ]
  if (isGptImage26Model(form.model)) {
    base.push({ value: 'gif', label: 'GIF 动图', badge: 'GIF' })
  }
  if (supportsSvgOutput(form.model) && !inputImages.value.length) {
    base.push({ value: 'svg', label: 'SVG 矢量', badge: 'SVG' })
  }
  return base
})
const gallerySortOptions: SelectOption[] = [
  { value: 'created_desc', label: '最新创建' },
  { value: 'created_asc', label: '最早创建' },
  { value: 'size_desc', label: '体积最大' },
  { value: 'name_asc', label: '名称排序' },
]

const updateStatus = reactive({ latestVersion: '', checkedAt: 0, checked: false, checking: false, error: '' })
const updateAvailable = computed(() => compareVersions(updateStatus.latestVersion, appVersion) > 0)
const updatingSystem = ref(false)

const sourceDisplay: Record<string, string> = {
  'banana-prompt-quicker': 'Banana',
  'awesome-gpt-image': 'GPT Image',
  'awesome-gpt4o-image-prompts': 'GPT-4o',
  'youmind-gpt-image-2': 'YouMind',
  'youmind-nano-banana-pro': 'Nano',
  'davidwu-gpt-image2-prompts': 'DavidWu',
  'freestylefly-gpt-image-2': 'Freestylefly',
}

const library = reactive<any>({ sources: [], syncing: true, prompt_count: 0, synced_at: '' })
const catalogModels = ref<CatalogModelEntry[]>([])
const boardAssets = ref<GalleryItem[]>([])

// Agent
type AgentEngineId = 'api' | 'codex' | 'claude' | 'agy'
type AgentSetupTabId = 'all' | 'agy' | 'codex' | 'claude'
type CliModelEntry = {
  id: string
  label: string
  description?: string
  default_effort?: string
  efforts?: string[]
}
type AgentRuntimeInfo = {
  id: AgentEngineId | string
  name: string
  badge?: string
  available: boolean
  binary?: string
  version?: string
  custom_path?: string
  install_cmd?: string
  can_auto_install?: boolean
  desktop_note?: string
  description?: string
  default_model?: string
  default_effort?: string
  models?: CliModelEntry[]
  ai_setup_prompt?: string
}

const agentEngineStorageKey = 'klong-studio-agent-engine-v1'
const cliModelsStorageKey = 'klong-studio-cli-models-v1'
const agentEffortStorageKey = 'klong-studio-agent-effort-v1'
const sessionsUiSnapStorageKey = 'klong-ui-sessions-snap-v1'
const settingsUiSnapStorageKey = 'klong-ui-settings-snap-v1'

function readInitialSessionsUiSnap(): { found: boolean; list: Array<Record<string, any>> } {
  try {
    const raw = window.localStorage.getItem(sessionsUiSnapStorageKey)
    if (!raw) return { found: false, list: [] }
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return { found: false, list: [] }
    return {
      found: true,
      list: parsed.filter((s) => s && typeof s.id === 'string' && s.id),
    }
  } catch {
    return { found: false, list: [] }
  }
}

function saveSessionsUiSnapshot(list: Array<Record<string, any>>) {
  try {
    const slim = (Array.isArray(list) ? list : []).slice(0, 80).map((s) => ({
      id: String(s.id || ''),
      title: String(s.title || '新对话'),
      pinned: Boolean(s.pinned),
      engine: String(s.engine || 'api'),
      model: String(s.model || ''),
      status: s.status === 'running' ? 'idle' : String(s.status || 'idle'),
      updated_at: String(s.updated_at || ''),
    }))
    window.localStorage.setItem(sessionsUiSnapStorageKey, JSON.stringify(slim))
  } catch {}
}

function readInitialSettingsUiSnap(): Record<string, any> | null {
  try {
    const raw = window.localStorage.getItem(settingsUiSnapStorageKey)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.connections)) return null
    return parsed
  } catch {
    return null
  }
}

function saveSettingsUiSnapshot(data: any) {
  try {
    if (!data || typeof data !== 'object') return
    const safeConnections = Array.isArray(data.connections)
      ? data.connections.map((c: any) => ({
          id: String(c.id || ''),
          name: String(c.name || ''),
          base_url: String(c.base_url || ''),
          default_model: String(c.default_model || ''),
          models: Array.isArray(c.models) ? c.models.slice(0, 200) : [],
          video_models: Array.isArray(c.video_models) ? c.video_models.slice(0, 120) : [],
          chat_models: Array.isArray(c.chat_models) ? c.chat_models.slice(0, 200) : [],
          detected_groups: Array.isArray(c.detected_groups) ? c.detected_groups.slice(0, 16) : [],
          image_protocol: c.image_protocol || 'auto',
          chat_protocol: c.chat_protocol || 'auto',
          video_protocol: c.video_protocol || 'auto',
          key_configured: Boolean(c.key_configured),
          readonly: Boolean(c.readonly),
          is_preset: Boolean(c.is_preset),
          max_concurrency: c.max_concurrency,
        }))
      : []
    window.localStorage.setItem(
      settingsUiSnapStorageKey,
      JSON.stringify({
        auto_route_groups: Boolean(data.auto_route_groups ?? true),
        active_connection_id: String(data.active_connection_id || ''),
        connections: safeConnections,
        keyring: data.keyring || { image_models: [], video_models: [], chat_models: [], model_owners: {} },
        base_url: String(data.base_url || ''),
      }),
    )
  } catch {}
}

const initialSessionsSnap = readInitialSessionsUiSnap()
const initialSettingsSnap = readInitialSettingsUiSnap()

const agentSessions = ref<Array<Record<string, any>>>(initialSessionsSnap.list)
const initialSessionsLoaded = ref(initialSessionsSnap.found)
const showDelayedSessionsSkeleton = ref(false)
const pendingSessionId = ref('')
const delayedLoadingSessionId = ref('')
const initialStageLoaded = ref(false)
const showDelayedStageLoading = ref(false)
const settingsReady = ref(Boolean(initialSettingsSnap))
let sessionsSkeletonTimer: number | null = null
let sessionSwitchDelayTimer: number | null = null
let stageLoadingDelayTimer: number | null = null
let openSessionReqSeq = 0
const activeAgentSession = ref<Record<string, any> | null>(null)
const agentRuntimes = ref<AgentRuntimeInfo[]>([
  { id: 'api', name: '小恐龙 Agent', badge: '内置联网', available: true, description: '内置多模态与联网检索助手' },
])
const agentEngine = ref<AgentEngineId>('api')
const cliAgentModel = ref('')
const agentReasoningEffort = ref('auto')
const cliModelByEngine = reactive<Record<string, string>>((() => {
  try { return JSON.parse(window.localStorage.getItem(cliModelsStorageKey) || '{}') || {} } catch { return {} }
})())
const effortByEngine = reactive<Record<string, string>>((() => {
  try { return JSON.parse(window.localStorage.getItem(agentEffortStorageKey) || '{}') || {} } catch { return {} }
})())
const agentSetupPrompts = reactive<Record<string, string>>({})
const agentSetupTab = ref<AgentSetupTabId>('all')
const copiedSetupPrompt = ref(false)
const cliCustomPathDraft = ref('')
const probingCliRuntimes = ref(false)
const installingCliRuntime = ref(false)
const agentModel = ref('')
const agentConnectionId = ref('')
const agentDraft = ref('')
const agentAttachedAssets = ref<Array<Record<string, any>>>([])
const sendingAgent = ref(false)
const agentJobsById = reactive<Record<string, Record<string, any>>>({})

// Image
const form = reactive<any>({
  prompt: '',
  connection_id: '',
  model: '',
  task: '',
  background: 'auto',
  thinking_level: 'auto',
  google_search: false,
  image_search: false,
  youtube_url: '',
  extra_body: '',
  size: '1024x1024',
  aspect_ratio: '1:1',
  image_size: '1K',
  quality: 'auto',
  delivery: 'auto',
  output_format: 'auto',
  frame_count: '',
  frame_duration_ms: '',
  gif_only: true,
  filename: 'generated',
  count: 1,
  concurrency: 1,
})
const inputImages = ref<ReferenceImage[]>([])
const imageDocFile = ref<File | null>(null)
const imageVideoFile = ref<File | null>(null)
const imageYoutubeOpen = ref(false)
const maskFile = ref<File | null>(null)
const maskPreviewUrl = ref('')
const submitting = ref(false)
const job = ref<Job | null>(null)
const startedAt = ref(0)
const elapsed = ref(0)

// Video (Unified Chronological Reference Queues: 100% Visual-to-Upload Order Guarantee)
type OrderedVideoImageRef = {
  id: string
  sourceKind: 'local' | 'asset' | 'url'
  name: string
  previewUrl: string
  file?: File
  assetId?: string
  remoteUrl?: string
  revokeOnRemove?: boolean
}
type OrderedVideoClipRef = {
  id: string
  sourceKind: 'local' | 'asset' | 'url'
  name: string
  previewUrl: string
  file?: File
  assetId?: string
  remoteUrl?: string
  durationSeconds?: number | null
  revokeOnRemove?: boolean
}
type OrderedVideoAudioRef = {
  id: string
  sourceKind: 'local' | 'url'
  name: string
  previewUrl: string
  file?: File
  remoteUrl?: string
  revokeOnRemove?: boolean
}
const videoForm = reactive({
  prompt: '',
  connection_id: '',
  model: '',
  aspect_ratio: '16:9',
  resolution: '720p',
  seconds: 5,
  task_mode: 'generate',
  grok_ref_mode: 'first_frame' as 'first_frame' | 'reference',
  generate_audio: true,
  mute_voice: false,
  style: 1,
  seed: '',
  driving_audio_url: '',
  extra_body: '',
  filename: 'video',
  reference_url: '',
})
const videoImageQueue = ref<OrderedVideoImageRef[]>([])
const videoImageUrlDraft = ref('')
const videoClipQueue = ref<OrderedVideoClipRef[]>([])
const videoVideoUrlDraft = ref('')
const videoAudioQueue = ref<OrderedVideoAudioRef[]>([])
const videoAudioUrlDraft = ref('')
const videoDrivingAudioFile = ref<File | null>(null)
const videoDrivingAudioOpen = ref(false)
const videoLastFrameFile = ref<File | null>(null)
const videoLastFramePreview = ref('')
const videoJob = ref<Job | null>(null)
const videoSubmitting = ref(false)
const videoStartedAt = ref(0)
const videoElapsed = ref(0)

// History & Library
const jobHistory = ref<JobSummary[]>([])
const prompts = ref<Prompt[]>([])
const promptTotal = ref(0)
const categories = ref<string[]>([])
const hasMore = ref(true)
const loadingPrompts = ref(false)
const loadSentinel = ref<HTMLElement | null>(null)
const filters = reactive({ keyword: '', source: 'all', category: 'all' })
const broken = reactive(new Set<string>())

const galleryMediaType = ref<'all' | 'image' | 'video' | 'starred'>('all')
const galleryItems = ref<GalleryItem[]>([])
const galleryKeyword = ref('')
const gallerySort = ref('created_desc')
const galleryPageSize = ref('24')
const galleryPage = ref(1)
const galleryPageCount = ref(1)
const loadingGallery = ref(false)
const gallerySelectedIds = reactive(new Set<string>())
const galleryMutationBusy = ref(false)
const galleryArchiveBusy = ref(false)

const selectedImage = ref<GalleryItem | null>(null)
const imageViewerSource = ref<'gallery' | 'prompt'>('gallery')

// Settings
const connectionOpen = ref(false)
const settingsSection = ref<SettingsTab>('connections')
const settingsStatus = reactive<any>({
  auto_route_groups: true,
  active_connection_id: '',
  active_connection: null,
  connections: [],
  keyring: { image_models: [], video_models: [], chat_models: [], model_owners: {} },
  base_url: '',
})
const editingConnectionId = ref('')
const connectionForm = reactive({
  name: '',
  base_url: '',
  api_key: '',
  default_model: 'gpt-image-1',
  image_protocol: 'auto' as ConnectionImageProtocol,
  chat_protocol: 'auto' as ConnectionChatProtocol,
  video_protocol: 'auto' as ConnectionVideoProtocol,
})
const testedModels = ref<string[]>([])
const testedVideoModels = ref<string[]>([])
const testedChatModels = ref<string[]>([])
const testedAllModels = ref<string[]>([])
const testedDetectedGroups = ref<string[]>([])
const testingConnection = ref(false)
const savingConnection = ref(false)

const storageStatus = reactive<any>({ output_dir: '', default_output_dir: '', locked: false, image_count: 0, total_bytes: 0 })
const storageDraftPath = ref('')
const storageBusy = ref(false)

const toasts = ref<ToastEntry[]>([])
const confirmation = ref<Required<ConfirmationOptions> | null>(null)

let observer: IntersectionObserver | null = null
let filterTimer: ReturnType<typeof setTimeout> | undefined
let galleryFilterTimer: ReturnType<typeof setTimeout> | undefined
let libraryTimer: ReturnType<typeof setTimeout> | undefined
let agentPollTimer: ReturnType<typeof setTimeout> | undefined
let elapsedTickTimer: ReturnType<typeof setInterval> | undefined
let requestVersion = 0
let galleryRequestVersion = 0
let toastSequence = 0
let inputImageSequence = 0
let confirmationResolver: ((confirmed: boolean) => void) | null = null
const pollingJobIds = new Set<string>()

// Computed
const connections = computed<ConnectionProfile[]>(() => settingsStatus.connections || [])
const readyGroupCount = computed(() => connections.value.filter((c) => c.key_configured).length)
const hasAnyReadyKey = computed(() => readyGroupCount.value > 0)
const onlyPresetKeys = computed(() => {
  const ready = connections.value.filter((c) => c.key_configured)
  return ready.length > 0 && ready.every((c) => c.readonly)
})
const activeConnection = computed<ConnectionProfile | null>(() => (
  connections.value.find((item) => item.id === settingsStatus.active_connection_id)
  || settingsStatus.active_connection
  || null
))
const activeConnectionLabel = computed(() => activeConnection.value?.name || '密钥已连接')
const editingConnection = computed<ConnectionProfile | null>(() => (
  connections.value.find((item) => item.id === editingConnectionId.value) || null
))
const syncedCounts = computed(() => ({
  image: testedModels.value.length || editingConnection.value?.models?.length || 0,
  video: testedVideoModels.value.length || editingConnection.value?.video_models?.length || 0,
  chat: testedChatModels.value.length || editingConnection.value?.chat_models?.length || 0,
}))

// Unified Local Media Library & Starred Scope State
const allMediaAssets = ref<GalleryItem[]>([])
const refPickerScope = ref<'starred' | 'all'>('all')

const mobileImagePaneOptions = computed<TabOption<'controls' | 'stage'>[]>(() => {
  const runningCnt = runningImageJobs.value.length
  const totalCnt = boardImageAssets.value.length
  return [
    { value: 'controls', label: '创作参数', icon: 'lucide:sliders-horizontal' },
    {
      value: 'stage',
      label: runningCnt > 0 ? `作品舞台 (生成中 ${runningCnt})` : '作品舞台',
      icon: 'lucide:image',
      ...(totalCnt > 0 && runningCnt === 0 ? { badge: totalCnt } : {}),
      dot: runningCnt > 0,
    },
  ]
})

const mobileVideoPaneOptions = computed<TabOption<'controls' | 'stage'>[]>(() => {
  const runningCnt = runningVideoJobs.value.length
  const totalCnt = boardVideoAssets.value.length
  return [
    { value: 'controls', label: '创作参数', icon: 'lucide:sliders-horizontal' },
    {
      value: 'stage',
      label: runningCnt > 0 ? `放映舞台 (渲染中 ${runningCnt})` : '放映舞台',
      icon: 'lucide:clapperboard',
      ...(totalCnt > 0 && runningCnt === 0 ? { badge: totalCnt } : {}),
      dot: runningCnt > 0,
    },
  ]
})

const imageAdvancedSummary = computed(() => {
  const tags: string[] = []
  if (form.output_format && form.output_format !== 'auto') tags.push(String(form.output_format).toUpperCase())
  if (form.quality && form.quality !== 'auto') tags.push(String(form.quality))
  if (form.thinking_level && form.thinking_level !== 'auto') tags.push(`思考:${form.thinking_level}`)
  if (form.google_search) tags.push('联网')
  if (form.image_search) tags.push('搜图')
  if (maskPreviewUrl.value) tags.push('Mask')
  if (String(form.extra_body || '').trim()) tags.push('JSON')
  return tags.join(' / ')
})

const hasVideoAdvancedControls = computed(() => !isVideoUpscaleMode.value)

const videoAdvancedSummary = computed(() => {
  const tags: string[] = []
  if (currentVideoSpec.value.supports_audio_toggle && !videoForm.generate_audio) tags.push('静音')
  if (currentVideoSpec.value.supports_mute_voice && videoForm.mute_voice) tags.push('禁人声')
  if (videoForm.seed !== '') tags.push(`Seed ${videoForm.seed}`)
  if (String(videoForm.extra_body || '').trim()) tags.push('JSON')
  return tags.join(' / ')
})

const imageHistoryItems = computed(() => (
  jobHistory.value.filter((item) => item.media_type !== 'video')
))
const videoHistoryItems = computed(() => (
  jobHistory.value.filter((item) => item.media_type === 'video')
))
const allImageAssets = computed(() => allMediaAssets.value.filter((item) => item.media_type !== 'video'))
const allVideoAssets = computed(() => allMediaAssets.value.filter((item) => item.media_type === 'video'))
const boardImageAssets = computed(() => (
  boardAssets.value.filter((item) => item.media_type !== 'video')
))
const boardVideoAssets = computed(() => (
  boardAssets.value.filter((item) => item.media_type === 'video')
))
const folderFeedImageAssets = computed(() => {
  const activeBatchIds = new Set(
    (job.value?.result?.images || []).map((img: any) => String(img?.id || '')).filter(Boolean),
  )
  return boardImageAssets.value.filter((item) => !activeBatchIds.has(String(item.id)))
})
const scopedPickerImages = computed(() => (
  refPickerScope.value === 'starred'
    ? allImageAssets.value.filter((i) => Boolean(i.starred))
    : allImageAssets.value
))
const scopedPickerVideos = computed(() => (
  refPickerScope.value === 'starred'
    ? allVideoAssets.value.filter((i) => Boolean(i.starred))
    : allVideoAssets.value
))

const isAgentRunning = computed(() => (
  sendingAgent.value
  || activeAgentSession.value?.status === 'running'
  || activeAgentSession.value?.status === 'awaiting_approval'
))

const currentVideoSpec = computed(() => videoModelSpec(videoForm.model))
const availableVideoSeconds = computed(() => {
  const spec = currentVideoSpec.value
  const candidates = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 45, 60].filter((s) => s >= spec.min_seconds && s <= spec.max_seconds)
  const picked = candidates.length > 5
    ? [spec.min_seconds, spec.default_seconds, 5, 10, 15, 30, spec.max_seconds]
        .filter((v, idx, arr) => v >= spec.min_seconds && v <= spec.max_seconds && arr.indexOf(v) === idx)
        .sort((a, b) => a - b)
        .slice(0, 5)
    : candidates
  return picked.length ? picked : [spec.default_seconds]
})

const minimaxStyleOptions: TabOption<number>[] = [
  { value: 1, label: '文戏 1' },
  { value: 2, label: '文戏 2' },
  { value: 3, label: '武戏 1' },
  { value: 4, label: '武戏 2' },
]

const videoAudioToggleOptions: TabOption<string>[] = [
  { value: 'on', label: '开启原生音轨' },
  { value: 'off', label: '静音输出' },
]

const museVoiceToggleOptions: TabOption<string>[] = [
  { value: 'full', label: '同步人声+音效' },
  { value: 'mute', label: '人物静音 (保留BGM)' },
]

const videoTaskModeOptions = computed<TabOption<string>[]>(() => {
  const labelMap: Record<string, string> = { generate: '常规生成', edit: '视频编辑', extend: '续拍延长', upscale: '2× 视频超分' }
  return currentVideoSpec.value.modes.map((m) => ({ value: m, label: labelMap[m] || m }))
})

const maxVideoRefImages = computed(() => currentVideoSpec.value.max_reference_images ?? 10)
const maxVideoRefVideos = computed(() => currentVideoSpec.value.max_reference_videos ?? 0)
const maxVideoRefAudios = computed(() => currentVideoSpec.value.max_reference_audios ?? 0)
const maxTotalVideoRefs = computed(() => currentVideoSpec.value.max_total_references ?? 20)

const isVideoUpscaleMode = computed(() => (
  String(videoForm.model || '').trim() === '视频超分'
  || currentVideoSpec.value.modes[0] === 'upscale'
))

const isVideoEditOrExtend = computed(() => (
  (videoForm.task_mode === 'edit' || videoForm.task_mode === 'extend')
  && currentVideoSpec.value.modes.includes(videoForm.task_mode)
))

const isSeedanceEditOrExtend = computed(() => (
  isVideoEditOrExtend.value && !currentVideoSpec.value.allow_multimodal_in_edit
))

const totalVideoRefImages = computed(() => videoImageQueue.value.length)
const totalVideoRefVideos = computed(() => videoClipQueue.value.length)
const totalVideoRefAudios = computed(() => videoAudioQueue.value.length)
const totalVideoAllRefs = computed(() => (
  totalVideoRefImages.value + totalVideoRefVideos.value + totalVideoRefAudios.value
))

function formatVideoImgTag(oneBasedIdx: number): string {
  const low = String(videoForm.model || '').toLowerCase()
  if (low === 'minimax-h3') return `<Picture ${oneBasedIdx}>`
  if (low === 'muse-video') return `@Image${oneBasedIdx}`
  return `@图${oneBasedIdx}`
}

function formatVideoImgBadge(zeroBasedIdx: number): string {
  const low = String(videoForm.model || '').toLowerCase()
  if (low === 'minimax-h3') return `Pic ${zeroBasedIdx + 1}`
  if (low === 'kling-4.5' && zeroBasedIdx === 0) return '首帧'
  if (zeroBasedIdx === 0 && (videoLastFramePreview.value || (low === 'grok-imagine-video-1.5' && videoImageQueue.value.length === 1 && videoForm.grok_ref_mode !== 'reference'))) {
    return '首帧'
  }
  if (low === 'muse-video') return `@Image${zeroBasedIdx + 1}`
  return `@图${zeroBasedIdx + 1}`
}

function formatVideoClipTag(oneBasedIdx: number): string {
  const low = String(videoForm.model || '').toLowerCase()
  if (low === 'muse-video') return `@Video${oneBasedIdx}`
  if (low.startsWith('seedance2.6')) return `@video${oneBasedIdx}`
  return `@视频${oneBasedIdx}`
}

function formatVideoAudioTag(oneBasedIdx: number): string {
  const low = String(videoForm.model || '').toLowerCase()
  if (low === 'minimax-h3') return `<Audio ${oneBasedIdx}>`
  if (low === 'muse-video') return `@Audio${oneBasedIdx}`
  return `@音频${oneBasedIdx}`
}

function formatVideoAudioBadge(oneBasedIdx: number): string {
  const low = String(videoForm.model || '').toLowerCase()
  if (low === 'minimax-h3') return `Audio ${oneBasedIdx}`
  if (low === 'muse-video') return `@Audio${oneBasedIdx}`
  return `@音频${oneBasedIdx}`
}

const imageMentionItems = computed<MentionAssetItem[]>(() => (
  inputImages.value.map((img, idx) => ({
    key: img.id,
    modality: 'image',
    index: idx + 1,
    tag: `@图${idx + 1}`,
    shortBadge: `图${idx + 1}`,
    name: img.name || `参考图 ${idx + 1}`,
    previewUrl: img.previewUrl,
    roleHint: `第 ${idx + 1} 张上传`,
  }))
))

const videoMentionItems = computed<MentionAssetItem[]>(() => {
  if (isVideoUpscaleMode.value) return []
  if (isSeedanceEditOrExtend.value) {
    return videoClipQueue.value.slice(0, 1).map((clip) => ({
      key: clip.id,
      modality: 'video',
      index: 1,
      tag: formatVideoClipTag(1),
      shortBadge: '视频1',
      name: clip.name,
      previewUrl: clip.previewUrl,
      roleHint: videoForm.task_mode === 'extend' ? '续拍原视频' : '编辑原视频',
    }))
  }
  const list: MentionAssetItem[] = []
  videoImageQueue.value.forEach((vImg, idx) => {
    list.push({
      key: vImg.id,
      modality: 'image',
      index: idx + 1,
      tag: formatVideoImgTag(idx + 1),
      shortBadge: formatVideoImgBadge(idx),
      name: vImg.name,
      previewUrl: vImg.previewUrl,
      roleHint: idx === 0 && videoLastFramePreview.value ? '首帧起始图' : `第 ${idx + 1} 张图片`,
    })
  })
  videoClipQueue.value.forEach((clip, idx) => {
    list.push({
      key: clip.id,
      modality: 'video',
      index: idx + 1,
      tag: formatVideoClipTag(idx + 1),
      shortBadge: `视频${idx + 1}`,
      name: clip.name,
      previewUrl: clip.previewUrl,
      roleHint: clip.durationSeconds ? `${Math.round(clip.durationSeconds)}s 视频` : `第 ${idx + 1} 段视频`,
    })
  })
  videoAudioQueue.value.forEach((aud, idx) => {
    list.push({
      key: aud.id,
      modality: 'audio',
      index: idx + 1,
      tag: formatVideoAudioTag(idx + 1),
      shortBadge: formatVideoAudioBadge(idx + 1),
      name: aud.name,
      roleHint: `第 ${idx + 1} 段音频`,
    })
  })
  return list
})

const videoPromptRefTags = computed<string[]>(() => {
  const tags: string[] = []
  if (isVideoUpscaleMode.value) return tags
  if (isSeedanceEditOrExtend.value) {
    if (totalVideoRefVideos.value > 0) tags.push(formatVideoClipTag(1))
    return tags
  }
  for (let i = 1; i <= totalVideoRefImages.value; i += 1) tags.push(formatVideoImgTag(i))
  for (let i = 1; i <= totalVideoRefVideos.value; i += 1) tags.push(formatVideoClipTag(i))
  for (let i = 1; i <= totalVideoRefAudios.value; i += 1) tags.push(formatVideoAudioTag(i))
  return tags
})

function resolveModelConnection(explicitConnId: string, targetModel: string): ConnectionProfile | null {
  const ready = connections.value.filter((c) => c.key_configured)
  if (!ready.length) return null
  const lower = String(targetModel || '').trim().toLowerCase()
  const hasModel = (c: ConnectionProfile) => {
    const all = [...(c.all_models || []), ...(c.models || []), ...(c.video_models || []), ...(c.chat_models || [])]
    return !all.length || all.some((m) => m.toLowerCase() === lower)
  }
  if (explicitConnId) {
    const exact = ready.find((c) => c.id === explicitConnId)
    if (exact && (!lower || hasModel(exact))) return exact
  }
  const activeId = String(settingsStatus.active_connection_id || '')
  const active = ready.find((c) => c.id === activeId)
  if (active && !active.is_preset && (!lower || hasModel(active))) return active
  if (lower) {
    const personalHit = ready.find((c) => !c.is_preset && hasModel(c))
    if (personalHit) return personalHit
    const presetHit = ready.find((c) => c.is_preset && hasModel(c))
    if (presetHit) return presetHit
  }
  return active || ready[0] || null
}

const videoSubmitButtonText = computed<string>(() => {
  if (isVideoUpscaleMode.value) return '开始 2× 视频超分'
  if (videoForm.task_mode === 'extend') return '提交续拍延长'
  if (videoForm.task_mode === 'edit') return '提交视频编辑'
  return '生成视频'
})

const activeKlingDraftTaskId = computed<string>(() => {
  const j = videoJob.value as any
  if (!j || String(j.model || '').toLowerCase() !== 'kling-4.5') return ''
  const raw = String(
    j.draft_task_id
    || j.result?.draft_task_id
    || j.result?.videos?.[0]?.draft_task_id
    || (activeStageVideoAsset.value as any)?.draft_task_id
    || '',
  ).trim()
  return raw.startsWith('kd_') ? raw : ''
})

const activeStageVideoAsset = computed<Record<string, any> | null>(() => {
  const vidId = videoJob.value?.result?.videos?.[0]?.id
  if (vidId) {
    const match = boardVideoAssets.value.find((item) => String(item.id) === String(vidId))
    if (match) return match
  }
  const url = videoJob.value?.result?.videos?.[0]?.url
  if (url) {
    const byUrl = boardVideoAssets.value.find((item) => item.url === url)
    if (byUrl) return byUrl
  }
  return null
})

const isGrokSingleFirstFrame = computed(() => (
  String(videoForm.model || '').toLowerCase() === 'grok-imagine-video-1.5'
  && totalVideoRefImages.value === 1
  && !videoLastFrameFile.value
  && videoForm.grok_ref_mode !== 'reference'
))

const isImageOnPreset = computed<boolean>(() => {
  const conn = resolveModelConnection(form.connection_id, form.model)
  return Boolean(conn?.is_preset || String(form.connection_id || '').startsWith('preset-'))
})

const isVideoOnPreset = computed<boolean>(() => {
  const conn = resolveModelConnection(videoForm.connection_id, videoForm.model)
  return Boolean(conn?.is_preset || String(videoForm.connection_id || '').startsWith('preset-'))
})

const imageCountTabOptions = computed<TabOption<number>[]>(() => (
  (isImageOnPreset.value ? [1, 2] : [1, 2, 4, 8, 16]).map((n) => ({
    value: n,
    label: `${n} 张`,
  }))
))

const concurrencyModeOptions = computed<TabOption<string>[]>(() => (
  isImageOnPreset.value
    ? [{ value: '1', label: '1 串行 (预设限制)' }]
    : [
        { value: 'auto', label: '自动并发' },
        { value: '1', label: '1 串行' },
        { value: '2', label: '2 并发' },
        { value: '4', label: '4 并发' },
        { value: 'all', label: '全并发' },
      ]
))

function isJobUsingPreset(j: Job | null | undefined): boolean {
  if (!j) return false
  const cid = String(j.connection_id || '')
  if (cid.startsWith('preset-')) return true
  if (cid) {
    const conn = connections.value.find((c) => c.id === cid)
    if (conn) return Boolean(conn.is_preset)
  }
  return false
}

const runningImageJobs = computed<Job[]>(() => {
  const map = new Map<string, Job>()
  if (job.value && job.value.id && ['queued', 'running'].includes(String(job.value.status || ''))) {
    map.set(job.value.id, job.value)
  }
  for (const j of Object.values(agentJobsById)) {
    if (j && j.id && j.media_type !== 'video' && ['queued', 'running'].includes(String(j.status || ''))) {
      map.set(j.id, j)
    }
  }
  return [...map.values()].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
})

const runningVideoJobs = computed<Job[]>(() => {
  const map = new Map<string, Job>()
  if (videoJob.value && videoJob.value.id && ['queued', 'running'].includes(String(videoJob.value.status || ''))) {
    map.set(videoJob.value.id, videoJob.value)
  }
  for (const j of Object.values(agentJobsById)) {
    if (j && j.id && j.media_type === 'video' && ['queued', 'running'].includes(String(j.status || ''))) {
      map.set(j.id, j)
    }
  }
  return [...map.values()].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
})

const anyPresetJobRunning = computed<boolean>(() => (
  [...runningImageJobs.value, ...runningVideoJobs.value].some((j) => isJobUsingPreset(j))
))

const isImageJobRunning = computed(() => (
  Boolean(job.value && ['queued', 'running'].includes(String(job.value.status || '')))
))
const isImageBusy = computed(() => submitting.value || isImageJobRunning.value)
const isImageSubmitLocked = computed(() => (
  submitting.value || (isImageOnPreset.value && anyPresetJobRunning.value)
))

const isVideoJobRunning = computed(() => (
  Boolean(videoJob.value && ['queued', 'running'].includes(String(videoJob.value.status || '')))
))
const isVideoBusy = computed(() => videoSubmitting.value || isVideoJobRunning.value)
const isVideoSubmitLocked = computed(() => (
  videoSubmitting.value || (isVideoOnPreset.value && anyPresetJobRunning.value)
))

function focusRunningImageJob(target: Job) {
  job.value = agentJobsById[target.id] || target
  startedAt.value = Date.parse(job.value.started_at || job.value.created_at || '') || Date.now()
  elapsed.value = Math.max(0, Math.round((Date.now() - startedAt.value) / 1000))
}

function focusRunningVideoJob(target: Job) {
  videoJob.value = agentJobsById[target.id] || target
  videoStartedAt.value = Date.parse(videoJob.value.started_at || videoJob.value.created_at || '') || Date.now()
  videoElapsed.value = Math.max(0, Math.round((Date.now() - videoStartedAt.value) / 1000))
}

const canSubmitImage = computed<boolean>(() => {
  if (form.task === 'upscale') return inputImages.value.length >= 1
  return Boolean(
    form.prompt.trim()
    || inputImages.value.length
    || imageDocFile.value
    || imageVideoFile.value
    || String(form.youtube_url || '').trim(),
  )
})

const canSubmitVideo = computed(() => {
  if (isVideoUpscaleMode.value) {
    return totalVideoRefVideos.value === 1
  }
  if (isVideoEditOrExtend.value) {
    return Boolean(videoForm.prompt.trim()) && totalVideoRefVideos.value >= 1
  }
  return Boolean(videoForm.prompt.trim()) || isGrokSingleFirstFrame.value
})

const videoResolutionCapHint = computed(() => {
  const low = String(videoForm.model || '').toLowerCase()
  if (low === 'grok-imagine-video-1.5' && (videoLastFramePreview.value || totalVideoRefImages.value > 1 || (totalVideoRefImages.value === 1 && videoForm.grok_ref_mode === 'reference'))) {
    return '首尾帧/主体参考最高 720p'
  }
  if (currentVideoSpec.value.cap_ref_video_res_720p && (isVideoEditOrExtend.value || totalVideoRefVideos.value > 0) && currentVideoSpec.value.resolutions.some((r) => r === '1080p' || r === '4k')) {
    return '参考视频/编辑延长最高 720p'
  }
  return ''
})

const videoResolutionTabOptions = computed<TabOption<string>[]>(() => {
  const low = String(videoForm.model || '').toLowerCase()
  const grokNeeds720Max = low === 'grok-imagine-video-1.5' && (
    Boolean(videoLastFrameFile.value)
    || totalVideoRefImages.value > 1
    || (totalVideoRefImages.value === 1 && videoForm.grok_ref_mode === 'reference')
  )
  const seedanceNeeds720Max = Boolean(currentVideoSpec.value.cap_ref_video_res_720p) && (isVideoEditOrExtend.value || totalVideoRefVideos.value > 0)
  return currentVideoSpec.value.resolutions
    .filter((res) => !(grokNeeds720Max && res === '1080p') && !(seedanceNeeds720Max && (res === '1080p' || res === '4k')))
    .map((res) => ({
      value: res,
      label: low === 'kling-4.5'
        ? (res === '480p' ? '480p 样片' : (res === '1080p' ? '1080p 正片' : res))
        : res,
    }))
})

const videoSecondsTabOptions = computed<TabOption<number>[]>(() => {
  const base = availableVideoSeconds.value.map((sec) => ({ value: sec, label: `${sec}s` }))
  if (currentVideoSpec.value.supports_auto_seconds) {
    return [{ value: -1, label: '自动' }, ...base]
  }
  return base
})

const supportedQualities = computed(() => modelQualityOptions(form.model))
const qualitySelectOptions = computed<SelectOption[]>(() => (
  supportedQualities.value.map((q) => ({ value: q, label: q === 'auto' ? '自动' : q.toUpperCase() }))
))

const promptCategoryOptions = computed<SelectOption[]>(() => [
  { value: 'all', label: '全部分类' },
  ...categories.value.map((c) => ({ value: c, label: c })),
])

// Progressive Image Loading, Mobile VisualViewport Keyboard Engine & Balanced Masonry
const windowWidth = ref<number>(typeof window !== 'undefined' ? window.innerWidth : 1440)
const isMobileKeyboardOpen = ref<boolean>(false)
let mobileBaselineHeight = typeof window !== 'undefined' ? window.innerHeight : 844
let lastTrackedWidth = typeof window !== 'undefined' ? window.innerWidth : 1440
let lastMeasuredTabbarHeight = 58
let mobileLayoutKbdLatched = false
let mobileKbdSettleTimer: number | null = null

function isEditableTarget(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false
  if (el.isContentEditable) return true
  if (el.tagName === 'TEXTAREA') return !(el as HTMLTextAreaElement).readOnly && !(el as HTMLTextAreaElement).disabled
  if (el.tagName === 'INPUT') {
    const t = ((el as HTMLInputElement).type || 'text').toLowerCase()
    const nonText = ['button', 'checkbox', 'radio', 'range', 'file', 'submit', 'reset', 'color']
    return !nonText.includes(t) && !(el as HTMLInputElement).readOnly && !(el as HTMLInputElement).disabled
  }
  return false
}

function syncVisualViewport() {
  if (typeof window === 'undefined') return
  const w = window.innerWidth
  windowWidth.value = w
  const vv = window.visualViewport
  const vh = vv ? vv.height : window.innerHeight
  const vt = vv ? Math.max(0, vv.offsetTop) : 0
  const layoutH = Math.max(document.documentElement?.clientHeight || 0, window.innerHeight)

  if (iosTabbarEl.value && iosTabbarEl.value.offsetHeight > 0) {
    lastMeasuredTabbarHeight = iosTabbarEl.value.offsetHeight
  }

  if (Math.abs(w - lastTrackedWidth) > 48) {
    lastTrackedWidth = w
    mobileLayoutKbdLatched = false
    if (mobileKbdSettleTimer !== null) {
      window.clearTimeout(mobileKbdSettleTimer)
      mobileKbdSettleTimer = null
    }
    mobileBaselineHeight = Math.max(layoutH, vh)
  }

  const editableFocused = isEditableTarget(document.activeElement)
  const visualCover = Math.max(0, layoutH - (vt + vh))

  if (visualCover <= 4) {
    if (editableFocused && mobileBaselineHeight - (vt + vh) > 110) {
      mobileLayoutKbdLatched = true
    }
    if (mobileLayoutKbdLatched) {
      if (mobileBaselineHeight - (vt + vh) <= 16) {
        mobileLayoutKbdLatched = false
        if (mobileKbdSettleTimer !== null) {
          window.clearTimeout(mobileKbdSettleTimer)
          mobileKbdSettleTimer = null
        }
        mobileBaselineHeight = Math.max(layoutH, vh)
      } else if (!editableFocused) {
        if (mobileKbdSettleTimer !== null) window.clearTimeout(mobileKbdSettleTimer)
        mobileKbdSettleTimer = window.setTimeout(() => {
          mobileKbdSettleTimer = null
          if (!isEditableTarget(document.activeElement)) {
            const curVv = window.visualViewport
            const curVh = curVv ? curVv.height : window.innerHeight
            const curVt = curVv ? Math.max(0, curVv.offsetTop) : 0
            const curLayoutH = Math.max(document.documentElement?.clientHeight || 0, window.innerHeight)
            if (Math.max(0, curLayoutH - (curVt + curVh)) <= 4) {
              mobileLayoutKbdLatched = false
              mobileBaselineHeight = Math.max(curLayoutH, curVh)
              syncVisualViewport()
            }
          }
        }, 450)
      } else if (mobileKbdSettleTimer !== null) {
        window.clearTimeout(mobileKbdSettleTimer)
        mobileKbdSettleTimer = null
      }
    }
  } else if (mobileKbdSettleTimer !== null) {
    window.clearTimeout(mobileKbdSettleTimer)
    mobileKbdSettleTimer = null
  }

  if (!editableFocused && !mobileLayoutKbdLatched && visualCover <= 4) {
    mobileBaselineHeight = Math.max(layoutH, vh)
  } else if (layoutH > mobileBaselineHeight) {
    mobileBaselineHeight = layoutH
  }

  document.documentElement.style.setProperty('--ka-vvh', `${Math.round(vh)}px`)
  document.documentElement.style.setProperty('--ka-vvt', `${Math.round(vt)}px`)

  if (w <= 820) {
    const tabbarH = Math.max(54, lastMeasuredTabbarHeight)
    let kbdOpen = false
    let exposedTabbar = tabbarH
    if (mobileLayoutKbdLatched && visualCover <= 4) {
      const shrunkCover = Math.max(0, mobileBaselineHeight - (vt + vh))
      kbdOpen = shrunkCover > 16
      exposedTabbar = kbdOpen ? 0 : tabbarH
    } else {
      // Geometry-driven resizes-visual state: immune to URL-bar changes and stays true after blur until keyboard reaches tabbar
      kbdOpen = visualCover >= Math.max(48, tabbarH - 2)
      exposedTabbar = Math.max(0, Math.round(tabbarH - visualCover))
    }
    document.documentElement.style.setProperty('--ka-agent-bottom-pad', `${exposedTabbar}px`)

    const prevKbd = isMobileKeyboardOpen.value
    isMobileKeyboardOpen.value = kbdOpen

    if (activeView.value === 'agent' && !connectionOpen.value && !updaterOpen.value && !selectedImage.value) {
      if (kbdOpen && !prevKbd && isNearBottom()) {
        requestAnimationFrame(() => scrollAgentToBottom(false))
      }
    }
  } else {
    mobileLayoutKbdLatched = false
    isMobileKeyboardOpen.value = false
    document.documentElement.style.removeProperty('--ka-agent-bottom-pad')
  }
}

function onWindowResize() {
  syncVisualViewport()
}

function onGlobalFocusChange() {
  requestAnimationFrame(syncVisualViewport)
  window.setTimeout(syncVisualViewport, 120)
  window.setTimeout(syncVisualViewport, 320)
}
const loadedImgUrls = reactive(new Set<string>())
const brokenAssetIds = reactive(new Set<string>())
function isImgLoaded(url?: string): boolean {
  return !url || loadedImgUrls.has(url)
}
function markImgLoaded(url?: string) {
  if (url) loadedImgUrls.add(url)
}
function isImgBroken(img?: Record<string, any> | null): boolean {
  if (!img) return false
  if (img.expired_remote) return true
  if (!String(img.url || '').trim()) return true
  return brokenAssetIds.has(String(img.id || img.url))
}
function onBoardImgLoad(img: Record<string, any>) {
  markImgLoaded(img.url)
  if (img.thumb_url) markImgLoaded(img.thumb_url)
  brokenAssetIds.delete(String(img.id || img.url))
}
function onBoardImgError(img: Record<string, any>) {
  markImgLoaded(img.url)
  if (img.thumb_url) markImgLoaded(img.thumb_url)
  if (img?.id || img?.url) brokenAssetIds.add(String(img.id || img.url))
  if (runtimeMode.value === 'browser' && img?.id && !img.has_local_blob) {
    img.expired_remote = true
    void storageAction({ action: 'mark_expired', ids: [String(img.id)] })
      .then((d) => {
        if (d && typeof d === 'object') Object.assign(storageStatus, d)
      })
      .catch(() => {})
  }
}
const brokenBoardImageIds = computed(() => (
  folderFeedImageAssets.value
    .filter((item) => isImgBroken(item) && item.id)
    .map((item) => String(item.id))
))
const totalExpiredAssetCount = computed(() => {
  const ids = new Set<string>(brokenBoardImageIds.value)
  for (const it of [...boardAssets.value, ...galleryItems.value]) {
    if (isImgBroken(it) && it.id) ids.add(String(it.id))
  }
  return Math.max(ids.size, Number(storageStatus.expired_count || 0))
})
const cleaningExpiredBusy = ref(false)
async function cleanupBrokenBoardImages() {
  if (cleaningExpiredBusy.value) return
  const knownBrokenSet = new Set<string>(brokenBoardImageIds.value)
  for (const it of [...boardAssets.value, ...galleryItems.value]) {
    if (isImgBroken(it) && it.id) knownBrokenSet.add(String(it.id))
  }
  const ids = [...knownBrokenSet]
  if (!ids.length && !(runtimeMode.value === 'browser' && Number(storageStatus.expired_count || 0) > 0)) return
  cleaningExpiredBusy.value = true
  try {
    if (runtimeMode.value === 'browser') {
      const res = await storageAction({ action: 'cleanup_expired', extra_ids: ids })
      Object.assign(storageStatus, res)
      brokenAssetIds.clear()
      await Promise.all([loadBoardAssets(), loadJobHistory(true)])
      if (activeView.value === 'gallery') await resetGallery(1)
      const cleaned = Number(res?.cleaned_count || ids.length || 0)
      const rescued = Number(res?.rescued_count || 0)
      if (rescued > 0) {
        showToast('success', `已清理 ${cleaned} 条失效记录，并自动转存挽救 ${rescued} 件未过期作品至本地`)
      } else {
        showToast('success', `已全库清理 ${cleaned} 条过期失效记录`)
      }
      return
    }
    await api('/api/gallery/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', scope: 'ids', ids, exclude_ids: [] }),
    })
    ids.forEach((id) => brokenAssetIds.delete(id))
    await Promise.all([loadBoardAssets(), loadStorage(), loadJobHistory(true)])
    if (activeView.value === 'gallery') void resetGallery(galleryPage.value)
    showToast('success', `已清理 ${ids.length} 条过期失效记录`)
  } catch (error: any) {
    showToast('error', error?.message || '清理失败')
  } finally {
    cleaningExpiredBusy.value = false
  }
}

const dismissedFailureStorageKey = 'klong-studio-dismissed-failures-v1'
const dismissedFailureKeys = reactive(new Set<string>((() => {
  try {
    const arr = JSON.parse(window.sessionStorage.getItem(dismissedFailureStorageKey) || '[]')
    return Array.isArray(arr) ? arr.map(String) : []
  } catch {
    return []
  }
})()))
function persistDismissedFailures() {
  try {
    window.sessionStorage.setItem(dismissedFailureStorageKey, JSON.stringify([...dismissedFailureKeys].slice(-200)))
  } catch {}
}

type ParsedFriendlyError = {
  title: string
  summary: string
  hasExtraRaw: boolean
}

function parseFriendlyJobError(rawInput: unknown): ParsedFriendlyError {
  const raw = String(rawInput || '').trim()
  if (!raw) {
    return { title: '生成未完成', summary: '上游未返回有效结果，可点击重试或移除此卡片。', hasExtraRaw: false }
  }
  const stripped = raw
    .replace(/^Image\s+\d+\s+failed(?:\s+after\s+\d+\s+attempts)?:\s*/i, '')
    .trim()

  const assistantIdx = stripped.toLowerCase().indexOf('assistant text:')
  if (assistantIdx >= 0 || stripped.toLowerCase().includes('did not return a final image')) {
    const noteRaw = assistantIdx >= 0 ? stripped.slice(assistantIdx + 'assistant text:'.length) : stripped
    const cleanNote = noteRaw
      .replace(/upstream did not return a final image;?/gi, '')
      .replace(/\*\*/g, '')
      .replace(/`/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    return {
      title: '模型仅返回了文本说明，未输出图像',
      summary: cleanNote
        ? (cleanNote.length > 110 ? `${cleanNote.slice(0, 108)}…` : cleanNote)
        : '该模型当前将请求按文本对话回复，建议调整提示词为直接画面描述或重试一张。',
      hasExtraRaw: raw.length > 130,
    }
  }
  const low = stripped.toLowerCase()
  if (low.includes('remote end closed') || low.includes('connection') || low.includes('timed out') || low.includes('timeout') || low.includes('aborted')) {
    return {
      title: '网络连接中断或生成超时',
      summary: '长耗时渲染途中代理或上游连接断开，点击「补画此张」即可单独重跑。',
      hasExtraRaw: true,
    }
  }
  if (low.includes('429') || low.includes('rate limit') || low.includes('too many requests')) {
    return {
      title: '当前通道并发繁忙 (429)',
      summary: '上游节点瞬时请求较多，稍候片刻点击重试即可恢复。',
      hasExtraRaw: raw.length > 80,
    }
  }
  if (low.includes('401') || low.includes('403') || low.includes('quota') || low.includes('余额') || low.includes('令牌')) {
    return {
      title: '密钥权限受限或额度不足',
      summary: stripped.slice(0, 110),
      hasExtraRaw: stripped.length > 110,
    }
  }
  if (low.includes('invalid task protocol request')) {
    return {
      title: '多模态素材包解析超时或超出网关单次限制',
      summary: '上传的多张参考图或视频体积较大导致网关预处理超时，工作台现已自动切换二进制直传，若仍触发请适当压缩参考视频体积后重试。',
      hasExtraRaw: true,
    }
  }
  if (low.includes('multipart file exceeds') || low.includes('exceeds size limit') || low.includes('total uploaded media size exceeds')) {
    return {
      title: '参考素材体积超出网关单文件上限',
      summary: stripped.slice(0, 115),
      hasExtraRaw: stripped.length > 115,
    }
  }
  if (low.includes('safety') || low.includes('moderation') || low.includes('policy') || low.includes('content_filter') || stripped.includes('敏感') || stripped.includes('拦截')) {
    return {
      title: '触发内容安全策略拦截',
      summary: '提示词或参考图触发了上游安全审核，建议微调描述措辞后重试。',
      hasExtraRaw: true,
    }
  }
  const cleanMsg = stripped.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
  return {
    title: '生成未完成',
    summary: cleanMsg.length > 115 ? `${cleanMsg.slice(0, 112)}…` : cleanMsg,
    hasExtraRaw: raw.length > 120,
  }
}

const batchCardAspectNumber = computed<number>(() => {
  const j = job.value
  if (!j) return 1
  const firstImg = j.result?.images?.[0]
  if (firstImg?.width && firstImg?.height && firstImg.height > 0) return firstImg.width / firstImg.height
  const currentBatch = j.result?.current_batch
  const rawRatio = String(
    currentBatch?.submitted_aspect_ratio
    || currentBatch?.aspect_ratio
    || j.submitted_aspect_ratio
    || j.aspect_ratio
    || '',
  ).trim()
  if (/^\d+\s*:\s*\d+$/.test(rawRatio)) {
    const [w, h] = rawRatio.split(':').map((n) => Number(n.trim()))
    if (w > 0 && h > 0) return w / h
  }
  const rawSize = String(currentBatch?.size || j.size || '').trim()
  const m = rawSize.match(/^(\d+)\s*[xX×]\s*(\d+)$/)
  if (m) {
    const w = Number(m[1])
    const h = Number(m[2])
    if (w > 0 && h > 0) return w / h
  }
  return 1
})

const batchCardAspectCss = computed<string>(() => {
  const j = job.value
  if (!j) return '1 / 1'
  const firstImg = j.result?.images?.[0]
  if (firstImg?.width && firstImg?.height) return `${firstImg.width} / ${firstImg.height}`
  const currentBatch = j.result?.current_batch
  const rawRatio = String(
    currentBatch?.submitted_aspect_ratio
    || currentBatch?.aspect_ratio
    || j.submitted_aspect_ratio
    || j.aspect_ratio
    || '',
  ).trim()
  if (/^\d+\s*:\s*\d+$/.test(rawRatio)) {
    const [w, h] = rawRatio.split(':').map((n) => Number(n.trim()))
    if (w > 0 && h > 0) return `${w} / ${h}`
  }
  const rawSize = String(currentBatch?.size || j.size || '').trim()
  const m = rawSize.match(/^(\d+)\s*[xX×]\s*(\d+)$/)
  if (m) {
    const w = Number(m[1])
    const h = Number(m[2])
    if (w > 0 && h > 0) return `${w} / ${h}`
  }
  return '1 / 1'
})

const jobStageSizeLabel = computed<string>(() => {
  const j = job.value
  if (!j) return ''
  const currentBatch = j.result?.current_batch
  const ratio = String(currentBatch?.submitted_aspect_ratio || currentBatch?.aspect_ratio || j.submitted_aspect_ratio || j.aspect_ratio || '').trim()
  const tier = String(currentBatch?.submitted_image_size || currentBatch?.image_size || j.submitted_image_size || j.image_size || '').trim()
  const size = String(currentBatch?.size || j.size || '').trim()
  if (ratio && ratio !== 'auto' && tier && tier !== 'auto') return `${ratio} / ${tier}`
  if (size && size !== 'auto') return size
  if (ratio && ratio !== 'auto') return ratio
  return ''
})

const stageBatchImageCount = computed<number>(() => (
  Array.isArray(job.value?.result?.images) ? job.value.result.images.length : 0
))

const visibleBatchFailures = computed<Array<{ key: string; index: number; error: string }>>(() => {
  const j = job.value
  if (!j) return []
  const rawFailures = Array.isArray(j.result?.failures) ? j.result.failures : []
  const out: Array<{ key: string; index: number; error: string }> = []
  if (rawFailures.length) {
    rawFailures.forEach((f: any, idx: number) => {
      const slotIdx = Number(f?.index) || (stageBatchImageCount.value + idx + 1)
      const key = `${j.id}:${f?.batch_id || 'init'}:${slotIdx}:${idx}`
      if (!dismissedFailureKeys.has(key)) {
        out.push({ key, index: slotIdx, error: String(f?.error || j.error || '生成失败') })
      }
    })
  } else if (j.error && !['queued', 'running'].includes(j.status) && stageBatchImageCount.value === 0) {
    const key = `${j.id}:root:1:0`
    if (!dismissedFailureKeys.has(key)) {
      out.push({ key, index: 1, error: String(j.error) })
    }
  }
  return out
})

type StageBatchSlot = {
  key: string
  kind: 'image' | 'loading' | 'error'
  displayIndex: number
  image?: Record<string, any>
  failureKey?: string
  parsedError?: ParsedFriendlyError
}

const stageBatchSlots = computed<StageBatchSlot[]>(() => {
  const j = job.value
  if (!j) return []
  const imgs: Array<Record<string, any>> = Array.isArray(j.result?.images) ? j.result.images : []
  const isRunning = ['queued', 'running'].includes(String(j.status))
  const currentBatch = j.result?.current_batch
  const pendingCount = isRunning
    ? (currentBatch
        ? Math.max(0, (Number(currentBatch.count) || 1) - (Number(currentBatch.succeeded) || 0) - (Number(currentBatch.failed) || 0))
        : Math.max(0, (Number(j.count) || 1) - imgs.length - (Array.isArray(j.result?.failures) ? j.result.failures.length : 0)))
    : 0

  const slots: StageBatchSlot[] = []
  imgs.forEach((img, idx) => {
    slots.push({
      key: `img-${img.id || img.index || idx}`,
      kind: 'image',
      displayIndex: slots.length + 1,
      image: img,
    })
  })
  visibleBatchFailures.value.forEach((fail) => {
    slots.push({
      key: `err-${fail.key}`,
      kind: 'error',
      displayIndex: slots.length + 1,
      failureKey: fail.key,
      parsedError: parseFriendlyJobError(fail.error),
    })
  })
  for (let i = 0; i < pendingCount; i += 1) {
    slots.push({
      key: `load-${i}`,
      kind: 'loading',
      displayIndex: slots.length + 1,
    })
  }
  return slots
})

const batchGridClass = computed(() => {
  const n = stageBatchSlots.value.length
  if (n <= 1) return 'cols-1'
  if (n === 2) return 'cols-2'
  if (n === 3) return 'cols-3'
  if (n === 4) return 'cols-4'
  return 'cols-multi'
})

function distributeBalancedColumns<T>(items: T[], colCount: number, estimateRatio: (item: T) => number): T[][] {
  const safeCols = Math.max(1, colCount)
  if (safeCols === 1) return [items]
  const cols: T[][] = Array.from({ length: safeCols }, () => [])
  const heights = new Array<number>(safeCols).fill(0)
  for (const item of items) {
    let minIdx = 0
    for (let i = 1; i < safeCols; i += 1) {
      if (heights[i] < heights[minIdx] - 0.02) minIdx = i
    }
    cols[minIdx].push(item)
    heights[minIdx] += Math.max(0.45, Math.min(2.2, estimateRatio(item))) + 0.08
  }
  return cols
}

const boardColCount = computed(() => {
  const w = windowWidth.value
  if (w >= 1720) return 4
  if (w >= 1120) return 3
  if (w >= 640) return 2
  return 1
})

const promptColCount = computed(() => {
  const w = windowWidth.value
  if (w >= 1840) return 5
  if (w >= 1260) return 4
  if (w >= 860) return 3
  if (w >= 560) return 2
  return 1
})

const balancedBoardColumns = computed(() => (
  distributeBalancedColumns(folderFeedImageAssets.value, boardColCount.value, (img) => (
    (img.width && img.height && img.width > 0) ? (img.height / img.width) : 1
  ))
))

const balancedPromptColumns = computed(() => (
  distributeBalancedColumns(prompts.value, promptColCount.value, (it) => (
    it.preview ? 1.15 : 0.65
  ))
))

const galleryMediaTabOptions = computed<TabOption<'all' | 'image' | 'video' | 'starred'>[]>(() => [
  { value: 'all', label: `全部 (${storageStatus.image_count || 0})` },
  { value: 'image', label: `图像 (${storageStatus.photo_count ?? storageStatus.image_count ?? 0})` },
  { value: 'video', label: `视频 (${storageStatus.video_count ?? 0})` },
  { value: 'starred', label: '星标' },
])

function downloadHref(url: string) {
  return url ? (studioRuntime?.downloadUrl(url) || url) : ''
}

const rawVideoStageUrl = computed(() => (
  videoJob.value?.result?.videos?.[0]?.url || videoJob.value?.video_url || ''
))
const videoDownloadUrl = computed(() => downloadHref(rawVideoStageUrl.value))
const viewerDownloadUrl = computed(() => downloadHref(selectedImage.value?.url || ''))

function inferDownloadExtension(url: string, mimeType = ''): string {
  const mime = String(mimeType || '').toLowerCase()
  if (mime.includes('video/mp4')) return '.mp4'
  if (mime.includes('video/webm')) return '.webm'
  if (mime.includes('video/quicktime')) return '.mov'
  if (mime.includes('image/jpeg')) return '.jpg'
  if (mime.includes('image/webp')) return '.webp'
  if (mime.includes('image/gif')) return '.gif'
  if (mime.includes('image/svg')) return '.svg'
  if (mime.includes('image/png')) return '.png'
  const cleanPath = String(url || '').split('#')[0].split('?')[0]
  const match = cleanPath.match(/\.(png|jpe?g|webp|gif|svg|mp4|webm|mov)$/i)
  return match ? `.${match[1].toLowerCase()}` : '.png'
}

function normalizeDownloadFilename(suggestedName: string | undefined, url: string, mimeType = ''): string {
  const baseRaw = String(suggestedName || '')
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
  const fallbackStem = (() => {
    const seg = String(url || '').split('#')[0].split('?')[0].split('/').pop() || ''
    const cleaned = seg.replace(/[^A-Za-z0-9._-\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '')
    return cleaned || `klong-${Date.now()}`
  })()
  const candidate = baseRaw || fallbackStem
  if (/\.(png|jpe?g|webp|gif|svg|mp4|webm|mov|mp3|wav)$/i.test(candidate)) {
    return candidate
  }
  return `${candidate}${inferDownloadExtension(url, mimeType)}`
}

function triggerAnchorDownload(href: string, fileName: string, revokeAfterMs = 0) {
  const link = document.createElement('a')
  link.href = href
  link.download = fileName
  link.rel = 'noopener noreferrer'
  document.body.appendChild(link)
  link.click()
  if (revokeAfterMs > 0) {
    setTimeout(() => {
      link.remove()
      URL.revokeObjectURL(href)
    }, revokeAfterMs)
  } else {
    setTimeout(() => link.remove(), 1000)
  }
}

function tryCanvasImageBlob(url: string): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (/\.(mp4|webm|mov)(\?|$)/i.test(url)) {
      resolve(null)
      return
    }
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth || img.width
        canvas.height = img.naturalHeight || img.height
        const ctx = canvas.getContext('2d')
        if (!ctx || !canvas.width || !canvas.height) {
          resolve(null)
          return
        }
        ctx.drawImage(img, 0, 0)
        canvas.toBlob((blob) => resolve(blob || null), 'image/png')
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = url
  })
}

async function downloadMediaFile(rawUrl: string, suggestedName?: string) {
  const url = String(rawUrl || '').trim()
  if (!url) return
  const initialName = normalizeDownloadFilename(suggestedName, url)

  if (url.startsWith('blob:') || url.startsWith('data:')) {
    triggerAnchorDownload(url, initialName)
    return
  }

  let parsedOrigin = ''
  try {
    parsedOrigin = new URL(url, window.location.origin).origin
  } catch {
    parsedOrigin = ''
  }

  if (parsedOrigin && parsedOrigin === window.location.origin) {
    triggerAnchorDownload(downloadHref(url), initialName)
    return
  }

  if (runtimeMode.value === 'local' && /^https?:\/\//i.test(url)) {
    const proxyHref = `/api/download-remote?url=${encodeURIComponent(url)}&name=${encodeURIComponent(initialName)}`
    triggerAnchorDownload(proxyHref, initialName)
    return
  }

  try {
    const res = await fetch(url, { mode: 'cors', credentials: 'omit' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const blob = await res.blob()
    const finalName = normalizeDownloadFilename(suggestedName, url, blob.type)
    const blobUrl = URL.createObjectURL(blob)
    triggerAnchorDownload(blobUrl, finalName, 60_000)
    return
  } catch {
    const canvasBlob = await tryCanvasImageBlob(url)
    if (canvasBlob) {
      const finalName = normalizeDownloadFilename(suggestedName, url, 'image/png')
      const blobUrl = URL.createObjectURL(canvasBlob)
      triggerAnchorDownload(blobUrl, finalName, 60_000)
      return
    }
    window.open(url, '_blank', 'noopener,noreferrer')
    showToast('info', '该外部存储未开放跨域直下，已在新标签页打开原文件（不会离开当前工作台）')
  }
}

const copyingImageKey = ref('')
const copiedImageKey = ref('')
let copiedImageResetTimer: ReturnType<typeof setTimeout> | null = null

function isImageCopying(key: unknown): boolean {
  const clean = String(key || '').trim()
  return Boolean(clean) && copyingImageKey.value === clean
}

function isImageCopied(key: unknown): boolean {
  const clean = String(key || '').trim()
  return Boolean(clean) && copiedImageKey.value === clean
}

async function hasPngMagicSignature(blob: Blob): Promise<boolean> {
  if (!blob || blob.size < 8) return false
  const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer())
  const sig = [137, 80, 78, 71, 13, 10, 26, 10]
  return sig.every((byte, idx) => head[idx] === byte)
}

async function convertImageBlobToPng(blob: Blob): Promise<Blob> {
  if (!blob || !blob.size) throw new Error('图片内容为空')
  if (await hasPngMagicSignature(blob)) {
    return blob.type === 'image/png' ? blob : new Blob([blob], { type: 'image/png' })
  }
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob)
      try {
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const ctx = canvas.getContext('2d')
        if (ctx && canvas.width && canvas.height) {
          ctx.drawImage(bitmap, 0, 0)
          const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'))
          if (pngBlob && pngBlob.size) return pngBlob
        }
      } finally {
        bitmap.close()
      }
    } catch {
      // Fall through to HTMLImageElement decode path (e.g. SVG)
    }
  }
  const objectUrl = URL.createObjectURL(blob)
  try {
    const pngFromImg = await tryCanvasImageBlob(objectUrl)
    if (pngFromImg && pngFromImg.size) return pngFromImg
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
  throw new Error('当前图像格式无法转换为剪贴板 PNG')
}

async function resolveClipboardPngBlob(url: string): Promise<Blob> {
  if (url.startsWith('blob:') || url.startsWith('data:')) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`读取本地图像失败 (${res.status})`)
    return convertImageBlobToPng(await res.blob())
  }

  let parsedOrigin = ''
  try {
    parsedOrigin = new URL(url, window.location.origin).origin
  } catch {
    parsedOrigin = ''
  }

  if (parsedOrigin && parsedOrigin === window.location.origin) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`读取图像失败 (${res.status})`)
    return convertImageBlobToPng(await res.blob())
  }

  if (runtimeMode.value === 'local' && /^https?:\/\//i.test(url)) {
    const proxyHref = `/api/download-remote?url=${encodeURIComponent(url)}&name=clipboard.png`
    const res = await fetch(proxyHref)
    if (!res.ok) throw new Error(`拉取远程原图失败 (${res.status})`)
    return convertImageBlobToPng(await res.blob())
  }

  try {
    const res = await fetch(url, { mode: 'cors', credentials: 'omit' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await convertImageBlobToPng(await res.blob())
  } catch {
    const canvasBlob = await tryCanvasImageBlob(url)
    if (canvasBlob && canvasBlob.size) return canvasBlob
    throw new Error('该外部存储节点未开放跨域读取，请点击下载原文件')
  }
}

async function copyMediaImage(rawUrl: string, itemKey?: unknown) {
  const url = String(rawUrl || '').trim()
  if (!url) return
  const stateKey = String(itemKey || url).trim() || url
  if (copyingImageKey.value === stateKey) return

  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    showToast('warning', '当前环境不支持图片直写剪贴板（需 HTTPS 或 localhost 访问），请点击下载原文件')
    return
  }

  copyingImageKey.value = stateKey
  try {
    const pngPromise = resolveClipboardPngBlob(url)
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': pngPromise }),
      ])
    } catch (firstErr: any) {
      if (firstErr instanceof TypeError || /promise|blob|type/i.test(String(firstErr?.message || ''))) {
        const resolvedBlob = await pngPromise
        await navigator.clipboard.write([
          new ClipboardItem({ 'image/png': resolvedBlob }),
        ])
      } else {
        throw firstErr
      }
    }

    copiedImageKey.value = stateKey
    if (copiedImageResetTimer) clearTimeout(copiedImageResetTimer)
    copiedImageResetTimer = setTimeout(() => {
      if (copiedImageKey.value === stateKey) copiedImageKey.value = ''
    }, 2200)
    showToast('success', '已复制高清原图到剪贴板，可直接 Ctrl/Cmd+V 粘贴')
  } catch (err: any) {
    const msg = String(err?.message || '').trim()
    showToast('error', msg ? `复制图片失败：${msg}` : '复制图片失败，请点击下载原文件')
  } finally {
    if (copyingImageKey.value === stateKey) copyingImageKey.value = ''
  }
}

function ratioShapeStyle(ratio: string) {
  const [wRaw, hRaw] = ratio.split(':').map(Number)
  const w = wRaw || 1
  const h = hRaw || 1
  const maxSide = 15
  if (w >= h) {
    return { width: `${maxSide}px`, height: `${Math.max(5, Math.round((maxSide * h) / w))}px` }
  }
  return { width: `${Math.max(5, Math.round((maxSide * w) / h))}px`, height: `${maxSide}px` }
}

const isGeminiModel = computed(() => imageModelProtocol(form.model) === 'gemini')
const activeImageRatio = computed(() => {
  if (form.aspect_ratio && IMAGE_RATIOS.includes(form.aspect_ratio)) return form.aspect_ratio
  return imageSizePreset(form.size || 'auto').ratio
})
const showExtendedImageRatios = computed(() => (
  moreImageRatiosOpen.value || extendedImageRatios.value.includes(activeImageRatio.value as Exclude<ImageRatio, 'auto'>)
))
const activeImageResolution = computed(() => {
  if (form.image_size && IMAGE_RESOLUTIONS.includes(form.image_size)) return form.image_size
  return imageSizePreset(form.size || 'auto').resolution
})

function applyQuickRatio(ratio: ImageRatio) {
  if (ratio === 'auto') {
    form.size = ''
    form.aspect_ratio = ''
    form.image_size = ''
    return
  }
  const res: ImageResolution = activeImageResolution.value === 'auto' ? '1K' : activeImageResolution.value as ImageResolution
  const preset = IMAGE_SIZE_PRESETS.find((p) => p.ratio === ratio && p.resolution === res)
  form.aspect_ratio = ratio
  form.image_size = res
  form.size = preset && preset.value !== 'auto' ? preset.value : ''
}

function applyQuickResolution(resolution: ImageResolution) {
  if (resolution === 'auto') {
    form.size = ''
    form.aspect_ratio = ''
    form.image_size = ''
    return
  }
  const ratio: ImageRatio = activeImageRatio.value === 'auto' ? '1:1' : activeImageRatio.value as ImageRatio
  const preset = IMAGE_SIZE_PRESETS.find((p) => p.ratio === ratio && p.resolution === resolution)
  form.aspect_ratio = ratio
  form.image_size = resolution
  form.size = preset && preset.value !== 'auto' ? preset.value : ''
}

const selectedSizeLabel = computed(() => {
  const ratio = activeImageRatio.value
  const res = activeImageResolution.value
  if (ratio === 'auto' || res === 'auto') return imageSizeLabel(form.size || 'auto')
  if (isGeminiModel.value) {
    const px = geminiImageSizePixels(ratio as ImageRatio, res as ImageResolution)
    return px || `${ratio} / ${res}`
  }
  return form.size || `${ratio} / ${res}`
})

const readyConnections = computed(() => connections.value.filter((c) => c.key_configured))

const allModels = computed(() => Array.from(new Set([
  ...(settingsStatus.keyring?.image_models || []),
  ...readyConnections.value.flatMap((c) => c.models || []),
  ...(hasAnyReadyKey.value && form.model ? [form.model] : []),
].filter((m) => Boolean(m) && !(String(m).toLowerCase().startsWith('gpt-') && !String(m).toLowerCase().startsWith('gpt-image-'))))))

const allVideoModels = computed(() => Array.from(new Set([
  ...(settingsStatus.keyring?.video_models || []),
  ...readyConnections.value.flatMap((c) => c.video_models || []),
  ...(hasAnyReadyKey.value && videoForm.model ? [videoForm.model] : []),
].filter(Boolean))))

const allAgentModels = computed(() => {
  const list = Array.from(new Set([
    ...(settingsStatus.keyring?.chat_models || []),
    ...readyConnections.value.flatMap((c) => c.chat_models || []),
    ...(hasAnyReadyKey.value && agentModel.value ? [agentModel.value] : []),
  ].filter(Boolean)))
  return list.sort((a, b) => {
    const aNoTool = a.toLowerCase() === 'gpt-6' || String(getCatalogModel(a)?.description || '').includes('不支持工具')
    const bNoTool = b.toLowerCase() === 'gpt-6' || String(getCatalogModel(b)?.description || '').includes('不支持工具')
    return Number(aNoTool) - Number(bNoTool)
  })
})

const SCOPED_MODEL_SEP = '::'

function encodeScopedModel(connectionId: string, model: string): string {
  return connectionId && model ? `${connectionId}${SCOPED_MODEL_SEP}${model}` : model
}

function decodeScopedModel(raw: string | number): { connectionId: string; model: string } {
  const str = String(raw || '').trim()
  const idx = str.indexOf(SCOPED_MODEL_SEP)
  if (idx > 0) {
    return {
      connectionId: str.slice(0, idx),
      model: str.slice(idx + SCOPED_MODEL_SEP.length),
    }
  }
  return { connectionId: '', model: str }
}

function connectionGroupLabel(conn: ConnectionProfile): string {
  const rawName = String(conn.name || '').trim()
  if (rawName && !['默认连接', '默认密钥', '新连接', '未命名连接'].includes(rawName)) {
    return rawName
  }
  return conn.detected_groups?.[0] || rawName || '默认分组'
}

function resolveScopedModelValue(connectionId: string, model: string, options: SelectOption[]): string {
  if (!model) return ''
  if (connectionId) {
    const exact = encodeScopedModel(connectionId, model)
    if (options.some((o) => String(o.value) === exact)) return exact
  }
  const activeId = settingsStatus.active_connection_id || ''
  if (activeId) {
    const activeExact = encodeScopedModel(activeId, model)
    if (options.some((o) => String(o.value) === activeExact)) return activeExact
  }
  const firstMatch = options.find((o) => o.label === model || String(o.value) === model)
  if (firstMatch) return String(firstMatch.value)
  return encodeScopedModel(connectionId, model)
}

function buildGroupedModelOptions(kind: 'image' | 'video' | 'chat'): SelectOption[] {
  const items: SelectOption[] = []
  for (const conn of readyConnections.value) {
    const groupLabel = connectionGroupLabel(conn)
    let models: string[] = []
    if (kind === 'image') {
      models = (conn.models || []).filter((m) => (
        Boolean(m) && !(String(m).toLowerCase().startsWith('gpt-') && !String(m).toLowerCase().startsWith('gpt-image-'))
      ))
    } else if (kind === 'video') {
      models = (conn.video_models || []).filter(Boolean)
    } else {
      models = [...(conn.chat_models || []).filter(Boolean)].sort((a, b) => {
        const aNoTool = a.toLowerCase() === 'gpt-6' || String(getCatalogModel(a)?.description || '').includes('不支持工具')
        const bNoTool = b.toLowerCase() === 'gpt-6' || String(getCatalogModel(b)?.description || '').includes('不支持工具')
        return Number(aNoTool) - Number(bNoTool)
      })
    }
    const seenInConn = new Set<string>()
    for (const m of models) {
      if (seenInConn.has(m)) continue
      seenInConn.add(m)
      items.push({
        value: encodeScopedModel(conn.id, m),
        label: m,
        group: groupLabel,
        groupId: conn.id,
      })
    }
  }
  return items
}

const imageModelSelectOptions = computed(() => buildGroupedModelOptions('image'))
const videoModelSelectOptions = computed(() => buildGroupedModelOptions('video'))
const agentModelSelectOptions = computed(() => buildGroupedModelOptions('chat'))

const agentEngineSelectOptions = computed<SelectOption[]>(() => (
  agentRuntimes.value.map((rt) => ({
    value: rt.id,
    label: rt.id === 'agy' ? 'Antigravity' : rt.name,
    badge: rt.badge || (rt.id === 'api' ? '内置联网' : (rt.available ? '已就绪' : '待连接')),
    sublabel: rt.id === 'api'
      ? '联网搜索 / 读网页 / 词库 / 生图视频'
      : (rt.available
        ? '本机已就绪 / 支持切换模型与思考档位'
        : '点击复制 AI 自动配置文案或一键安装'),
  }))
))

const localCliRuntimes = computed<AgentRuntimeInfo[]>(() => (
  agentRuntimes.value.filter((r) => r.id !== 'api')
))

const activeCliRuntime = computed<AgentRuntimeInfo | null>(() => (
  agentRuntimes.value.find((r) => r.id === agentEngine.value) || null
))

const cliModelSelectOptions = computed<SelectOption[]>(() => {
  const rt = activeCliRuntime.value
  const models = rt?.models || []
  const opts: SelectOption[] = models.map((m) => ({
    value: m.id,
    label: m.label || m.id,
    badge: m.id === rt?.default_model ? '默认' : undefined,
  }))
  if (cliAgentModel.value && !opts.some((o) => String(o.value) === cliAgentModel.value)) {
    opts.unshift({
      value: cliAgentModel.value,
      label: cliAgentModel.value,
      badge: '自定义',
    })
  }
  return opts
})

const EFFORT_META: Record<string, { label: string; compact: string; short: string; sublabel: string }> = {
  auto: { label: '思考: 自动', compact: '自动', short: '', sublabel: '跟随模型默认推理策略' },
  low: { label: '思考: 低', compact: '低', short: '思考: 低', sublabel: '轻量快速推理' },
  medium: { label: '思考: 中', compact: '中', short: '思考: 中', sublabel: '均衡思考深度' },
  high: { label: '思考: 高', compact: '高', short: '思考: 高', sublabel: '深度逻辑推理' },
  xhigh: { label: '思考: 超高', compact: '超高', short: '思考: 超高', sublabel: '高强度复杂推理' },
  max: { label: '思考: 极致', compact: '极致', short: '思考: 极致', sublabel: '最大推理预算' },
  ultra: { label: '思考: Ultra', compact: 'Ultra', short: '思考: Ultra', sublabel: '旗舰满血深度思考' },
}

const agentComposerPlaceholder = computed(() => (
  windowWidth.value <= 820
    ? '描述画面创意，或上传图片/视频提问…'
    : '输入 / 呼出快捷指令，粘贴或上传图片/视频（识图识视频），或直接描述画面与镜头意图…'
))

const reasoningEffortSelectOptions = computed<SelectOption[]>(() => {
  const isCompact = windowWidth.value <= 820
  let keys: string[] = ['auto', 'low', 'medium', 'high', 'xhigh']
  if (agentEngine.value !== 'api') {
    const rt = activeCliRuntime.value
    const curModelObj = (rt?.models || []).find((m) => m.id === cliAgentModel.value)
    const modelEfforts = curModelObj?.efforts?.length
      ? curModelObj.efforts
      : (agentEngine.value === 'codex' ? ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] : ['low', 'medium', 'high', 'max'])
    keys = ['auto', ...modelEfforts.filter((k) => k !== 'auto')]
  }
  return keys.map((k) => {
    const meta = EFFORT_META[k] || { label: `思考: ${k}`, compact: k, short: `思考: ${k}`, sublabel: '' }
    return {
      value: k,
      label: isCompact ? meta.compact : meta.label,
      badge: k === 'auto' ? undefined : k,
    }
  })
})

const agentSetupTabOptions = computed<TabOption<AgentSetupTabId>[]>(() => [
  { value: 'all', label: '全部一键配齐', icon: 'lucide:layers' },
  { value: 'agy', label: 'Antigravity', dot: Boolean(agentRuntimes.value.find((r) => r.id === 'agy')?.available) },
  { value: 'codex', label: 'Codex', dot: Boolean(agentRuntimes.value.find((r) => r.id === 'codex')?.available) },
  { value: 'claude', label: 'Claude Code', dot: Boolean(agentRuntimes.value.find((r) => r.id === 'claude')?.available) },
])

const selectedSetupRuntime = computed<AgentRuntimeInfo | null>(() => {
  if (agentSetupTab.value === 'all') return null
  return agentRuntimes.value.find((r) => r.id === agentSetupTab.value) || null
})

const currentSetupPromptText = computed(() => {
  const tab = agentSetupTab.value
  if (agentSetupPrompts[tab]) return agentSetupPrompts[tab]
  if (tab !== 'all') {
    const rt = agentRuntimes.value.find((r) => r.id === tab)
    if (rt?.ai_setup_prompt) return rt.ai_setup_prompt
  }
  const apiRt = agentRuntimes.value.find((r) => r.id === 'api')
  return apiRt?.ai_setup_prompt || '请帮我在本机配置 Antigravity / Codex / Claude Code 命令行桥接器，并将小恐龙工作台 klong-image Skill 挂载到全局技能目录。'
})

function agentDisplayName(engineRaw?: string): string {
  const id = String(engineRaw || 'api').toLowerCase()
  if (id === 'codex') return 'Codex'
  if (id === 'claude') return 'Claude Code'
  if (id === 'agy') return 'Antigravity'
  return '小恐龙 Agent'
}

function cleanMsgModelLabel(rawModel?: string): string {
  const m = String(rawModel || '').trim()
  if (!m || m === 'native' || m === 'default') return ''
  const low = m.toLowerCase()
  if (low.includes('codex-cli') || low.includes('claude-code') || m.includes('内置')) return ''
  return m
}

function formatEffortShort(effortRaw?: string): string {
  const k = String(effortRaw || '').trim().toLowerCase()
  if (!k || k === 'auto' || k === 'default') return ''
  return EFFORT_META[k]?.short || `思考: ${k}`
}

function syncCliModelAndEffort(engineId: AgentEngineId) {
  if (engineId === 'api') {
    agentReasoningEffort.value = effortByEngine.api || 'auto'
    return
  }
  const rt = agentRuntimes.value.find((r) => r.id === engineId)
  const models = rt?.models || []
  const savedModel = cliModelByEngine[engineId] || ''
  const validSaved = savedModel && (!models.length || models.some((m) => m.id === savedModel)) ? savedModel : ''
  if (savedModel && !validSaved) {
    delete cliModelByEngine[engineId]
    try { window.localStorage.setItem(cliModelsStorageKey, JSON.stringify(cliModelByEngine)) } catch {}
  }
  const nextModel = validSaved || rt?.default_model || models[0]?.id || ''
  cliAgentModel.value = nextModel

  const matchedModel = models.find((m) => m.id === nextModel)
  const allowedEfforts = matchedModel?.efforts?.length
    ? matchedModel.efforts
    : (engineId === 'codex' ? ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] : ['low', 'medium', 'high', 'xhigh', 'max'])
  const savedEffort = effortByEngine[engineId] || ''
  if (savedEffort && (savedEffort === 'auto' || allowedEfforts.includes(savedEffort))) {
    agentReasoningEffort.value = savedEffort
  } else {
    const defEf = String(rt?.default_effort || matchedModel?.default_effort || 'auto').toLowerCase()
    agentReasoningEffort.value = (defEf === 'auto' || allowedEfforts.includes(defEf)) ? defEf : 'auto'
  }
}

function onPickCliAgentModel(nextModelRaw: string) {
  const m = String(nextModelRaw || '').trim()
  if (!m) return
  cliAgentModel.value = m
  if (agentEngine.value !== 'api') {
    cliModelByEngine[agentEngine.value] = m
    try { window.localStorage.setItem(cliModelsStorageKey, JSON.stringify(cliModelByEngine)) } catch {}
    const rt = activeCliRuntime.value
    const matched = (rt?.models || []).find((item) => item.id === m)
    if (matched?.efforts?.length && agentReasoningEffort.value !== 'auto' && !matched.efforts.includes(agentReasoningEffort.value)) {
      const fallbackEf = matched.default_effort && matched.efforts.includes(matched.default_effort)
        ? matched.default_effort
        : matched.efforts[matched.efforts.length - 1]
      agentReasoningEffort.value = fallbackEf || 'auto'
    }
  }
}

function onPickReasoningEffort(nextEffortRaw: string) {
  const ef = String(nextEffortRaw || 'auto').trim().toLowerCase() || 'auto'
  agentReasoningEffort.value = ef
  effortByEngine[agentEngine.value] = ef
  try { window.localStorage.setItem(agentEffortStorageKey, JSON.stringify(effortByEngine)) } catch {}
}

function openAgentSetupModal(tab: AgentSetupTabId | string = 'all') {
  const normTab: AgentSetupTabId = (['all', 'agy', 'codex', 'claude'].includes(tab) ? tab : 'all') as AgentSetupTabId
  agentSetupTab.value = normTab
  copiedSetupPrompt.value = false
  if (normTab !== 'all') {
    const rt = agentRuntimes.value.find((r) => r.id === normTab)
    cliCustomPathDraft.value = String(rt?.custom_path || '')
  } else {
    cliCustomPathDraft.value = ''
  }
  openSettings('agents')
}

function onSwitchAgentSetupTab(nextTab: AgentSetupTabId) {
  agentSetupTab.value = nextTab
  copiedSetupPrompt.value = false
  if (nextTab !== 'all') {
    const rt = agentRuntimes.value.find((r) => r.id === nextTab)
    cliCustomPathDraft.value = String(rt?.custom_path || '')
  }
}

async function copyAiSetupPrompt() {
  const text = currentSetupPromptText.value
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    copiedSetupPrompt.value = true
    showToast('success', '已复制配置指令！直接粘贴发给 AI 对话框即可自动配好')
    setTimeout(() => {
      copiedSetupPrompt.value = false
    }, 2400)
  } catch {
    showToast('error', '复制失败，请手动选中文本复制')
  }
}

function openCliEngineSetup(engineId: string) {
  openAgentSetupModal(engineId)
}

function onPickAgentEngine(nextId: string) {
  const normalized = (['api', 'codex', 'claude', 'agy'].includes(nextId) ? nextId : 'api') as AgentEngineId
  if (normalized === 'api') {
    agentEngine.value = 'api'
    syncCliModelAndEffort('api')
    try { window.localStorage.setItem(agentEngineStorageKey, 'api') } catch {}
    return
  }
  const rt = agentRuntimes.value.find((r) => r.id === normalized)
  if (!rt || !rt.available) {
    openAgentSetupModal(normalized)
    return
  }
  agentEngine.value = normalized
  syncCliModelAndEffort(normalized)
  try { window.localStorage.setItem(agentEngineStorageKey, normalized) } catch {}
  showToast('info', `已切换至 ${agentDisplayName(normalized)}${cliAgentModel.value ? ` (${cliAgentModel.value})` : ''}`)
}

async function refreshAllCliRuntimes() {
  if (probingCliRuntimes.value) return
  try {
    probingCliRuntimes.value = true
    const data = await api('/api/agent/runtimes?refresh=1')
    if (Array.isArray(data?.runtimes)) {
      agentRuntimes.value = data.runtimes
      if (data.setup_prompts && typeof data.setup_prompts === 'object') {
        Object.assign(agentSetupPrompts, data.setup_prompts)
      }
      syncCliModelAndEffort(agentEngine.value)
      const readyNames = agentRuntimes.value.filter((r) => r.id !== 'api' && r.available).map((r) => agentDisplayName(String(r.id)))
      showToast('success', readyNames.length ? `检测完成，已就绪：${readyNames.join(' / ')}` : '检测完成，暂未发现新增 CLI')
    }
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    probingCliRuntimes.value = false
  }
}

async function saveAndDetectCliEngine() {
  const target = selectedSetupRuntime.value
  if (!target || probingCliRuntimes.value) return
  try {
    probingCliRuntimes.value = true
    const data = await api('/api/agent/runtimes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [target.id]: cliCustomPathDraft.value.trim() }),
    })
    if (Array.isArray(data?.runtimes)) {
      agentRuntimes.value = data.runtimes
      if (data.setup_prompts && typeof data.setup_prompts === 'object') {
        Object.assign(agentSetupPrompts, data.setup_prompts)
      }
      const refreshed = agentRuntimes.value.find((r) => r.id === target.id) || null
      if (refreshed?.available) {
        agentEngine.value = refreshed.id as AgentEngineId
        syncCliModelAndEffort(agentEngine.value)
        try { window.localStorage.setItem(agentEngineStorageKey, refreshed.id) } catch {}
        closeConnection()
        showToast('success', `已连接 ${agentDisplayName(String(refreshed.id))}`)
      } else {
        showToast('warning', `暂未检测到可用的 ${agentDisplayName(String(target.id))} 命令行桥接器`)
      }
    }
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    probingCliRuntimes.value = false
  }
}

async function installAndConnectCliEngine() {
  const target = selectedSetupRuntime.value
  if (!target || installingCliRuntime.value) return
  try {
    installingCliRuntime.value = true
    const data = await api('/api/agent/runtimes/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: target.id }),
    })
    if (Array.isArray(data?.runtimes)) {
      agentRuntimes.value = data.runtimes
      if (data.setup_prompts && typeof data.setup_prompts === 'object') {
        Object.assign(agentSetupPrompts, data.setup_prompts)
      }
      const refreshed = agentRuntimes.value.find((r) => r.id === target.id) || null
      if (refreshed?.available) {
        agentEngine.value = refreshed.id as AgentEngineId
        syncCliModelAndEffort(agentEngine.value)
        try { window.localStorage.setItem(agentEngineStorageKey, refreshed.id) } catch {}
        closeConnection()
        showToast('success', `已自动安装并连接 ${agentDisplayName(String(refreshed.id))}`)
      } else {
        showToast('warning', `${agentDisplayName(String(target.id))} 安装完成但尚未在 PATH 中就绪，请点击重新检测`)
      }
    }
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    installingCliRuntime.value = false
  }
}

function onPickScopedImageModel(raw: string | number) {
  const { connectionId, model } = decodeScopedModel(raw)
  if (connectionId) form.connection_id = connectionId
  form.model = model
  normalizeModel()
}

function onPickScopedVideoModel(raw: string | number) {
  const { connectionId, model } = decodeScopedModel(raw)
  if (connectionId) videoForm.connection_id = connectionId
  videoForm.model = model
  normalizeVideoModel()
}

function onPickScopedAgentModel(raw: string | number) {
  const { connectionId, model } = decodeScopedModel(raw)
  if (connectionId) agentConnectionId.value = connectionId
  agentModel.value = model
}

const hasFilters = computed(() => Boolean(filters.keyword.trim() || filters.source !== 'all' || filters.category !== 'all'))
const galleryActionBusy = computed(() => galleryMutationBusy.value || galleryArchiveBusy.value)
const gallerySelectionCount = computed(() => gallerySelectedIds.size)
const galleryPageSelected = computed(() => galleryItems.value.length > 0 && galleryItems.value.every((i) => gallerySelectedIds.has(i.id)))

const inspectorEntries = computed<InspectorEntry[]>(() => {
  const msgs = activeAgentSession.value?.messages
  if (!Array.isArray(msgs) || !msgs.length) return []
  const list: InspectorEntry[] = []
  let latestUserPrompt = ''
  for (const m of msgs) {
    if (m.role === 'user') {
      latestUserPrompt = String(m.content || '').trim()
      continue
    }
    const calls = Array.isArray(m.tool_calls) ? m.tool_calls : []
    const jobs = Array.isArray(m.jobs) ? m.jobs : []
    if (calls.length) {
      let jobCursor = 0
      calls.forEach((tc: Record<string, any>, idx: number) => {
        const outJobId = tc?.output?.job_id || ''
        let matchedJob = outJobId ? jobs.find((j: any) => j.id === outJobId) : null
        if (!matchedJob && (tc?.name === 'generate_image' || tc?.name === 'generate_video') && jobs[jobCursor]) {
          matchedJob = jobs[jobCursor]
          jobCursor += 1
        }
        list.push({
          key: `${m.id}-tc-${idx}`,
          callId: String(tc?.id || ''),
          msgId: String(m.id || ''),
          userPrompt: latestUserPrompt,
          agentModel: String(m.model || activeAgentSession.value?.model || ''),
          thinkingSeconds: Number(m.thinking_seconds || 0),
          toolName: String(tc?.name || 'tool'),
          toolStatus: String(tc?.status || (tc?.output?.error ? 'error' : 'done')),
          toolArgs: tc?.arguments || {},
          toolOutput: tc?.output || null,
          jobRef: matchedJob || null,
        })
      })
    } else if (jobs.length) {
      jobs.forEach((jref: Record<string, any>, idx: number) => {
        list.push({
          key: `${m.id}-job-${idx}`,
          callId: String(jref.id || ''),
          msgId: String(m.id || ''),
          userPrompt: latestUserPrompt,
          agentModel: String(m.model || activeAgentSession.value?.model || ''),
          thinkingSeconds: Number(m.thinking_seconds || 0),
          toolName: jref.media_type === 'video' ? 'generate_video' : 'generate_image',
          toolStatus: 'done',
          toolArgs: {
            prompt: jref.prompt,
            model: jref.model,
            ...(jref.aspect_ratio ? { aspect_ratio: jref.aspect_ratio } : {}),
            ...(jref.resolution ? { resolution: jref.resolution } : {}),
            ...(jref.count ? { count: jref.count } : {}),
            ...(Array.isArray(jref.reference_asset_ids) ? { reference_asset_ids: jref.reference_asset_ids } : {}),
          },
          toolOutput: {
            ok: true,
            job_id: jref.id,
            model: jref.model,
            ...(Array.isArray(jref.reference_asset_ids) ? { reference_asset_ids: jref.reference_asset_ids } : {}),
            ...(jref.reference_count ? { reference_count: jref.reference_count } : {}),
          },
          jobRef: jref,
        })
      })
    }
  }
  return list
})

const hasRunningInspectorJob = computed(() => (
  inspectorEntries.value.some((e) => {
    if (e.toolStatus === 'awaiting_approval') return true
    const jid = e.jobRef?.id || e.toolOutput?.job_id || ''
    const j = jid ? agentJobsById[jid] : null
    return e.toolStatus === 'running' || ['queued', 'running'].includes(String(j?.status || ''))
  })
))

watch(
  () => [activeAgentSession.value?.id || '', inspectorEntries.value.length] as const,
  ([newSid, newLen], [oldSid, oldLen]) => {
    if (!newLen) {
      agentInspectorOpen.value = false
      agentInspectorIndex.value = 0
      return
    }
    if (newSid !== oldSid) {
      agentInspectorIndex.value = newLen - 1
      agentInspectorOpen.value = true
    } else if (newLen > (oldLen || 0)) {
      agentInspectorIndex.value = newLen - 1
      agentInspectorOpen.value = true
    } else if (agentInspectorIndex.value >= newLen) {
      agentInspectorIndex.value = newLen - 1
    }
  },
)

function focusInspectorTool(msgId: string, toolIdx: number) {
  const key = `${msgId}-tc-${toolIdx}`
  const found = inspectorEntries.value.findIndex((e) => e.key === key)
  if (found >= 0) agentInspectorIndex.value = found
  agentInspectorOpen.value = true
}

function resolveEntryReferenceAssets(
  liveJob: Record<string, any> | null | undefined,
  jref: Record<string, any> | null | undefined,
  toolArgs: Record<string, any> | null | undefined,
  toolOutput: Record<string, any> | null | undefined,
): Array<{ id?: string; name: string; url: string; remote_url?: string }> {
  if (Array.isArray(liveJob?.references) && liveJob!.references.length) {
    return liveJob!.references
      .map((r: any, idx: number) => ({
        id: String(r?.id || ''),
        name: String(r?.name || `参考图 ${idx + 1}`),
        url: String(r?.url || r?.remote_url || ''),
        remote_url: String(r?.remote_url || ''),
      }))
      .filter((r: any) => Boolean(r.url))
  }
  const rawIds = (
    (Array.isArray(toolOutput?.reference_asset_ids) && toolOutput!.reference_asset_ids.length ? toolOutput!.reference_asset_ids : null)
    || (Array.isArray(jref?.reference_asset_ids) && jref!.reference_asset_ids.length ? jref!.reference_asset_ids : null)
    || (Array.isArray(toolArgs?.reference_asset_ids) ? toolArgs!.reference_asset_ids : [])
  ) as any[]
  const items: Array<{ id?: string; name: string; url: string; remote_url?: string }> = []
  for (const rawId of rawIds) {
    const aid = String(rawId || '').trim()
    if (!aid) continue
    const asset = assetById(aid)
    const url = String(asset?.url || asset?.remote_url || '')
    if (url) {
      items.push({
        id: aid,
        name: String(asset?.name || aid),
        url,
        remote_url: String(asset?.remote_url || ''),
      })
    }
  }
  if (Array.isArray(toolArgs?.reference_images)) {
    for (const rawUrl of toolArgs!.reference_images) {
      const u = String(rawUrl || '').trim()
      if (u) items.push({ name: '参考链接图片', url: u, remote_url: u })
    }
  }
  return items
}

async function hydrateWorkbenchReferencesFromAgent(
  mediaType: 'image' | 'video',
  refs: Array<{ id?: string; name: string; url: string; remote_url?: string }>,
) {
  if (!refs.length) return
  if (mediaType === 'video') {
    clearVideoImageQueue()
    videoImageQueue.value = refs.slice(0, 9).map((r, idx) => (
      r.id
        ? {
            id: `vgal-${r.id}-${Date.now()}-${idx}`,
            sourceKind: 'asset' as const,
            name: String(r.name || `参考图 ${idx + 1}`),
            previewUrl: r.url,
            assetId: r.id,
            remoteUrl: String(r.remote_url || ''),
          }
        : {
            id: `vurl-${Date.now()}-${idx}`,
            sourceKind: 'url' as const,
            name: String(r.name || `参考图 ${idx + 1}`),
            previewUrl: r.url,
            remoteUrl: String(r.remote_url || r.url),
          }
    ))
    enforceVideoResolutionCaps()
    return
  }
  clearInputImages()
  for (let i = 0; i < refs.length; i += 1) {
    await sendAssetToImage(refs[i], { append: i > 0, syncPrompt: false, keepPicker: false })
  }
}

function openInspectorInWorkbench(entry: InspectorEntry) {
  const promptText = String(entry.jobRef?.prompt || entry.toolArgs?.prompt || '').trim()
  const jid = String(entry.jobRef?.id || entry.toolOutput?.job_id || '')
  const liveJob = jid ? agentJobsById[jid] : null
  const refs = resolveEntryReferenceAssets(liveJob, entry.jobRef, entry.toolArgs, entry.toolOutput)
  if (entry.toolName === 'generate_video') {
    mobileVideoPane.value = 'controls'
    videoForm.prompt = promptText
    void hydrateWorkbenchReferencesFromAgent('video', refs)
    void switchView('video')
  } else {
    mobileImagePane.value = 'controls'
    form.prompt = promptText
    const rawRatio = String(liveJob?.aspect_ratio || entry.jobRef?.aspect_ratio || entry.toolArgs?.aspect_ratio || '')
    if (IMAGE_RATIOS.includes(rawRatio as ImageRatio)) {
      applyQuickRatio(rawRatio as ImageRatio)
    }
    void hydrateWorkbenchReferencesFromAgent('image', refs)
    void switchView('create')
  }
}

function primeVideoThumb(event: Event) {
  const el = event.target as HTMLVideoElement | null
  if (el && el.paused && el.currentTime < 0.1 && Number.isFinite(el.duration) && el.duration > 0.2) {
    try { el.currentTime = 0.2 } catch {}
  }
}

function extractJobProgressPercent(targetJob: Record<string, any> | null | undefined): number {
  const raw = targetJob?.progress
  if (!Array.isArray(raw)) return 0
  for (let i = raw.length - 1; i >= 0; i -= 1) {
    const line = String(raw[i] || '')
    if (line.startsWith('[downloading]')) return 98
    const match = line.match(/progress=(\d+(?:\.\d+)?)%/)
    if (match) {
      const pct = Math.round(Number(match[1]))
      if (Number.isFinite(pct) && pct >= 0) return Math.min(99, pct)
    }
  }
  return 0
}

function syncReplacedSessionJobInMemory(oldJobId: string, created: Job) {
  if (!oldJobId || !activeAgentSession.value?.messages) return
  for (const m of activeAgentSession.value.messages) {
    if (Array.isArray(m.jobs)) {
      for (const jref of m.jobs) {
        if (jref?.id === oldJobId) {
          jref.id = created.id
          jref.model = created.model
        }
      }
    }
    if (Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        if (tc?.output?.job_id === oldJobId) {
          tc.output.job_id = created.id
          tc.output.model = created.model
          tc.output.status = created.status
        }
      }
    }
  }
}

async function resumeFailedAgentVideoJob(jref: Record<string, any>, failedJob: Record<string, any>) {
  const oldJobId = String(failedJob?.id || jref?.id || '')
  const resumeTaskId = String(failedJob?.remote_task_id || '').trim()
  const promptText = String(failedJob?.prompt || jref?.prompt || '').trim()
  const isVideo = failedJob?.media_type === 'video' || jref?.media_type === 'video'
  if (!oldJobId || !resumeTaskId || (!promptText && isVideo) || rerunningInspectorJob.value) return
  try {
    rerunningInspectorJob.value = true
    let created: Job
    if (isVideo) {
      const targetModel = String(failedJob?.model || jref?.model || videoForm.model || allVideoModels.value[0] || 'seedance2.5')
      const spec = videoModelSpec(targetModel)
      const rawRatio = String(failedJob?.aspect_ratio || '')
      const ratio = spec.ratios.includes(rawRatio) ? rawRatio : (spec.ratios[0] || '16:9')
      const rawRes = String(failedJob?.resolution || '')
      const res = spec.resolutions.includes(rawRes) ? rawRes : (spec.resolutions.includes('720p') ? '720p' : spec.resolutions[0])
      const sec = Number(failedJob?.seconds) === -1 && spec.supports_auto_seconds
        ? -1
        : Math.max(spec.min_seconds, Math.min(spec.max_seconds, Number(failedJob?.seconds || spec.default_seconds)))
      created = await api('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          media_type: 'video',
          ...(failedJob?.connection_id ? { connection_id: failedJob.connection_id } : {}),
          model: targetModel,
          prompt: promptText,
          aspect_ratio: ratio,
          resolution: res,
          seconds: sec,
          resume_task_id: resumeTaskId,
          filename: 'agent-video',
          ...(activeAgentSession.value?.id ? { session_id: activeAgentSession.value.id, replace_job_id: oldJobId } : {}),
        }),
      })
    } else {
      const targetModel = String(failedJob?.model || jref?.model || form.model || allModels.value[0] || 'gpt-image-1')
      created = await api('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          media_type: 'image',
          ...(failedJob?.connection_id ? { connection_id: failedJob.connection_id } : {}),
          model: targetModel,
          prompt: promptText,
          aspect_ratio: failedJob?.aspect_ratio || '1:1',
          image_size: failedJob?.image_size || '1K',
          size: failedJob?.size || '1024x1024',
          resume_task_id: resumeTaskId,
          filename: 'agent-image',
          ...(activeAgentSession.value?.id ? { session_id: activeAgentSession.value.id, replace_job_id: oldJobId } : {}),
        }),
      })
    }
    agentJobsById[created.id] = created
    syncReplacedSessionJobInMemory(oldJobId, created)
    upsertJobHistory(created)
    startPollingJob(created.id)
    showToast('success', '已连接异步任务续取结果（免重复扣费）')
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    rerunningInspectorJob.value = false
  }
}

async function rerunInspectorEntry(entry: InspectorEntry) {
  const existingJobId = String(entry.jobRef?.id || entry.toolOutput?.job_id || '')
  const prevJob = existingJobId ? agentJobsById[existingJobId] : null
  const promptText = String(prevJob?.prompt || entry.jobRef?.prompt || entry.toolArgs?.prompt || '').trim()
  if (!promptText || rerunningInspectorJob.value) return
  try {
    rerunningInspectorJob.value = true
    let created: Job
    let resumed = false
    if (entry.toolName === 'generate_video') {
      const resumeTaskId = prevJob?.status === 'failed' && prevJob?.remote_task_id
        ? String(prevJob.remote_task_id).trim()
        : ''
      resumed = Boolean(resumeTaskId)
      const targetModel = String(
        prevJob?.model
        || entry.toolOutput?.model
        || entry.toolArgs?.model
        || videoForm.model
        || allVideoModels.value[0]
        || 'seedance2.5',
      )
      const spec = videoModelSpec(targetModel)
      const rawRatio = String(prevJob?.aspect_ratio || entry.toolOutput?.aspect_ratio || entry.toolArgs?.aspect_ratio || '')
      const ratio = spec.ratios.includes(rawRatio) ? rawRatio : (spec.ratios[0] || '16:9')
      const rawRes = String(prevJob?.resolution || entry.toolOutput?.resolution || entry.toolArgs?.resolution || '')
      const res = spec.resolutions.includes(rawRes) ? rawRes : (spec.resolutions.includes('720p') ? '720p' : spec.resolutions[0])
      const sec = Math.max(
        spec.min_seconds,
        Math.min(spec.max_seconds, Number(prevJob?.seconds || entry.toolOutput?.seconds || entry.toolArgs?.seconds || spec.default_seconds)),
      )
      const targetConnId = String(
        prevJob?.connection_id
        || entry.toolOutput?.connection_id
        || entry.toolArgs?.connection_id
        || videoForm.connection_id
        || '',
      )
      const vidRefAssetIds = (
        (Array.isArray(prevJob?.reference_ids) && prevJob.reference_ids.length ? prevJob.reference_ids : null)
        || (Array.isArray(prevJob?.references) && prevJob.references.length
          ? prevJob.references.map((r: any) => String(r?.id || '')).filter(Boolean)
          : null)
        || (Array.isArray(entry.jobRef?.reference_asset_ids) && entry.jobRef.reference_asset_ids.length ? entry.jobRef.reference_asset_ids : null)
        || (Array.isArray(entry.toolOutput?.reference_asset_ids) && entry.toolOutput.reference_asset_ids.length ? entry.toolOutput.reference_asset_ids : null)
        || (Array.isArray(entry.toolArgs?.reference_asset_ids) ? entry.toolArgs.reference_asset_ids : [])
      ) as string[]
      const vidRefImageUrls = Array.isArray(entry.toolArgs?.reference_images) ? entry.toolArgs.reference_images : []
      const vidRefVideoAssetIds = Array.isArray(entry.toolArgs?.reference_video_asset_ids) ? entry.toolArgs.reference_video_asset_ids : []
      const vidRefVideoUrls = Array.isArray(entry.toolArgs?.reference_videos) ? entry.toolArgs.reference_videos : []
      created = await api('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          media_type: 'video',
          project_id: 'default',
          model: targetModel,
          ...(targetConnId ? { connection_id: targetConnId } : {}),
          prompt: promptText,
          aspect_ratio: ratio,
          resolution: res,
          seconds: sec,
          filename: 'agent-video',
          ...(!resumeTaskId && vidRefAssetIds.length ? { reference_asset_ids: vidRefAssetIds } : {}),
          ...(!resumeTaskId && vidRefImageUrls.length ? { reference_images: vidRefImageUrls } : {}),
          ...(!resumeTaskId && vidRefVideoAssetIds.length ? { reference_video_asset_ids: vidRefVideoAssetIds } : {}),
          ...(!resumeTaskId && vidRefVideoUrls.length ? { reference_videos: vidRefVideoUrls } : {}),
          ...(resumeTaskId ? { resume_task_id: resumeTaskId } : {}),
          ...(activeAgentSession.value?.id && existingJobId
            ? { session_id: activeAgentSession.value.id, replace_job_id: existingJobId }
            : {}),
        }),
      })
    } else {
      const targetModel = String(
        prevJob?.model
        || entry.toolOutput?.model
        || entry.toolArgs?.model
        || form.model
        || allModels.value[0]
        || 'gpt-image-1',
      )
      const resumeImgTaskId = prevJob?.status === 'failed' && prevJob?.remote_task_id && prevJob?.model === targetModel
        ? String(prevJob.remote_task_id).trim()
        : ''
      resumed = Boolean(resumeImgTaskId)
      const targetConnId = String(
        prevJob?.connection_id
        || entry.toolOutput?.connection_id
        || entry.toolArgs?.connection_id
        || form.connection_id
        || '',
      )
      const refAssetIds = (
        (Array.isArray(prevJob?.reference_ids) && prevJob.reference_ids.length ? prevJob.reference_ids : null)
        || (Array.isArray(prevJob?.references) && prevJob.references.length
          ? prevJob.references.map((r: any) => String(r?.id || '')).filter(Boolean)
          : null)
        || (Array.isArray(entry.jobRef?.reference_asset_ids) && entry.jobRef.reference_asset_ids.length ? entry.jobRef.reference_asset_ids : null)
        || (Array.isArray(entry.toolOutput?.reference_asset_ids) && entry.toolOutput.reference_asset_ids.length ? entry.toolOutput.reference_asset_ids : null)
        || (Array.isArray(entry.toolArgs?.reference_asset_ids) ? entry.toolArgs.reference_asset_ids : [])
      ) as string[]
      const refImageUrls = Array.isArray(entry.toolArgs?.reference_images) ? entry.toolArgs.reference_images : []
      const rawRatio = String(
        prevJob?.aspect_ratio
        || entry.jobRef?.aspect_ratio
        || entry.toolOutput?.aspect_ratio
        || entry.toolArgs?.aspect_ratio
        || '1:1',
      )
      const targetRatio: ImageRatio = IMAGE_RATIOS.includes(rawRatio as ImageRatio) && rawRatio !== 'auto'
        ? (rawRatio as ImageRatio)
        : '1:1'
      const rawTier = String(
        prevJob?.image_size
        || entry.jobRef?.resolution
        || entry.toolOutput?.resolution
        || entry.toolArgs?.resolution
        || '1K',
      ).toUpperCase()
      const targetTier: ImageResolution = (['512', '1K', '2K', '3K', '4K', '8K'].includes(rawTier) ? rawTier : '1K') as ImageResolution
      const computedSize = String(prevJob?.size || imageSizeFor(targetRatio, targetTier).value || '1024x1024')
      const outFmt = String(
        prevJob?.output_format
        || entry.jobRef?.output_format
        || entry.toolOutput?.output_format
        || entry.toolArgs?.output_format
        || '',
      ).toLowerCase()
      created = await api('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          media_type: 'image',
          project_id: 'default',
          model: targetModel,
          ...(targetConnId ? { connection_id: targetConnId } : {}),
          prompt: promptText,
          aspect_ratio: targetRatio,
          image_size: targetTier,
          size: computedSize,
          ...(outFmt && outFmt !== 'auto' ? { output_format: outFmt } : {}),
          ...(!resumeImgTaskId && refAssetIds.length ? { reference_asset_ids: refAssetIds } : {}),
          ...(!resumeImgTaskId && refImageUrls.length ? { reference_images: refImageUrls } : {}),
          ...(resumeImgTaskId ? { resume_task_id: resumeImgTaskId } : {}),
          count: Math.max(1, Number(prevJob?.count || entry.toolArgs?.count || 1)),
          concurrency: 1,
          filename: 'agent-image',
          ...(activeAgentSession.value?.id && existingJobId
            ? { session_id: activeAgentSession.value.id, replace_job_id: existingJobId }
            : {}),
        }),
      })
    }
    agentJobsById[created.id] = created
    if (existingJobId) syncReplacedSessionJobInMemory(existingJobId, created)
    if (entry.jobRef) {
      entry.jobRef.id = created.id
      entry.jobRef.model = created.model
    }
    if (entry.toolOutput) {
      entry.toolOutput.job_id = created.id
      entry.toolOutput.model = created.model
      entry.toolOutput.status = created.status
    }
    upsertJobHistory(created)
    startPollingJob(created.id)
    showToast('success', resumed ? '已连接云端任务续取成片（免重复扣费）' : `已使用 ${created.model} 重新提交任务`)
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    rerunningInspectorJob.value = false
  }
}

// Agent Helpers (Sidebar, Thinking, Markdown Prose, Tool Badges)
function toggleAgentSidebar() {
  agentSidebarOpen.value = !agentSidebarOpen.value
  try { window.localStorage.setItem(sidebarStorageKey, agentSidebarOpen.value ? '1' : '0') } catch {}
}

function isThinkExpanded(msg: Record<string, any>) {
  if (msg.id in thinkExpandedMap) return thinkExpandedMap[msg.id]
  return msg.status === 'streaming' && !msg.thinking_done
}

function toggleThink(msg: Record<string, any>) {
  if (!msg.thinking) return
  thinkExpandedMap[msg.id] = !isThinkExpanded(msg)
}

function toggleAgentApprovalMode() {
  agentApprovalMode.value = agentApprovalMode.value === 'manual' ? 'auto' : 'manual'
  try { window.localStorage.setItem(approvalStorageKey, agentApprovalMode.value) } catch {}
  showToast('info', agentApprovalMode.value === 'auto' ? '已切换为自动执行工具（免询问）' : '已切换为手动审批（执行前可选模型与参数）')
}

async function handleApproveToolCall(payload: { callId: string; decision: 'approve' | 'reject'; arguments: Record<string, any>; switchToAuto: boolean }) {
  const sid = activeAgentSession.value?.id
  if (!sid || approvingToolCall.value) return
  try {
    approvingToolCall.value = true
    if (payload.switchToAuto) {
      agentApprovalMode.value = 'auto'
      try { window.localStorage.setItem(approvalStorageKey, 'auto') } catch {}
    }
    const sess = await api(`/api/agent/sessions/${sid}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        call_id: payload.callId,
        decision: payload.decision,
        arguments: payload.arguments,
        auto_approve: payload.switchToAuto || agentApprovalMode.value === 'auto',
      }),
    })
    activeAgentSession.value = sess
    for (const msg of sess.messages || []) {
      for (const jref of msg.jobs || []) {
        if (jref.id) void refreshAgentJobCard(jref.id)
      }
    }
    if (sess.status === 'running') {
      sendingAgent.value = true
      void subscribeToAgentSession(sid)
    } else {
      sendingAgent.value = false
      await Promise.all([loadAgentSessions(), loadJobHistory(true), loadBoardAssets()])
    }
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    approvingToolCall.value = false
  }
}

function formatToolCallSummary(tc: Record<string, any>) {
  const name = String(tc?.name || '')
  const args = tc?.arguments || {}
  const st = String(tc?.status || '')
  if (name === 'web_search') {
    const q = String(args?.query || '').trim().slice(0, 22)
    const cnt = Number(tc?.output?.count ?? tc?.output?.results?.length ?? 0)
    if (st === 'running') return q ? `正在联网搜索「${q}」…` : '正在实时联网搜索…'
    if (st === 'error') return `联网搜索异常`
    return q ? `已联网搜索「${q}」${cnt ? ` (${cnt} 条)` : ''}` : `已完成联网搜索${cnt ? ` (${cnt} 条)` : ''}`
  }
  if (name === 'fetch_webpage') {
    const u = String(tc?.output?.title || args?.url || '').trim().slice(0, 24)
    if (st === 'running') return `正在读取网页正文…`
    if (st === 'error') return `网页读取失败`
    return u ? `已读取网页：${u}` : '已读取网页正文'
  }
  if (name === 'search_prompt_library') {
    const kw = String(args?.keyword || '').trim().slice(0, 18)
    const cnt = Number(tc?.output?.count ?? tc?.output?.prompts?.length ?? 0)
    if (st === 'running') return `正在检索词库模板…`
    return kw ? `已检索词库「${kw}」(${cnt} 条)` : `已检索内置词库 (${cnt} 条)`
  }
  const label = name === 'generate_image'
    ? '生图工具'
    : name === 'generate_video'
      ? '视频生成工具'
      : name === 'list_studio_assets'
        ? '作品检索工具'
        : name === 'command_execution' || name === 'Bash' || name === 'run_command'
          ? '终端命令'
          : (name || '工作台工具')
  const refCnt = (name === 'generate_image' || name === 'generate_video')
    ? Number(
        tc?.output?.reference_count
        || (
          (Array.isArray(args?.reference_asset_ids) ? args.reference_asset_ids.length : 0)
          + (Array.isArray(args?.reference_images) ? args.reference_images.length : 0)
          + (Array.isArray(args?.reference_video_asset_ids) ? args.reference_video_asset_ids.length : 0)
          + (Array.isArray(args?.reference_videos) ? args.reference_videos.length : 0)
        ),
      )
    : 0
  if (st === 'awaiting_approval') return refCnt > 0 ? `待确认${label}模型与参数 (${refCnt}图参考)` : `待确认${label}模型与参数`
  if (st === 'rejected') return `已取消${label}调用`
  if (st === 'running') return refCnt > 0 ? `正在调用${label} (${refCnt}图参考)…` : `正在调用${label}…`
  if (st === 'error') return `${label}异常：${tc?.output?.error || '调用未成功'}`
  const fmt = String(args?.output_format || tc?.output?.output_format || '').toUpperCase()
  const targetModel = tc?.output?.model || args?.model || ''
  const suffix = [targetModel, refCnt > 0 ? `${refCnt}图参考` : '', fmt && fmt !== 'AUTO' ? fmt : ''].filter(Boolean).join(' / ')
  return suffix ? `已调用${label} (${suffix})` : `已调用${label}`
}

async function onProseClick(event: MouseEvent) {
  const target = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('.ka-md-copy-btn')
  if (!target) return
  const encoded = target.getAttribute('data-copy-code') || ''
  if (!encoded) return
  try {
    await navigator.clipboard.writeText(decodeURIComponent(encoded))
    const prev = target.textContent
    target.textContent = '已复制'
    setTimeout(() => {
      if (target.textContent === '已复制') target.textContent = prev || '复制'
    }, 1600)
  } catch {}
}

function assetById(id: string) {
  return uploadedAgentAssets[id] || boardAssets.value.find((a) => a.id === id)
}

function retryFailedAgentJob(jref: Record<string, any>) {
  const liveJob = jref?.id ? agentJobsById[jref.id] : null
  const refs = resolveEntryReferenceAssets(liveJob, jref, null, null)
  if (jref.media_type === 'video') {
    videoForm.prompt = String(jref.prompt || '')
    void hydrateWorkbenchReferencesFromAgent('video', refs)
    void switchView('video')
  } else {
    form.prompt = String(jref.prompt || '')
    void hydrateWorkbenchReferencesFromAgent('image', refs)
    void switchView('create')
  }
}

// Runtime
async function getRuntime() {
  if (studioRuntime) return studioRuntime
  runtimePromise ||= createStudioRuntime(token)
  studioRuntime = await runtimePromise
  runtimeMode.value = studioRuntime.mode
  isBridgedLocal.value = Boolean(studioRuntime.bridged)
  bridgeUrl.value = studioRuntime.bridgeUrl || ''
  return studioRuntime
}

async function reloadActiveRuntime() {
  stopAgentStreamClient()
  studioRuntime?.dispose()
  studioRuntime = null
  runtimePromise = null
  showDelayedSessionsSkeleton.value = false
  await getRuntime()
  await Promise.all([
    loadAgentSessions(),
    loadSettings(),
    loadJobHistory(true),
    loadBoardAssets(),
    refreshAllCliRuntimes(),
  ])
  initialStageLoaded.value = true
  void loadCatalog().then(() => syncSelectedModels())
  void loadStorage()
}

async function connectLocalBridge() {
  if (connectingBridge.value) return
  try {
    connectingBridge.value = true
    const verified = await verifyAndSaveLocalBridge(bridgeUrlDraft.value, bridgeTokenDraft.value)
    bridgeUrlDraft.value = verified.url
    await reloadActiveRuntime()
    showToast('success', `已连接本机 Agent 服务 (${verified.url})`)
  } catch (error: any) {
    showToast('error', error?.message || '连接本机失败')
  } finally {
    connectingBridge.value = false
  }
}

async function disconnectLocalBridge() {
  clearSavedLocalBridge()
  bridgeTokenDraft.value = ''
  if (agentEngine.value !== 'api') {
    agentEngine.value = 'api'
  }
  await reloadActiveRuntime()
  showToast('info', '已断开本机桥接，恢复浏览器隔离模式')
}

function openUpdaterModal() {
  updaterOpen.value = true
  if (!updateStatus.checked && !updateStatus.checking) {
    void checkForUpdates(false)
  }
}

async function api(path: string, options: RequestInit = {}) {
  return (await getRuntime()).request(path, options)
}

function syncSelectedModels() {
  if (!hasAnyReadyKey.value) {
    agentModel.value = ''
    agentConnectionId.value = ''
    form.model = ''
    form.connection_id = ''
    videoForm.model = ''
    videoForm.connection_id = ''
    return
  }

  const imgOpts = imageModelSelectOptions.value
  if (imgOpts.length) {
    const exactHit = form.model && imgOpts.find((o) => (
      (form.connection_id && String(o.value) === encodeScopedModel(form.connection_id, form.model))
      || (!form.connection_id && o.label === form.model)
    ))
    if (exactHit) {
      form.connection_id = exactHit.groupId || form.connection_id
      form.model = exactHit.label
    } else {
      const picked = imgOpts[0]
      form.connection_id = picked.groupId || ''
      form.model = picked.label
      normalizeModel()
    }
  } else {
    form.model = ''
  }

  const vidOpts = videoModelSelectOptions.value
  if (vidOpts.length) {
    const exactVid = videoForm.model && vidOpts.find((o) => (
      (videoForm.connection_id && String(o.value) === encodeScopedModel(videoForm.connection_id, videoForm.model))
      || (!videoForm.connection_id && o.label === videoForm.model)
    ))
    if (exactVid) {
      videoForm.connection_id = exactVid.groupId || videoForm.connection_id
      videoForm.model = exactVid.label
    } else {
      const nonUpscale = vidOpts.find((o) => videoModelSpec(o.label).modes[0] !== 'upscale')
      const pickedVid = nonUpscale || vidOpts[0]
      videoForm.connection_id = pickedVid.groupId || ''
      videoForm.model = pickedVid.label
      normalizeVideoModel()
    }
  } else {
    videoForm.model = ''
  }

  const chatOpts = agentModelSelectOptions.value
  if (chatOpts.length) {
    const exactChat = agentModel.value && chatOpts.find((o) => (
      (agentConnectionId.value && String(o.value) === encodeScopedModel(agentConnectionId.value, agentModel.value))
      || (!agentConnectionId.value && o.label === agentModel.value)
    ))
    if (exactChat) {
      agentConnectionId.value = exactChat.groupId || agentConnectionId.value
      agentModel.value = exactChat.label
    } else {
      const toolCapable = chatOpts.filter((o) => o.label.toLowerCase() !== 'gpt-6' && !String(getCatalogModel(o.label)?.description || '').includes('不支持工具'))
      const pickedChat = toolCapable[0] || chatOpts[0]
      agentConnectionId.value = pickedChat.groupId || ''
      agentModel.value = pickedChat.label
    }
  } else {
    agentModel.value = ''
  }
}

async function loadSettings() {
  try {
    const data = await api('/api/settings')
    applySettings(data)
  } catch (error: any) {
    showToast('error', error.message)
  }
}

async function syncSavedConnectionsInBackground() {
  if (!connections.value.some((c) => c.key_configured && !c.readonly)) return
  try {
    const synced = await api('/api/connections/sync-all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    if (synced?.connections) {
      applySettings(synced)
    }
  } catch {}
}

async function loadStorage() {
  try {
    const data = await api('/api/storage')
    Object.assign(storageStatus, data)
    storageDraftPath.value = storageStatus.output_dir
  } catch {}
}

async function loadCatalog() {
  try {
    const cat = await api('/api/catalog')
    const list: CatalogModelEntry[] = Array.isArray(cat.models) ? cat.models : []
    catalogModels.value = list
    updateDynamicModelCatalog(list)
  } catch {}
}

async function toggleStarAsset(asset: Record<string, any>) {
  const id = String(asset?.id || '').trim()
  if (!id) return
  const nextStar = !asset.starred
  asset.starred = nextStar
  for (const list of [boardAssets.value, allMediaAssets.value, galleryItems.value]) {
    const hit = list.find((x) => String(x.id) === id)
    if (hit) hit.starred = nextStar
  }
  try {
    await api('/api/gallery/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'star', scope: 'ids', ids: [id], starred: nextStar }),
    })
    showToast('info', nextStar ? '已加入星标常用' : '已取消星标')
  } catch (error: any) {
    showToast('error', error.message)
    void loadBoardAssets()
  }
}

async function loadBoardAssets() {
  try {
    const globalPage = await api('/api/gallery?offset=0&limit=72&sort=created_desc&media_type=all&project_id=all')
    const items: GalleryItem[] = Array.isArray(globalPage?.items) ? globalPage.items : []
    boardAssets.value = items
    allMediaAssets.value = items
  } catch {}
}

// Settings
function openSettings(tab: SettingsTab = 'connections') {
  settingsSection.value = tab
  if (settingsStatus.active_connection_id) selectConnectionEditor(settingsStatus.active_connection_id)
  else startNewConnection()
  connectionOpen.value = true
}

function closeConnection() {
  connectionOpen.value = false
}

function fillConnectionForm(connection: ConnectionProfile | null) {
  connectionForm.name = connection?.name || ''
  connectionForm.base_url = connection?.base_url || ''
  connectionForm.api_key = ''
  connectionForm.default_model = connection?.default_model || 'gpt-image-1'
  connectionForm.image_protocol = connection?.image_protocol || 'auto'
  connectionForm.chat_protocol = connection?.chat_protocol || 'auto'
  connectionForm.video_protocol = connection?.video_protocol || 'auto'
  testedModels.value = []
  testedVideoModels.value = []
  testedChatModels.value = []
  testedAllModels.value = []
  testedDetectedGroups.value = []
}

function selectConnectionEditor(connectionId: string) {
  const conn = connections.value.find((c) => c.id === connectionId) || null
  editingConnectionId.value = conn?.id || ''
  fillConnectionForm(conn)
}

function startNewConnection() {
  editingConnectionId.value = ''
  fillConnectionForm(null)
}

function applySettings(data: any, persistUiSnap = true) {
  Object.assign(settingsStatus, data)
  settingsReady.value = true
  if (!form.connection_id && data.active_connection_id) {
    form.connection_id = data.active_connection_id
  }
  syncSelectedModels()
  if (persistUiSnap) saveSettingsUiSnapshot(data)
}

if (initialSettingsSnap) {
  applySettings(initialSettingsSnap, false)
}

async function testConnection() {
  try {
    testingConnection.value = true
    const result = await api('/api/settings/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...connectionForm, connection_id: editingConnectionId.value }),
    })
    if (result.settings) applySettings(result.settings)
    testedModels.value = Array.from(new Set((result.models || []).map(String).filter(Boolean)))
    testedVideoModels.value = Array.from(new Set((result.video_models || []).map(String).filter(Boolean)))
    testedChatModels.value = Array.from(new Set((result.chat_models || []).map(String).filter(Boolean)))
    testedAllModels.value = Array.from(new Set((result.all_models || result.models || []).map(String).filter(Boolean)))
    testedDetectedGroups.value = Array.from(new Set((result.detected_groups || []).map(String).filter(Boolean)))
    if (testedDetectedGroups.value.length && (!connectionForm.name || connectionForm.name.includes('默认连接') || connectionForm.name.startsWith('小恐龙'))) {
      connectionForm.name = testedDetectedGroups.value[0]
    }
    if (testedAllModels.value.length && !testedAllModels.value.includes(connectionForm.default_model)) {
      connectionForm.default_model = testedModels.value[0] || testedVideoModels.value[0] || testedChatModels.value[0] || testedAllModels.value[0]
    }
    showToast('success', `同步成功：生图 ${testedModels.value.length} / 视频 ${testedVideoModels.value.length} / 对话 ${testedChatModels.value.length}`)
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    testingConnection.value = false
  }
}

async function saveConnection() {
  try {
    savingConnection.value = true
    const wasUnconfigured = !hasAnyReadyKey.value
    const isNew = !editingConnectionId.value

    if (connectionForm.api_key.trim() || (!testedAllModels.value.length && editingConnection.value?.key_configured && !(editingConnection.value?.all_models?.length))) {
      const result = await api('/api/settings/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...connectionForm, connection_id: editingConnectionId.value }),
      })
      if (result.settings) applySettings(result.settings)
    testedModels.value = Array.from(new Set((result.models || []).map(String).filter(Boolean)))
      testedVideoModels.value = Array.from(new Set((result.video_models || []).map(String).filter(Boolean)))
      testedChatModels.value = Array.from(new Set((result.chat_models || []).map(String).filter(Boolean)))
      testedAllModels.value = Array.from(new Set((result.all_models || result.models || []).map(String).filter(Boolean)))
      testedDetectedGroups.value = Array.from(new Set((result.detected_groups || []).map(String).filter(Boolean)))
    }

    const autoGroupName = (() => {
      const base = testedDetectedGroups.value[0]
      if (!base) return ''
      const otherNames = new Set(
        connections.value
          .filter((c) => c.id !== editingConnectionId.value)
          .map((c) => String(c.name || '').trim()),
      )
      if (!otherNames.has(base)) return base
      let seq = 2
      while (otherNames.has(`${base} ${seq}`)) seq += 1
      return `${base} ${seq}`
    })()

    const personalCount = connections.value.filter((c) => !c.readonly).length
    const finalName = connectionForm.name.trim()
      || autoGroupName
      || (personalCount ? `密钥 ${personalCount + 1}` : '默认密钥')
    const finalDefaultModel = testedModels.value[0]
      || testedVideoModels.value[0]
      || testedChatModels.value[0]
      || testedAllModels.value[0]
      || connectionForm.default_model
      || 'gpt-image-1'

    const path = isNew ? '/api/connections' : `/api/connections/${editingConnectionId.value}`
    const data = await api(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...connectionForm,
        name: finalName,
        default_model: finalDefaultModel,
        activate: isNew,
        ...(testedAllModels.value.length ? {
          models: testedModels.value,
          video_models: testedVideoModels.value,
          chat_models: testedChatModels.value,
          all_models: testedAllModels.value,
          detected_groups: testedDetectedGroups.value,
        } : {}),
      }),
    })
    applySettings(data)
    const saved = isNew ? data.active_connection : data.connections?.find((c: ConnectionProfile) => c.id === editingConnectionId.value)
    selectConnectionEditor(saved?.id || data.active_connection_id)
    showToast('success', '密钥已保存并同步模型')
    if (wasUnconfigured) closeConnection()
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    savingConnection.value = false
  }
}

async function deleteConnection() {
  const connection = editingConnection.value
  if (!connection || connection.readonly) return
  if (!await requestConfirmation({ title: `删除“${connection.name}”？`, message: '该分组连接与保存的密钥将被移除。', confirmLabel: '删除', tone: 'danger' })) return
  try {
    savingConnection.value = true
    const data = await api(`/api/connections/${connection.id}/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    applySettings(data)
    if (data.active_connection_id) selectConnectionEditor(data.active_connection_id)
    else startNewConnection()
    showToast('success', '连接已删除')
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    savingConnection.value = false
  }
}

// Storage
async function storageAction(payload: Record<string, unknown>) {
  return api('/api/storage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
}
async function chooseStorageFolder() {
  try {
    storageBusy.value = true
    const data = await storageAction({ action: 'pick' })
    Object.assign(storageStatus, data)
    if (data.selected_path) storageDraftPath.value = data.selected_path
  } finally {
    storageBusy.value = false
  }
}
async function saveStorageFolder() {
  try {
    storageBusy.value = true
    const data = await storageAction({ action: 'set', output_dir: storageDraftPath.value.trim() })
    Object.assign(storageStatus, data)
    storageDraftPath.value = storageStatus.output_dir
    await Promise.all([resetGallery(), loadBoardAssets()])
    showToast('success', '目录已更新')
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    storageBusy.value = false
  }
}
async function resetStorageFolder() {
  try {
    storageBusy.value = true
    const data = await storageAction({ action: 'reset' })
    Object.assign(storageStatus, data)
    storageDraftPath.value = storageStatus.output_dir
    await Promise.all([resetGallery(), loadBoardAssets()])
    showToast('success', '已恢复默认目录')
  } finally {
    storageBusy.value = false
  }
}
async function openStorageFolder() {
  try { await storageAction({ action: 'open' }) } catch {}
}
async function persistBrowserStorage() {
  try {
    storageBusy.value = true
    Object.assign(storageStatus, await storageAction({ action: 'persist' }))
  } finally {
    storageBusy.value = false
  }
}
async function clearBrowserWorkspace() {
  if (!await requestConfirmation({ title: '清空浏览器作品？', message: '将清空当前浏览器的全部作品与创作记录，已保存的密钥与对话不受影响。', confirmLabel: '确认清空', tone: 'danger' })) return
  try {
    storageBusy.value = true
    Object.assign(storageStatus, await storageAction({ action: 'clear' }))
    job.value = null
    videoJob.value = null
    jobHistory.value = []
    boardAssets.value = []
    allMediaAssets.value = []
    galleryItems.value = []
    gallerySelectedIds.clear()
    brokenAssetIds.clear()
    await Promise.all([resetGallery(1), loadBoardAssets(), loadJobHistory(true)])
    showToast('success', '已清空浏览器作品与创作记录')
  } finally {
    storageBusy.value = false
  }
}

async function bindBrowserLocalDir() {
  try {
    storageBusy.value = true
    const data = await storageAction({ action: 'bind_local_dir' })
    Object.assign(storageStatus, data)
    showToast('success', `已绑定本地自动保存目录：${data.local_mirror_name || '本地文件夹'}`)
  } catch (error: any) {
    if (error?.name !== 'AbortError') {
      showToast('error', error?.message || '绑定本地目录失败')
    }
  } finally {
    storageBusy.value = false
  }
}

async function regrantBrowserLocalDir() {
  try {
    storageBusy.value = true
    const data = await storageAction({ action: 'regrant_local_dir' })
    Object.assign(storageStatus, data)
    showToast('success', `已恢复本地目录写入权限：${data.local_mirror_name || '本地文件夹'}`)
  } catch (error: any) {
    if (error?.name !== 'AbortError') {
      showToast('error', error?.message || '授权未通过')
    }
  } finally {
    storageBusy.value = false
  }
}

async function unbindBrowserLocalDir() {
  try {
    storageBusy.value = true
    const data = await storageAction({ action: 'unbind_local_dir' })
    Object.assign(storageStatus, data)
    showToast('info', '已解除电脑本地自动落盘目录')
  } catch (error: any) {
    showToast('error', error?.message || '解除绑定失败')
  } finally {
    storageBusy.value = false
  }
}

async function syncBrowserLocalDir() {
  try {
    storageBusy.value = true
    const data = await storageAction({ action: 'sync_all_to_local_dir' })
    Object.assign(storageStatus, data)
    const synced = Number(data?.synced_count || 0)
    const skipped = Number(data?.skipped_count || 0)
    showToast('success', synced > 0 ? `已补存 ${synced} 件作品到本地目录（跳过已存在 ${skipped} 件）` : `本地目录已是最新（共 ${skipped} 件作品）`)
  } catch (error: any) {
    if (error?.name !== 'AbortError') {
      showToast('error', error?.message || '同步到本地目录失败')
    }
  } finally {
    storageBusy.value = false
  }
}

async function exportWorkspaceBackup() {
  try {
    storageBusy.value = true
    const rt = await getRuntime()
    const blob = await rt.exportBackup()
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `klong-studio-backup-${stamp}.zip`
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 5000)
    showToast('success', '已生成作品全量备份 ZIP')
  } catch (error: any) {
    showToast('error', error?.message || '导出备份失败')
  } finally {
    storageBusy.value = false
  }
}

async function importWorkspaceBackup(file: File) {
  try {
    storageBusy.value = true
    const rt = await getRuntime()
    const res = await rt.importBackup(file)
    await Promise.all([loadStorage(), loadBoardAssets(), resetGallery(1)])
    showToast('success', `恢复完成：新增导入 ${res.imported} 件作品${res.skipped ? `（跳过重复 ${res.skipped} 件）` : ''}`)
  } catch (error: any) {
    showToast('error', error?.message || '导入备份 ZIP 失败')
  } finally {
    storageBusy.value = false
  }
}

// Files
function normalizedInputFile(file: File) {
  const declared = String(file.type || '').toLowerCase()
  if (INPUT_IMAGE_TYPES.has(declared)) return file
  const ext = file.name.split('.').pop()?.toLowerCase()
  const inferred = ext === 'png' ? 'image/png' : ['jpg', 'jpeg'].includes(ext || '') ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : ''
  return inferred ? new File([file], file.name, { type: inferred, lastModified: file.lastModified }) : null
}

function pulseHighlightAsset(key: string) {
  if (!key) return
  highlightedAssetKey.value = key
  if (highlightAssetTimer) clearTimeout(highlightAssetTimer)
  highlightAssetTimer = setTimeout(() => {
    if (highlightedAssetKey.value === key) highlightedAssetKey.value = ''
  }, 1600)
}

function moveArrayItem<T>(list: T[], fromIdx: number, toIdx: number): T[] {
  if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= list.length || toIdx >= list.length) {
    return list
  }
  const copy = [...list]
  const [picked] = copy.splice(fromIdx, 1)
  copy.splice(toIdx, 0, picked)
  return copy
}

function moveInputImageOrder(idx: number, delta: number) {
  inputImages.value = moveArrayItem(inputImages.value, idx, idx + delta)
}

function moveVideoImageOrder(idx: number, delta: number) {
  videoImageQueue.value = moveArrayItem(videoImageQueue.value, idx, idx + delta)
}

function moveVideoClipOrder(idx: number, delta: number) {
  videoClipQueue.value = moveArrayItem(videoClipQueue.value, idx, idx + delta)
}

function onRefTileDragStart(kind: 'image' | 'vimg' | 'vclip', idx: number, ev: DragEvent) {
  dragSortState.kind = kind
  dragSortState.fromIdx = idx
  if (ev.dataTransfer) {
    ev.dataTransfer.effectAllowed = 'move'
    try { ev.dataTransfer.setData('text/plain', `${kind}:${idx}`) } catch {}
  }
}

function onRefTileDragOver(kind: 'image' | 'vimg' | 'vclip', idx: number) {
  if (dragSortState.kind !== kind || dragSortState.fromIdx === idx) return
  const prefix = kind === 'image' ? 'img' : kind
  dragSortOverKey.value = `${prefix}:${idx}`
}

function onRefTileDragLeave(kind: 'image' | 'vimg' | 'vclip', idx: number) {
  const prefix = kind === 'image' ? 'img' : kind
  if (dragSortOverKey.value === `${prefix}:${idx}`) dragSortOverKey.value = ''
}

function onRefTileDrop(kind: 'image' | 'vimg' | 'vclip', targetIdx: number) {
  dragSortOverKey.value = ''
  if (dragSortState.kind !== kind || dragSortState.fromIdx < 0 || dragSortState.fromIdx === targetIdx) {
    dragSortState.kind = ''
    dragSortState.fromIdx = -1
    return
  }
  if (kind === 'image') {
    inputImages.value = moveArrayItem(inputImages.value, dragSortState.fromIdx, targetIdx)
  } else if (kind === 'vimg') {
    videoImageQueue.value = moveArrayItem(videoImageQueue.value, dragSortState.fromIdx, targetIdx)
  } else if (kind === 'vclip') {
    videoClipQueue.value = moveArrayItem(videoClipQueue.value, dragSortState.fromIdx, targetIdx)
  }
  dragSortState.kind = ''
  dragSortState.fromIdx = -1
}

function onRefTileDragEnd() {
  dragSortState.kind = ''
  dragSortState.fromIdx = -1
  dragSortOverKey.value = ''
}

function insertImageMentionTag(oneBasedIdx: number) {
  const tag = `@图${oneBasedIdx}`
  if (imageMentionEl.value) {
    imageMentionEl.value.insertExternalTagAtCursor(tag)
  } else if (!form.prompt.includes(tag)) {
    form.prompt = `${form.prompt}${form.prompt && !form.prompt.endsWith(' ') ? ' ' : ''}${tag}`
  }
}

function onImageMentionRequestUpload(insertAtOffset: number) {
  pendingImageMentionOffset.value = insertAtOffset
  imageFileInput.value?.click()
}

function onImageMentionRequestGallery(insertAtOffset: number) {
  pendingImageMentionOffset.value = insertAtOffset
  imageAssetPickerOpen.value = true
}

function onVideoMentionRequestUploadImage(insertAtOffset: number) {
  pendingVideoMention.value = { modality: 'image', offset: insertAtOffset }
  videoFileInput.value?.click()
}

function onVideoMentionRequestPickImage(insertAtOffset: number) {
  pendingVideoMention.value = { modality: 'image', offset: insertAtOffset }
  videoAssetPickerOpen.value = true
}

function onVideoMentionRequestUploadVideo(insertAtOffset: number) {
  pendingVideoMention.value = { modality: 'video', offset: insertAtOffset }
  videoRefVideoInput.value?.click()
}

function onVideoMentionRequestPickVideo(insertAtOffset: number) {
  pendingVideoMention.value = { modality: 'video', offset: insertAtOffset }
  videoVideoAssetPickerOpen.value = true
}

function onVideoMentionRequestUploadAudio(insertAtOffset: number) {
  pendingVideoMention.value = { modality: 'audio', offset: insertAtOffset }
  videoRefAudioInput.value?.click()
}

function flushPendingVideoMention(modality: 'image' | 'video' | 'audio', startOneBasedIdx: number, addedCount: number) {
  if (!pendingVideoMention.value || pendingVideoMention.value.modality !== modality || addedCount <= 0) return
  const offset = pendingVideoMention.value.offset
  pendingVideoMention.value = null
  const tags: string[] = []
  for (let k = 0; k < addedCount; k += 1) {
    const idx = startOneBasedIdx + k
    if (modality === 'image') tags.push(formatVideoImgTag(idx))
    else if (modality === 'video') tags.push(`@视频${idx}`)
    else tags.push(formatVideoAudioTag(idx))
  }
  const joined = tags.join(' ')
  if (videoMentionEl.value) {
    videoMentionEl.value.insertExternalTagAtCursor(joined, offset)
  } else {
    videoForm.prompt = `${videoForm.prompt}${videoForm.prompt && !videoForm.prompt.endsWith(' ') ? ' ' : ''}${joined}`
  }
}

function probeVideoClipDuration(srcUrl: string, targetId: string) {
  if (!srcUrl || typeof document === 'undefined') return
  const probe = document.createElement('video')
  probe.preload = 'metadata'
  probe.muted = true
  let settled = false
  const finish = (sec: number | null) => {
    if (settled) return
    settled = true
    probe.removeAttribute('src')
    try { probe.load() } catch {}
    if (sec && Number.isFinite(sec) && sec > 0) {
      const hit = videoClipQueue.value.find((item) => item.id === targetId)
      if (hit) hit.durationSeconds = sec
    }
  }
  const timer = window.setTimeout(() => finish(null), 5000)
  probe.onloadedmetadata = () => {
    window.clearTimeout(timer)
    finish(Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : null)
  }
  probe.onerror = () => {
    window.clearTimeout(timer)
    finish(null)
  }
  probe.src = srcUrl
}

function addInputFiles(files: Iterable<File>) {
  const startIdx = inputImages.value.length + 1
  let remaining = MAX_INPUT_IMAGES - inputImages.value.length
  const additions: ReferenceImage[] = []
  for (const candidate of files) {
    const file = normalizedInputFile(candidate)
    if (!file || !file.size || file.size > MAX_INPUT_BYTES || remaining <= 0) continue
    additions.push({ id: `ref-${Date.now()}-${++inputImageSequence}`, file, previewUrl: URL.createObjectURL(file), name: file.name })
    remaining -= 1
  }
  if (additions.length) {
    inputImages.value = [...inputImages.value, ...additions]
    if (pendingImageMentionOffset.value !== null) {
      const offset = pendingImageMentionOffset.value
      pendingImageMentionOffset.value = null
      imageAssetPickerOpen.value = false
      const tags = additions.map((_, k) => `@图${startIdx + k}`).join(' ')
      if (imageMentionEl.value) {
        imageMentionEl.value.insertExternalTagAtCursor(tags, offset)
      } else {
        form.prompt = `${form.prompt}${form.prompt && !form.prompt.endsWith(' ') ? ' ' : ''}${tags}`
      }
    }
  }
}

function onImageFilePick(event: Event) {
  const el = event.target as HTMLInputElement
  addInputFiles(Array.from(el.files || []))
  el.value = ''
}

function onImageDrop(event: DragEvent) {
  if (dragSortState.kind === 'image') return
  const dropped = Array.from(event.dataTransfer?.files || [])
  if (dropped.length) addInputFiles(dropped)
}

function clearMaskImage() {
  if (maskPreviewUrl.value) URL.revokeObjectURL(maskPreviewUrl.value)
  maskPreviewUrl.value = ''
  maskFile.value = null
}

function onMaskFilePick(event: Event) {
  const el = event.target as HTMLInputElement
  const first = Array.from(el.files || []).map(normalizedInputFile).find(Boolean)
  el.value = ''
  if (!first) return
  clearMaskImage()
  maskFile.value = first
  maskPreviewUrl.value = URL.createObjectURL(first)
}

function onSwitchBananaTask(nextTask: string) {
  form.task = nextTask
  if (nextTask === 'upscale') {
    if (inputImages.value.length > 1) {
      for (const extra of inputImages.value.slice(1)) URL.revokeObjectURL(extra.previewUrl)
      inputImages.value = inputImages.value.slice(0, 1)
    }
    if (!['2K', '4K', '8K'].includes(String(activeImageResolution.value))) {
      applyQuickResolution('4K')
    }
    form.count = 1
  } else if (nextTask === 'decompose') {
    form.background = 'transparent'
    form.output_format = 'png'
    if (!form.prompt.trim()) {
      form.prompt = '将画面拆解为独立分层透明 PNG 图层（前景主体、中景元素、独立文字/装饰层与干净背景层），保持各层边缘干净无杂边'
    }
  }
}

function onSwitchImageBackground(mode: string) {
  form.background = mode === 'transparent' ? 'transparent' : 'auto'
  if (form.background === 'transparent' && form.output_format === 'jpeg') {
    form.output_format = 'png'
  }
}

function clearImageDocFile() {
  imageDocFile.value = null
}

function onImageDocPick(event: Event) {
  const el = event.target as HTMLInputElement
  const f = el.files?.[0]
  el.value = ''
  if (!f) return
  if (f.size > 30 * 1024 * 1024) {
    showToast('warning', 'PDF 文档体积不能超过 30MB')
    return
  }
  imageDocFile.value = f
}

function clearImageVideoFile() {
  imageVideoFile.value = null
}

function onImageVideoPick(event: Event) {
  const el = event.target as HTMLInputElement
  const f = el.files?.[0]
  el.value = ''
  if (!f) return
  if (f.size > 35 * 1024 * 1024) {
    showToast('warning', '生图内联参考视频体积建议不超过 35MB（更大视频可粘贴 YouTube 链接）')
    return
  }
  imageVideoFile.value = f
}

function clearVideoDrivingAudio() {
  videoDrivingAudioFile.value = null
  videoForm.driving_audio_url = ''
  videoDrivingAudioOpen.value = false
}

function onVideoDrivingAudioPick(event: Event) {
  const el = event.target as HTMLInputElement
  const f = el.files?.[0]
  el.value = ''
  if (!f) return
  if (f.size > MAX_AUDIO_REF_BYTES) {
    showToast('warning', '驱动音频体积不能超过 30MB')
    return
  }
  videoDrivingAudioFile.value = f
}

function clearVideoLastFrame() {
  if (videoLastFramePreview.value) URL.revokeObjectURL(videoLastFramePreview.value)
  videoLastFramePreview.value = ''
  videoLastFrameFile.value = null
}

function onVideoLastFramePick(event: Event) {
  const el = event.target as HTMLInputElement
  const first = Array.from(el.files || []).map(normalizedInputFile).find(Boolean)
  el.value = ''
  if (!first) return
  clearVideoLastFrame()
  videoLastFrameFile.value = first
  videoLastFramePreview.value = URL.createObjectURL(first)
  if (String(videoForm.model || '').toLowerCase() === 'grok-imagine-video-1.5' && videoForm.resolution === '1080p') {
    videoForm.resolution = '720p'
  }
}

function clearInputImages() {
  inputImages.value.forEach((img) => URL.revokeObjectURL(img.previewUrl))
  inputImages.value = []
  clearMaskImage()
}

function removeInputImage(id: string) {
  const found = inputImages.value.find((i) => i.id === id)
  if (found) URL.revokeObjectURL(found.previewUrl)
  inputImages.value = inputImages.value.filter((i) => i.id !== id)
}

function clearVideoImageQueue() {
  for (const item of videoImageQueue.value) {
    if (item.revokeOnRemove && item.previewUrl) URL.revokeObjectURL(item.previewUrl)
  }
  videoImageQueue.value = []
}

function clearVideoRefVideos() {
  for (const item of videoClipQueue.value) {
    if (item.revokeOnRemove && item.previewUrl) URL.revokeObjectURL(item.previewUrl)
  }
  videoClipQueue.value = []
  videoVideoUrlDraft.value = ''
}

function clearVideoRefAudios() {
  for (const item of videoAudioQueue.value) {
    if (item.revokeOnRemove && item.previewUrl) URL.revokeObjectURL(item.previewUrl)
  }
  videoAudioQueue.value = []
  videoAudioUrlDraft.value = ''
}

function removeVideoImageItem(id: string) {
  const found = videoImageQueue.value.find((i) => i.id === id)
  if (found?.revokeOnRemove && found.previewUrl) URL.revokeObjectURL(found.previewUrl)
  videoImageQueue.value = videoImageQueue.value.filter((i) => i.id !== id)
  enforceVideoResolutionCaps()
}

function removeVideoImageByAssetId(assetId: string) {
  videoImageQueue.value = videoImageQueue.value.filter((i) => !(i.sourceKind === 'asset' && String(i.assetId) === String(assetId)))
}

function addVideoRefImageUrl() {
  const u = videoImageUrlDraft.value.trim()
  if (!/^https?:\/\/\S+/i.test(u)) {
    showToast('warning', '请输入以 http:// 或 https:// 开头的图片链接')
    return
  }
  if (totalVideoRefImages.value >= maxVideoRefImages.value || totalVideoAllRefs.value >= maxTotalVideoRefs.value) {
    showToast('warning', `当前模型最多支持 ${maxVideoRefImages.value} 张参考图`)
    return
  }
  const startIdx = videoImageQueue.value.length + 1
  const shortName = u.split('/').pop()?.split('?')[0]?.slice(0, 32) || `链接图 ${startIdx}`
  videoImageQueue.value = [
    ...videoImageQueue.value,
    {
      id: `vurl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sourceKind: 'url',
      name: shortName,
      previewUrl: u,
      remoteUrl: u,
    },
  ]
  videoImageUrlDraft.value = ''
  videoImageUrlOpen.value = false
  enforceVideoResolutionCaps()
  flushPendingVideoMention('image', startIdx, 1)
}

function pickGalleryImageForVideo(img: Record<string, any>) {
  if (!img?.id) return
  const aid = String(img.id)
  if (videoImageQueue.value.some((x) => x.sourceKind === 'asset' && String(x.assetId) === aid)) {
    videoAssetPickerOpen.value = false
    return
  }
  if (totalVideoRefImages.value >= maxVideoRefImages.value || totalVideoAllRefs.value >= maxTotalVideoRefs.value) {
    showToast('warning', `当前模型最多支持 ${maxVideoRefImages.value} 张参考图`)
    return
  }
  const startIdx = videoImageQueue.value.length + 1
  videoImageQueue.value = [
    ...videoImageQueue.value,
    {
      id: `vgal-${aid}-${Date.now()}`,
      sourceKind: 'asset',
      name: String(img.name || `作品图 ${startIdx}`),
      previewUrl: String(img.url || img.remote_url || ''),
      assetId: aid,
      remoteUrl: String(img.remote_url || ''),
    },
  ]
  videoAssetPickerOpen.value = false
  enforceVideoResolutionCaps()
  flushPendingVideoMention('image', startIdx, 1)
}

function enforceVideoResolutionCaps() {
  const low = String(videoForm.model || '').toLowerCase()
  if (low === 'grok-imagine-video-1.5' && videoForm.resolution === '1080p' && (
    videoLastFrameFile.value
    || totalVideoRefImages.value > 1
    || (totalVideoRefImages.value === 1 && videoForm.grok_ref_mode === 'reference')
  )) {
    videoForm.resolution = '720p'
  }
  if (currentVideoSpec.value.cap_ref_video_res_720p && (isVideoEditOrExtend.value || totalVideoRefVideos.value > 0) && (videoForm.resolution === '1080p' || videoForm.resolution === '4k')) {
    videoForm.resolution = '720p'
  }
}

function appendLocalVideoImageFiles(pickedFiles: File[]) {
  if (!pickedFiles.length) return
  const startIdx = videoImageQueue.value.length + 1
  const room = Math.max(0, Math.min(maxVideoRefImages.value - totalVideoRefImages.value, maxTotalVideoRefs.value - totalVideoAllRefs.value))
  const additions: OrderedVideoImageRef[] = []
  for (const f of pickedFiles.slice(0, room)) {
    if (f.size > 30 * 1024 * 1024) {
      showToast('warning', `图片 ${f.name} 超过 30MB 上限，已跳过`)
      continue
    }
    additions.push({
      id: `vloc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      sourceKind: 'local',
      name: f.name,
      file: f,
      previewUrl: URL.createObjectURL(f),
      revokeOnRemove: true,
    })
  }
  if (additions.length) {
    videoImageQueue.value = [...videoImageQueue.value, ...additions]
    enforceVideoResolutionCaps()
    flushPendingVideoMention('image', startIdx, additions.length)
  }
}

function onVideoFilePick(event: Event) {
  const el = event.target as HTMLInputElement
  const picked = Array.from(el.files || []).map(normalizedInputFile).filter((f): f is File => Boolean(f))
  el.value = ''
  appendLocalVideoImageFiles(picked)
}

function onVideoImageDrop(event: DragEvent) {
  if (dragSortState.kind === 'vimg') return
  const dropped = Array.from(event.dataTransfer?.files || []).map(normalizedInputFile).filter((f): f is File => Boolean(f))
  if (dropped.length) appendLocalVideoImageFiles(dropped)
}

function onVideoRefVideoPick(event: Event) {
  const el = event.target as HTMLInputElement
  const files = Array.from(el.files || [])
  el.value = ''
  if (!files.length) return
  const singleOnly = isSeedanceEditOrExtend.value || isVideoUpscaleMode.value
  if (singleOnly) clearVideoRefVideos()
  const startIdx = videoClipQueue.value.length + 1
  const cap = singleOnly ? 1 : maxVideoRefVideos.value
  const room = Math.max(0, Math.min(cap - totalVideoRefVideos.value, maxTotalVideoRefs.value - totalVideoAllRefs.value))
  const additions: OrderedVideoClipRef[] = []
  for (const f of files.slice(0, room)) {
    if (f.size > MAX_VIDEO_REF_BYTES) {
      showToast('warning', `视频 ${f.name} 超过 256MB 上限，已跳过`)
      continue
    }
    const id = `vid-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const previewUrl = URL.createObjectURL(f)
    additions.push({
      id,
      sourceKind: 'local',
      name: f.name,
      file: f,
      previewUrl,
      durationSeconds: null,
      revokeOnRemove: true,
    })
  }
  if (additions.length) {
    videoClipQueue.value = [...videoClipQueue.value, ...additions]
    for (const added of additions) {
      probeVideoClipDuration(added.previewUrl, added.id)
    }
    if (!currentVideoSpec.value.allow_frames_with_references) clearVideoLastFrame()
    enforceVideoResolutionCaps()
    flushPendingVideoMention('video', startIdx, additions.length)
  }
}

function removeVideoClipItem(id: string) {
  const found = videoClipQueue.value.find((i) => i.id === id)
  if (found?.revokeOnRemove && found.previewUrl) URL.revokeObjectURL(found.previewUrl)
  videoClipQueue.value = videoClipQueue.value.filter((i) => i.id !== id)
  enforceVideoResolutionCaps()
}

function removeVideoClipByAssetId(assetId: string) {
  videoClipQueue.value = videoClipQueue.value.filter((i) => !(i.sourceKind === 'asset' && String(i.assetId) === String(assetId)))
}

function pickGalleryVideoForRef(vid: Record<string, any>, replaceSingle = false) {
  if (!vid?.id) return
  const aid = String(vid.id)
  if (replaceSingle || isSeedanceEditOrExtend.value || isVideoUpscaleMode.value) {
    clearVideoRefVideos()
  } else {
    if (videoClipQueue.value.some((x) => x.sourceKind === 'asset' && String(x.assetId) === aid)) {
      videoVideoAssetPickerOpen.value = false
      return
    }
    if (totalVideoRefVideos.value >= maxVideoRefVideos.value || totalVideoAllRefs.value >= maxTotalVideoRefs.value) {
      showToast('warning', `当前模型最多支持 ${maxVideoRefVideos.value} 段参考视频`)
      return
    }
  }
  const startIdx = videoClipQueue.value.length + 1
  const clipId = `vgalclip-${aid}-${Date.now()}`
  const preview = String(vid.url || vid.remote_url || '')
  const knownSec = Number(vid.seconds || vid.duration_seconds || 0)
  videoClipQueue.value = [
    ...videoClipQueue.value,
    {
      id: clipId,
      sourceKind: 'asset',
      name: String(vid.name || `作品视频 ${startIdx}`),
      previewUrl: preview,
      assetId: aid,
      remoteUrl: String(vid.remote_url || ''),
      durationSeconds: knownSec > 0 ? knownSec : null,
    },
  ]
  if (!(knownSec > 0) && preview) {
    probeVideoClipDuration(preview, clipId)
  }
  if (!currentVideoSpec.value.allow_frames_with_references) clearVideoLastFrame()
  videoVideoAssetPickerOpen.value = false
  enforceVideoResolutionCaps()
  flushPendingVideoMention('video', startIdx, 1)
}

function addVideoRefVideoUrl(replaceSingle = false) {
  const u = videoVideoUrlDraft.value.trim()
  if (!/^https?:\/\/\S+/i.test(u)) {
    showToast('warning', '请输入以 http:// 或 https:// 开头的公网视频链接')
    return
  }
  if (replaceSingle || isSeedanceEditOrExtend.value || isVideoUpscaleMode.value) {
    clearVideoRefVideos()
  } else if (totalVideoRefVideos.value >= maxVideoRefVideos.value || totalVideoAllRefs.value >= maxTotalVideoRefs.value) {
    showToast('warning', `当前模型最多支持 ${maxVideoRefVideos.value} 段参考视频`)
    return
  }
  const startIdx = videoClipQueue.value.length + 1
  const clipId = `vurlclip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const shortName = u.split('/').pop()?.split('?')[0]?.slice(0, 32) || `链接视频 ${startIdx}`
  videoClipQueue.value = [
    ...videoClipQueue.value,
    {
      id: clipId,
      sourceKind: 'url',
      name: shortName,
      previewUrl: '',
      remoteUrl: u,
      durationSeconds: null,
    },
  ]
  probeVideoClipDuration(u, clipId)
  if (!currentVideoSpec.value.allow_frames_with_references) clearVideoLastFrame()
  videoVideoUrlDraft.value = ''
  videoVideoUrlOpen.value = false
  enforceVideoResolutionCaps()
  flushPendingVideoMention('video', startIdx, 1)
}

function onVideoRefAudioPick(event: Event) {
  const el = event.target as HTMLInputElement
  const files = Array.from(el.files || [])
  el.value = ''
  if (!files.length) return
  const startIdx = videoAudioQueue.value.length + 1
  const room = Math.max(0, Math.min(maxVideoRefAudios.value - totalVideoRefAudios.value, maxTotalVideoRefs.value - totalVideoAllRefs.value))
  const additions: OrderedVideoAudioRef[] = []
  for (const f of files.slice(0, room)) {
    if (f.size > MAX_AUDIO_REF_BYTES) {
      showToast('warning', `音频 ${f.name} 超过 30MB 上限，已跳过`)
      continue
    }
    additions.push({
      id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      sourceKind: 'local',
      name: f.name,
      file: f,
      previewUrl: URL.createObjectURL(f),
      revokeOnRemove: true,
    })
  }
  if (additions.length) {
    videoAudioQueue.value = [...videoAudioQueue.value, ...additions]
    if (!currentVideoSpec.value.allow_frames_with_references) clearVideoLastFrame()
    flushPendingVideoMention('audio', startIdx, additions.length)
  }
}

function removeVideoAudioItem(id: string) {
  const found = videoAudioQueue.value.find((i) => i.id === id)
  if (found?.revokeOnRemove && found.previewUrl) URL.revokeObjectURL(found.previewUrl)
  videoAudioQueue.value = videoAudioQueue.value.filter((i) => i.id !== id)
}

function addVideoRefAudioUrl() {
  const u = videoAudioUrlDraft.value.trim()
  if (!/^https?:\/\/\S+/i.test(u)) {
    showToast('warning', '请输入以 http:// 或 https:// 开头的公网音频链接')
    return
  }
  if (totalVideoRefAudios.value >= maxVideoRefAudios.value || totalVideoAllRefs.value >= maxTotalVideoRefs.value) {
    showToast('warning', `当前模型最多支持 ${maxVideoRefAudios.value} 段参考音频`)
    return
  }
  const startIdx = videoAudioQueue.value.length + 1
  const shortName = u.split('/').pop()?.split('?')[0]?.slice(0, 32) || `链接音频 ${startIdx}`
  if (!currentVideoSpec.value.allow_frames_with_references) clearVideoLastFrame()
  videoAudioQueue.value = [
    ...videoAudioQueue.value,
    {
      id: `audurl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sourceKind: 'url',
      name: shortName,
      previewUrl: '',
      remoteUrl: u,
    },
  ]
  videoAudioUrlDraft.value = ''
  videoAudioUrlOpen.value = false
  flushPendingVideoMention('audio', startIdx, 1)
}

function onSwitchVideoTaskMode(nextMode: string) {
  videoForm.task_mode = nextMode
  if (nextMode === 'edit' || nextMode === 'extend') {
    clearVideoLastFrame()
    if (!currentVideoSpec.value.allow_multimodal_in_edit && videoClipQueue.value.length > 1) {
      const keep = videoClipQueue.value[0]
      for (const extra of videoClipQueue.value.slice(1)) {
        if (extra.revokeOnRemove && extra.previewUrl) URL.revokeObjectURL(extra.previewUrl)
      }
      videoClipQueue.value = [keep]
    }
  }
  enforceVideoResolutionCaps()
}

function insertVideoRefTag(customTag?: string) {
  const isH3 = videoForm.model.toLowerCase() === 'minimax-h3'
  const tag = customTag || (isH3 ? '<Picture 1>' : '@图1')
  if (videoMentionEl.value) {
    videoMentionEl.value.insertExternalTagAtCursor(tag)
  } else if (!videoForm.prompt.includes(tag)) {
    videoForm.prompt = `${videoForm.prompt}${videoForm.prompt && !videoForm.prompt.endsWith(' ') ? ' ' : ''}${tag} `
  }
}

function findMissingPromptReferenceTags(
  promptText: string,
  imgCount: number,
  vidCount = 0,
  audCount = 0,
): string[] {
  const text = String(promptText || '')
  if (!text) return []
  const missing: string[] = []
  const addUnique = (t: string) => { if (!missing.includes(t)) missing.push(t) }
  for (const m of text.matchAll(/@(?:图|Image)(\d+)/gi)) {
    const idx = Number(m[1])
    if (idx > imgCount) addUnique(m[0])
  }
  for (const m of text.matchAll(/<Picture\s+(\d+)>/gi)) {
    const idx = Number(m[1])
    if (idx > imgCount) addUnique(m[0])
  }
  for (const m of text.matchAll(/@(?:视频|video)(\d+)/gi)) {
    const idx = Number(m[1])
    if (idx > vidCount) addUnique(m[0])
  }
  for (const m of text.matchAll(/@(?:音频|Audio)(\d+)/gi)) {
    const idx = Number(m[1])
    if (idx > audCount) addUnique(m[0])
  }
  for (const m of text.matchAll(/<Audio\s+(\d+)>/gi)) {
    const idx = Number(m[1])
    if (idx > audCount) addUnique(m[0])
  }
  return missing
}

// Image Job
const netPrefsStorageKey = 'klong-studio-net-prefs-v1'
const initialNetPrefs = (() => {
  try { return JSON.parse(window.localStorage.getItem(netPrefsStorageKey) || '{}') || {} } catch { return {} }
})()
const requestTimeout = ref<number>((Number(initialNetPrefs.timeout) >= 60 && Number(initialNetPrefs.timeout) <= 1800) ? Number(initialNetPrefs.timeout) : 600)
const networkRetries = ref<number>([0, 1, 2].includes(Number(initialNetPrefs.retries)) ? Number(initialNetPrefs.retries) : 1)
const concurrencyMode = ref<string>(['auto', '1', '2', 'all'].includes(String(initialNetPrefs.concurrencyMode)) ? String(initialNetPrefs.concurrencyMode) : 'auto')

function saveNetPrefs() {
  try {
    window.localStorage.setItem(netPrefsStorageKey, JSON.stringify({
      timeout: requestTimeout.value,
      retries: networkRetries.value,
      concurrencyMode: concurrencyMode.value,
    }))
  } catch {}
}

function setRequestTimeout(v: number) {
  requestTimeout.value = (Number.isFinite(v) && v >= 60 && v <= 1800) ? Math.round(v) : 600
  saveNetPrefs()
}

function setNetworkRetries(v: number) {
  networkRetries.value = [0, 1, 2].includes(v) ? v : 1
  saveNetPrefs()
}

watch(concurrencyMode, () => saveNetPrefs())

function recommendedImageConcurrency(_modelId: string, count: number): number {
  if (isImageOnPreset.value) return 1
  return Math.max(1, Math.min(Number(count) || 1, 8))
}

function resolveConcurrencyChoice(modelId: string, count: number, mode: string): number {
  if (isImageOnPreset.value) return 1
  const c = Math.max(1, Number(count) || 1)
  if (mode === '1') return 1
  if (mode === '2') return Math.min(c, 2)
  if (mode === '4') return Math.min(c, 4)
  if (mode === 'all') return Math.min(c, 16)
  return recommendedImageConcurrency(modelId, c)
}

function validateExtraBodyJson(raw: string): string {
  const trimmed = String(raw || '').trim()
  if (!trimmed) return ''
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    throw new Error('自定义扩展参数 (Extra JSON) 格式有误，请输入合法 JSON 对象，例如 {"seed": 42}')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('自定义扩展参数 (Extra JSON) 顶层必须是 JSON 对象 {...}')
  }
  return trimmed
}

function normalizeModel() {
  const qualities = modelQualityOptions(form.model)
  if (qualities.length && !qualities.includes(form.quality)) {
    form.quality = qualities.includes('auto') ? 'auto' : (qualities.includes('medium') ? 'medium' : qualities[0])
  }
  if (!isGptImage26Model(form.model) && form.output_format === 'gif') {
    form.output_format = 'auto'
  }
  if ((!supportsSvgOutput(form.model) || inputImages.value.length > 0) && form.output_format === 'svg') {
    form.output_format = 'auto'
  }
  if (!isBanana3Family(form.model) && form.task) {
    form.task = ''
  }
  if (!supportsTransparentBackground(form.model) && form.background !== 'auto') {
    form.background = 'auto'
  }
  if (!supportsMultimodalDocVideoImageInput(form.model)) {
    clearImageDocFile()
    clearImageVideoFile()
    form.youtube_url = ''
    form.thinking_level = 'auto'
    form.google_search = false
    form.image_search = false
  }
  const allowedRes = modelResolutionOptions(form.model)
  if (form.image_size && !allowedRes.includes(form.image_size as ImageResolution)) {
    applyQuickResolution('1K')
  }
  const allowedRatios = modelRatioOptions(form.model)
  if (form.aspect_ratio && !allowedRatios.includes(form.aspect_ratio as ImageRatio)) {
    applyQuickRatio('1:1')
  }
  if (isImageOnPreset.value && Number(form.count) > 2) {
    form.count = 2
  }
  form.concurrency = recommendedImageConcurrency(form.model, Math.max(1, Number(form.count) || 1))
}

function startNewCreation() {
  job.value = null
  submitting.value = false
  elapsed.value = 0
  clearInputImages()
  clearImageDocFile()
  clearImageVideoFile()
  form.youtube_url = ''
  form.task = ''
  form.prompt = ''
  mobileImagePane.value = 'controls'
}

function onPickImageHistory(jobId: string) {
  if (!jobId) {
    job.value = null
    submitting.value = false
    elapsed.value = 0
    return
  }
  const found = imageHistoryItems.value.find((i) => i.id === jobId)
  if (found) void restoreHistoryJob(found)
}

function inferMediaMime(file: File): string {
  const raw = String(file.type || '').split(';')[0].trim().toLowerCase()
  if (raw === 'application/pdf' || raw.startsWith('image/') || raw.startsWith('video/') || raw.startsWith('audio/')) return raw
  const name = String(file.name || '').toLowerCase()
  if (name.endsWith('.pdf')) return 'application/pdf'
  if (name.endsWith('.mov')) return 'video/quicktime'
  if (name.endsWith('.webm')) return 'video/webm'
  if (name.endsWith('.mp4')) return 'video/mp4'
  if (name.endsWith('.wav')) return 'audio/wav'
  if (name.endsWith('.m4a')) return 'audio/mp4'
  if (name.endsWith('.aac')) return 'audio/aac'
  if (name.endsWith('.ogg')) return 'audio/ogg'
  if (name.endsWith('.flac')) return 'audio/flac'
  if (name.endsWith('.mp3')) return 'audio/mpeg'
  if (name.endsWith('.webp')) return 'image/webp'
  if (name.endsWith('.gif')) return 'image/gif'
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg'
  return 'image/png'
}

function fileData(file: File) {
  return new Promise<string>((resolve, reject) => {
    const mime = inferMediaMime(file)
    const blob = file.type && file.type.toLowerCase().startsWith(mime.split('/')[0] + '/') ? file : new Blob([file], { type: mime })
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('读取媒体文件失败'))
    reader.onerror = () => reject(new Error('读取媒体文件失败'))
    reader.readAsDataURL(blob)
  })
}

async function createJob() {
  try {
    if (!hasAnyReadyKey.value) {
      openSettings('connections')
      showToast('warning', '请先配置 API 密钥')
      return
    }
    if (!form.model) {
      openSettings('connections')
      showToast('warning', '当前密钥暂无可用图像模型，请添加生图密钥')
      return
    }
    if (form.task === 'upscale' && inputImages.value.length < 1) {
      showToast('warning', '无损直超分模式请先上传 1 张待放大原图')
      return
    }
    const cleanExtraBody = validateExtraBodyJson(form.extra_body)
    const missingImgRefs = form.task === 'upscale' ? [] : findMissingPromptReferenceTags(form.prompt, inputImages.value.length)
    if (missingImgRefs.length) {
      const proceed = await requestConfirmation({
        title: '提示词引用的参考图尚未补齐',
        message: `提示词中引用了 ${missingImgRefs.join('、')}，但当前仅选入 ${inputImages.value.length} 张参考图。是否仍要继续生成？`,
        confirmLabel: '仍要生成',
        cancelLabel: '返回补传',
      })
      if (!proceed) return
    }
    submitting.value = true
    const isUpscaleTask = form.task === 'upscale'
    const rawCount = isUpscaleTask ? 1 : Math.max(1, Number(form.count) || 1)
    const count = isImageOnPreset.value ? Math.min(2, rawCount) : rawCount
    const qualities = modelQualityOptions(form.model)
    if (isNanoBananaModel(form.model)) form.size = normalizeNanoBananaSize(form.size)
    else if (!isExactImageModel(form.model)) form.size = constrainImageSizeValue(form.size)
    // Strictly sequential encoding guarantees 1:1 visual-to-upload index ordering
    const inputImageData: string[] = []
    for (const img of (isUpscaleTask ? inputImages.value.slice(0, 1) : inputImages.value)) {
      inputImageData.push(await fileData(img.file))
    }
    if (inputImageData.length && form.output_format === 'svg') {
      form.output_format = 'auto'
    }
    const maskImageData = (!isUpscaleTask && supportsImageMask(form.model) && maskFile.value && inputImageData.length && !['gif', 'svg'].includes(form.output_format))
      ? await fileData(maskFile.value)
      : ''
    const docDataUrl = (!isUpscaleTask && supportsMultimodalDocVideoImageInput(form.model) && imageDocFile.value)
      ? await fileData(imageDocFile.value)
      : ''
    const vidDataUrl = (!isUpscaleTask && supportsMultimodalDocVideoImageInput(form.model) && imageVideoFile.value)
      ? await fileData(imageVideoFile.value)
      : ''
    const cleanYoutube = (!isUpscaleTask && supportsMultimodalDocVideoImageInput(form.model))
      ? String(form.youtube_url || '').trim()
      : ''
    const created: Job = await api('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...form,
        prompt: isUpscaleTask ? '' : form.prompt,
        task: isUpscaleTask ? 'upscale' : '',
        background: (!isUpscaleTask && supportsTransparentBackground(form.model)) ? form.background : 'auto',
        thinking_level: (!isUpscaleTask && supportsMultimodalDocVideoImageInput(form.model)) ? form.thinking_level : 'auto',
        google_search: Boolean(!isUpscaleTask && supportsMultimodalDocVideoImageInput(form.model) && form.google_search),
        image_search: Boolean(!isUpscaleTask && supportsMultimodalDocVideoImageInput(form.model) && form.image_search),
        youtube_url: cleanYoutube,
        extra_body: cleanExtraBody,
        media_type: 'image',
        project_id: 'default',
        aspect_ratio: isUpscaleTask ? '' : ((isGeminiModel.value || !form.size) ? form.aspect_ratio : ''),
        image_size: isUpscaleTask
          ? (['2K', '4K', '8K'].includes(String(activeImageResolution.value)) ? activeImageResolution.value : '4K')
          : ((isGeminiModel.value || !form.size) ? form.image_size : ''),
        submitted_aspect_ratio: isUpscaleTask ? 'auto' : activeImageRatio.value,
        submitted_image_size: isUpscaleTask
          ? (['2K', '4K', '8K'].includes(String(activeImageResolution.value)) ? activeImageResolution.value : '4K')
          : activeImageResolution.value,
        quality: (qualities.length && form.quality !== 'auto') ? form.quality : '',
        count,
        concurrency: resolveConcurrencyChoice(form.model, count, concurrencyMode.value),
        timeout: requestTimeout.value,
        retries: networkRetries.value,
        input_images: inputImageData,
        ...(maskImageData ? { mask_image: maskImageData } : {}),
        ...(docDataUrl ? { input_file: docDataUrl } : {}),
        ...(vidDataUrl ? { input_video: vidDataUrl } : {}),
        ...(form.output_format === 'gif'
          ? {
              ...(Number(form.frame_count) > 0 ? { frame_count: Number(form.frame_count) } : {}),
              ...(Number(form.frame_duration_ms) > 0 ? { frame_duration_ms: Number(form.frame_duration_ms) } : {}),
              gif_only: Boolean(form.gif_only),
            }
          : {}),
      }),
    })
    agentJobsById[created.id] = created
    job.value = created
    startedAt.value = Date.parse(created.started_at || created.created_at || '') || Date.now()
    elapsed.value = 0
    mobileImagePane.value = 'stage'
    if (typeof window !== 'undefined' && window.innerWidth <= 820) {
      nextTick(() => imageStageCardEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    }
    upsertJobHistory(created)
    startPollingJob(created.id)
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    submitting.value = false
  }
}

// Video Job
function normalizeVideoModel() {
  const spec = videoModelSpec(videoForm.model)
  if (!spec.resolutions.includes(videoForm.resolution)) videoForm.resolution = spec.resolutions.includes('720p') ? '720p' : spec.resolutions[0]
  if (!spec.ratios.includes(videoForm.aspect_ratio)) videoForm.aspect_ratio = spec.ratios[0] || '16:9'
  if (!spec.modes.includes(videoForm.task_mode)) videoForm.task_mode = spec.modes[0] || 'generate'
  if (!(spec.supports_auto_seconds && Number(videoForm.seconds) === -1)) {
    videoForm.seconds = Math.max(spec.min_seconds, Math.min(spec.max_seconds, Number(videoForm.seconds) || spec.default_seconds))
  }
  if (!spec.supports_last_frame) clearVideoLastFrame()
  if (!spec.supports_driving_audio) clearVideoDrivingAudio()
  if (spec.max_reference_images !== undefined && spec.max_reference_images >= 0 && videoImageQueue.value.length > spec.max_reference_images) {
    const kept = videoImageQueue.value.slice(0, spec.max_reference_images)
    for (const extra of videoImageQueue.value.slice(spec.max_reference_images)) {
      if (extra.revokeOnRemove && extra.previewUrl) URL.revokeObjectURL(extra.previewUrl)
    }
    videoImageQueue.value = kept
  }
  if ((spec.modes[0] === 'upscale' || (!currentVideoSpec.value.allow_multimodal_in_edit && (videoForm.task_mode === 'edit' || videoForm.task_mode === 'extend'))) && videoClipQueue.value.length > 1) {
    const keep = videoClipQueue.value[0]
    for (const extra of videoClipQueue.value.slice(1)) {
      if (extra.revokeOnRemove && extra.previewUrl) URL.revokeObjectURL(extra.previewUrl)
    }
    videoClipQueue.value = [keep]
  }
  enforceVideoResolutionCaps()
}

function onPickVideoHistory(jobId: string) {
  if (!jobId) {
    videoJob.value = null
    videoSubmitting.value = false
    videoElapsed.value = 0
    return
  }
  void (async () => {
    try {
      const restored = await api(`/api/jobs/${jobId}`)
      videoJob.value = restored
      if (restored.prompt) videoForm.prompt = restored.prompt
      if (restored.connection_id) videoForm.connection_id = restored.connection_id
      if (restored.model) {
        videoForm.model = restored.model
        normalizeVideoModel()
      }
      if (restored.aspect_ratio) videoForm.aspect_ratio = restored.aspect_ratio
      if (restored.resolution) videoForm.resolution = restored.resolution
      if (restored.seconds) videoForm.seconds = Number(restored.seconds)
      videoElapsed.value = Math.round(Number(restored.result?.duration_seconds) || 0)
      if (['queued', 'running'].includes(restored.status)) {
        videoStartedAt.value = Date.parse(restored.started_at || restored.created_at || '') || Date.now()
        startPollingJob(restored.id)
      }
    } catch (error: any) {
      showToast('error', error.message)
    }
  })()
}

function reuseVideoAssetPrompt(vid: Record<string, any>) {
  if (vid.prompt) videoForm.prompt = String(vid.prompt)
  if (vid.model) {
    videoForm.model = String(vid.model)
    normalizeVideoModel()
  }
  mobileVideoPane.value = 'controls'
  showToast('info', '已填入该样片的提示词与参数')
}

function resetVideoCreation() {
  videoJob.value = null
  videoSubmitting.value = false
  videoElapsed.value = 0
  videoImageUrlDraft.value = ''
  clearVideoImageQueue()
  clearVideoRefVideos()
  clearVideoRefAudios()
  clearVideoDrivingAudio()
  clearVideoLastFrame()
  videoForm.prompt = ''
  videoForm.reference_url = ''
  videoForm.task_mode = 'generate'
  videoForm.seed = ''
  videoForm.extra_body = ''
  mobileVideoPane.value = 'controls'
}

async function sendVideoAssetToWorkbench(vid: Record<string, any>, targetMode: 'generate' | 'edit' | 'extend' = 'extend') {
  if (!vid) return
  closeImageViewer()
  const curSpec = videoModelSpec(videoForm.model)
  const needsEditExtend = targetMode === 'edit' || targetMode === 'extend'
  const currentOk = needsEditExtend
    ? curSpec.modes.includes(targetMode)
    : (Boolean(curSpec.supports_reference_videos) && curSpec.modes[0] !== 'upscale')

  if (!currentOk) {
    const preferredCandidates = needsEditExtend
      ? ['seedance2.6-flash', 'seedance2.6', 'seedance2.5', 'muse-video']
      : ['seedance2.6-flash', 'seedance2.6', 'pixverse-v7', 'happywan', 'muse-video', 'seedance2.5', 'wan-3.0']
    const candidateOpt = preferredCandidates
      .map((pref) => videoModelSelectOptions.value.find((opt) => {
        const m = decodeScopedModel(String(opt.value)).model
        const sp = videoModelSpec(m)
        return m === pref && (needsEditExtend ? sp.modes.includes(targetMode) : (Boolean(sp.supports_reference_videos) && sp.modes[0] !== 'upscale'))
      }))
      .find(Boolean)
      || videoModelSelectOptions.value.find((opt) => {
        const m = decodeScopedModel(String(opt.value)).model
        const sp = videoModelSpec(m)
        return needsEditExtend ? sp.modes.includes(targetMode) : (Boolean(sp.supports_reference_videos) && sp.modes[0] !== 'upscale')
      })
    if (candidateOpt) {
      onPickScopedVideoModel(String(candidateOpt.value))
    } else {
      videoForm.model = 'seedance2.6-flash'
      videoForm.connection_id = ''
      normalizeVideoModel()
      showToast('info', '已为您切至 seedance2.6-flash')
    }
  }

  videoForm.task_mode = needsEditExtend ? targetMode : 'generate'
  clearVideoLastFrame()
  clearVideoRefVideos()
  if (vid.id) {
    pickGalleryVideoForRef(vid, true)
  } else if (vid.remote_url || vid.url) {
    videoVideoUrlDraft.value = String(vid.remote_url || vid.url)
    addVideoRefVideoUrl(true)
  }
  const clipRefTag = formatVideoClipTag(1)
  if (targetMode === 'extend' && !videoForm.prompt.trim()) {
    videoForm.prompt = vid.prompt
      ? `沿用 ${clipRefTag} 的主体与光影风格，从原片结尾自然顺延续拍：${String(vid.prompt).slice(0, 120)}`
      : `沿用 ${clipRefTag} 的画面风格与镜头运动，从原片结尾自然顺延续拍`
  } else if (targetMode === 'edit' && !videoForm.prompt.trim()) {
    videoForm.prompt = `保持 ${clipRefTag} 主体动作连贯，调整画面光影与细节氛围：`
  }
  enforceVideoResolutionCaps()
  mobileVideoPane.value = 'controls'
  if (activeView.value !== 'video') await switchView('video')
}

async function sendVideoAssetToUpscale(vid: Record<string, any>) {
  if (!vid) return
  closeImageViewer()
  const upscaleOpt = videoModelSelectOptions.value.find((opt) => decodeScopedModel(String(opt.value)).model === '视频超分')
  if (upscaleOpt) {
    onPickScopedVideoModel(String(upscaleOpt.value))
  } else {
    videoForm.model = '视频超分'
    normalizeVideoModel()
  }
  videoForm.task_mode = 'upscale'
  clearVideoImageQueue()
  clearVideoRefAudios()
  clearVideoLastFrame()
  clearVideoRefVideos()
  if (vid.id) {
    pickGalleryVideoForRef(vid, true)
  } else if (vid.remote_url || vid.url) {
    videoVideoUrlDraft.value = String(vid.remote_url || vid.url)
    addVideoRefVideoUrl(true)
  }
  mobileVideoPane.value = 'controls'
  if (activeView.value !== 'video') await switchView('video')
  showToast('info', '已载入待超分视频，点击下方按钮即可执行 2× 画质超分')
}

async function upgradeKlingDraftToMaster() {
  const draftId = activeKlingDraftTaskId.value
  const srcJob = videoJob.value
  if (!draftId || !srcJob || isVideoSubmitLocked.value) return
  const secs = Math.max(4, Number(srcJob.seconds) || 5)
  const confirmed = await requestConfirmation({
    title: '一键转 1080P 高清正片？',
    message: `将基于当前已完成的 480P 样片（${secs} 秒，${srcJob.aspect_ratio || '16:9'}）直接升格为同画面、同时长、同画幅的 1080P 正式成片（每条样片 7 天内限转正 1 次）。`,
    confirmLabel: '确认转正 1080P',
    cancelLabel: '稍后再说',
  })
  if (!confirmed) return
  try {
    videoSubmitting.value = true
    const created: Job = await api('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        media_type: 'video',
        project_id: 'default',
        ...(srcJob.connection_id ? { connection_id: srcJob.connection_id } : (videoForm.connection_id ? { connection_id: videoForm.connection_id } : {})),
        model: 'kling-4.5',
        draft_task_id: draftId,
        prompt: srcJob.prompt || '',
        aspect_ratio: srcJob.aspect_ratio || '16:9',
        resolution: '1080p',
        seconds: secs,
        timeout: requestTimeout.value,
      }),
    })
    agentJobsById[created.id] = created
    videoJob.value = created
    videoStartedAt.value = Date.parse(created.started_at || created.created_at || '') || Date.now()
    videoElapsed.value = 0
    mobileVideoPane.value = 'stage'
    if (typeof window !== 'undefined' && window.innerWidth <= 820) {
      nextTick(() => videoStageCardEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    }
    upsertJobHistory(created)
    startPollingJob(created.id)
    showToast('success', '已提交可灵 1080P 正片转正任务')
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    videoSubmitting.value = false
  }
}

async function createVideoJob() {
  try {
    if (!hasAnyReadyKey.value) {
      openSettings('connections')
      showToast('warning', '请先配置 API 密钥')
      return
    }
    if (!videoForm.model) {
      openSettings('connections')
      showToast('warning', '当前密钥暂无可用视频模型，请添加视频密钥')
      return
    }
    normalizeVideoModel()
    const cleanVideoExtraBody = validateExtraBodyJson(videoForm.extra_body)
    const spec = currentVideoSpec.value
    const upscaleOnly = isVideoUpscaleMode.value
    const singleVideoEditOrExtend = isSeedanceEditOrExtend.value
    if (upscaleOnly && totalVideoRefVideos.value !== 1) {
      showToast('warning', '视频超分模式请先选择或上传 1 段待超分视频')
      return
    }
    if (isVideoEditOrExtend.value && totalVideoRefVideos.value < 1) {
      showToast('warning', '视频编辑与续拍延长模式需选入源视频')
      return
    }
    if (singleVideoEditOrExtend && totalVideoRefVideos.value !== 1) {
      showToast('warning', '当前模型的视频编辑与续拍延长模式仅支持 1 段源视频')
      return
    }

    let totalLocalUploadBytes = 0
    if (!singleVideoEditOrExtend && !upscaleOnly) {
      for (const vf of videoImageQueue.value) {
        if (vf.sourceKind === 'local' && vf.file) totalLocalUploadBytes += vf.file.size
      }
    }
    if (upscaleOnly || isVideoEditOrExtend.value || spec.supports_reference_videos) {
      for (const lv of videoClipQueue.value) {
        if (lv.sourceKind === 'local' && lv.file) {
          if (upscaleOnly && lv.file.size > 200 * 1024 * 1024) {
            showToast('warning', '视频超分单文件最大支持 200MB')
            return
          }
          totalLocalUploadBytes += lv.file.size
        }
      }
    }
    if (!singleVideoEditOrExtend && !upscaleOnly && spec.supports_reference_audios) {
      for (const la of videoAudioQueue.value) {
        if (la.sourceKind === 'local' && la.file) totalLocalUploadBytes += la.file.size
      }
    }
    if (!isVideoEditOrExtend.value && !upscaleOnly && spec.supports_last_frame && (spec.allow_frames_with_references || (!videoClipQueue.value.length && !videoAudioQueue.value.length)) && videoLastFrameFile.value) {
      totalLocalUploadBytes += videoLastFrameFile.value.size
    }
    if (!upscaleOnly && spec.supports_driving_audio && videoDrivingAudioFile.value) {
      totalLocalUploadBytes += videoDrivingAudioFile.value.size
    }
    if (totalLocalUploadBytes > MAX_TOTAL_UPLOAD_BYTES) {
      showToast('warning', `单次上传的本地素材总体积不能超过 480MB（当前约 ${(totalLocalUploadBytes / 1024 / 1024).toFixed(1)}MB）`)
      return
    }

    const missingVidRefs = upscaleOnly
      ? []
      : findMissingPromptReferenceTags(
          videoForm.prompt,
          singleVideoEditOrExtend ? 0 : totalVideoRefImages.value,
          singleVideoEditOrExtend ? Math.min(1, totalVideoRefVideos.value) : totalVideoRefVideos.value,
          singleVideoEditOrExtend ? 0 : totalVideoRefAudios.value,
        )
    if (missingVidRefs.length) {
      const proceed = await requestConfirmation({
        title: '提示词引用的参考素材尚未补齐',
        message: `提示词中引用了 ${missingVidRefs.join('、')}，但当前已选素材数量不足。素材缺失或顺位不符会导致视频作废，是否仍要提交？`,
        confirmLabel: '仍要提交',
        cancelLabel: '返回核对',
      })
      if (!proceed) return
    }

    videoSubmitting.value = true
    const createdBlobRefs: string[] = []
    const encodeLocalMedia = async (file: File) => {
      if (runtimeMode.value === 'browser') {
        const refToken = registerEphemeralMediaBlob(file, file.name)
        createdBlobRefs.push(refToken)
        return refToken
      }
      return fileData(file)
    }

    try {
      const orderedReferenceImages: Array<{ kind: 'media' | 'asset'; value: string }> = []
      if (!singleVideoEditOrExtend && !upscaleOnly) {
        for (const item of videoImageQueue.value) {
          if (item.sourceKind === 'asset' && item.assetId) {
            orderedReferenceImages.push({ kind: 'asset', value: String(item.assetId) })
          } else if (item.sourceKind === 'local' && item.file) {
            orderedReferenceImages.push({ kind: 'media', value: await encodeLocalMedia(item.file) })
          } else if (item.sourceKind === 'url' && item.remoteUrl?.trim()) {
            orderedReferenceImages.push({ kind: 'media', value: item.remoteUrl.trim() })
          }
        }
        if (!orderedReferenceImages.length && videoForm.reference_url.trim()) {
          orderedReferenceImages.push({ kind: 'media', value: videoForm.reference_url.trim() })
        }
      }

      const orderedReferenceVideos: Array<{ kind: 'media' | 'asset'; value: string }> = []
      if (upscaleOnly || isVideoEditOrExtend.value || spec.supports_reference_videos) {
        const activeClips = (singleVideoEditOrExtend || upscaleOnly) ? videoClipQueue.value.slice(0, 1) : videoClipQueue.value
        for (const clip of activeClips) {
          if (clip.sourceKind === 'asset' && clip.assetId) {
            orderedReferenceVideos.push({ kind: 'asset', value: String(clip.assetId) })
          } else if (clip.sourceKind === 'local' && clip.file) {
            orderedReferenceVideos.push({ kind: 'media', value: await encodeLocalMedia(clip.file) })
          } else if (clip.sourceKind === 'url' && clip.remoteUrl?.trim()) {
            orderedReferenceVideos.push({ kind: 'media', value: clip.remoteUrl.trim() })
          }
        }
      }

      const refAudios: string[] = []
      if (!singleVideoEditOrExtend && !upscaleOnly && spec.supports_reference_audios) {
        for (const aud of videoAudioQueue.value) {
          if (aud.sourceKind === 'local' && aud.file) {
            refAudios.push(await encodeLocalMedia(aud.file))
          } else if (aud.sourceKind === 'url' && aud.remoteUrl?.trim()) {
            refAudios.push(aud.remoteUrl.trim())
          }
        }
      }

      const lastFrameData = (!isVideoEditOrExtend.value && !upscaleOnly && spec.supports_last_frame && (spec.allow_frames_with_references || (!orderedReferenceVideos.length && !refAudios.length)) && videoLastFrameFile.value)
        ? await encodeLocalMedia(videoLastFrameFile.value)
        : ''
      const drivingAudioData = (!upscaleOnly && spec.supports_driving_audio)
        ? (videoDrivingAudioFile.value
            ? await encodeLocalMedia(videoDrivingAudioFile.value)
            : videoForm.driving_audio_url.trim())
        : ''

      const seedClean = String(videoForm.seed ?? '').trim()
      const seedNum = (seedClean !== '' && Number.isInteger(Number(seedClean)) && Number(seedClean) >= 0 && Number(seedClean) <= 2147483647)
        ? Number(seedClean)
        : undefined

      const created: Job = await api('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          media_type: 'video',
          project_id: 'default',
          ...(videoForm.connection_id ? { connection_id: videoForm.connection_id } : {}),
          model: videoForm.model,
          prompt: upscaleOnly ? '' : videoForm.prompt,
          aspect_ratio: videoForm.aspect_ratio,
          resolution: videoForm.resolution,
          seconds: videoForm.seconds,
          task_mode: upscaleOnly ? 'upscale' : videoForm.task_mode,
          ...(videoForm.model.toLowerCase() === 'grok-imagine-video-1.5' ? { grok_ref_mode: videoForm.grok_ref_mode } : {}),
          ...(spec.supports_audio_toggle ? { generate_audio: Boolean(videoForm.generate_audio) } : {}),
          ...(spec.supports_mute_voice ? { mute_voice: Boolean(videoForm.mute_voice) } : {}),
          ...(videoForm.model.toLowerCase() === 'minimax-h3' ? { style: Number(videoForm.style) || 1 } : {}),
          ...(spec.supports_seed && seedNum !== undefined ? { seed: seedNum } : {}),
          ...(drivingAudioData ? { driving_audio: drivingAudioData } : {}),
          ...(cleanVideoExtraBody ? { extra_body: cleanVideoExtraBody } : {}),
          filename: videoForm.filename,
          timeout: requestTimeout.value,
          ordered_reference_images: orderedReferenceImages,
          ...(orderedReferenceVideos.length ? { ordered_reference_videos: orderedReferenceVideos } : {}),
          ...(refAudios.length ? { reference_audios: refAudios } : {}),
          ...(lastFrameData ? { last_frame: lastFrameData } : {}),
        }),
      })
      agentJobsById[created.id] = created
      videoJob.value = created
      videoStartedAt.value = Date.parse(created.started_at || created.created_at || '') || Date.now()
      videoElapsed.value = 0
      mobileVideoPane.value = 'stage'
      if (typeof window !== 'undefined' && window.innerWidth <= 820) {
        nextTick(() => videoStageCardEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
      }
      upsertJobHistory(created)
      startPollingJob(created.id)
    } catch (innerErr) {
      releaseEphemeralMediaRefs(createdBlobRefs)
      throw innerErr
    }
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    videoSubmitting.value = false
  }
}

async function loadReferencesIntoForm(refs: Array<{ name?: string; url: string }>, append = false): Promise<number> {
  if (!Array.isArray(refs) || !refs.length) {
    if (!append) clearInputImages()
    return 0
  }
  const files: File[] = []
  for (let idx = 0; idx < refs.length; idx += 1) {
    const refItem = refs[idx]
    if (!refItem?.url) continue
    try {
      const res = await fetch(String(refItem.url))
      if (!res.ok) continue
      const blob = await res.blob()
      if (!blob.size) continue
      const mime = blob.type && INPUT_IMAGE_TYPES.has(blob.type) ? blob.type : 'image/png'
      const ext = mime.includes('webp') ? 'webp' : mime.includes('jpeg') ? 'jpg' : 'png'
      const rawName = String(refItem.name || `reference-${idx + 1}`).replace(/\.[a-z0-9]+$/i, '')
      files.push(new File([blob], `${rawName}.${ext}`, { type: mime }))
    } catch {}
  }
  if (!append) clearInputImages()
  if (files.length) addInputFiles(files)
  return files.length
}

function restoreFormRatioAndSize(source: Record<string, any>) {
  const subRatio = String(source.submitted_aspect_ratio || source.aspect_ratio || '').trim()
  const subTier = String(source.submitted_image_size || source.image_size || '').trim().toUpperCase()
  if (subRatio && IMAGE_RATIOS.includes(subRatio as ImageRatio)) {
    applyQuickRatio(subRatio as ImageRatio)
    if (subTier && IMAGE_RESOLUTIONS.includes(subTier as ImageResolution)) {
      applyQuickResolution(subTier as ImageResolution)
    }
  } else if (source.size) {
    const preset = imageSizePreset(String(source.size))
    if (preset.ratio !== 'auto') applyQuickRatio(preset.ratio)
    if (preset.resolution !== 'auto') applyQuickResolution(preset.resolution)
    form.size = String(source.size)
  }
}

async function reuseArtworkRecipe(source: Record<string, any>, closeViewer = false) {
  if (closeViewer) closeImageViewer()
  try {
    let detail = source
    if ((!Array.isArray(detail.references) || !detail.references.length) && detail.job_id) {
      try {
        const fetchedJob = await api(`/api/jobs/${detail.job_id}`)
        if (fetchedJob) detail = { ...fetchedJob, ...detail, prompt: detail.prompt || fetchedJob.prompt, references: fetchedJob.references || [] }
      } catch {}
    }
    if (detail.prompt) form.prompt = String(detail.prompt)
    if (detail.connection_id) form.connection_id = String(detail.connection_id)
    if (detail.model) {
      form.model = String(detail.model)
      normalizeModel()
    }
    restoreFormRatioAndSize(detail)
    const refList = Array.isArray(detail.references) ? detail.references : []
    const loadedRefs = await loadReferencesIntoForm(refList, false)
    mobileImagePane.value = 'controls'
    if (activeView.value !== 'create') await switchView('create')
    showToast('success', loadedRefs > 0 ? `已复用完整提示词与 ${loadedRefs} 张原始参考图` : '已复用完整提示词与画面规格')
  } catch (error: any) {
    showToast('error', error.message)
  }
}

function fillOnlyPromptFromViewer() {
  if (!selectedImage.value?.prompt) return
  form.prompt = String(selectedImage.value.prompt)
  if (selectedImage.value.model) {
    form.model = String(selectedImage.value.model)
    normalizeModel()
  }
  restoreFormRatioAndSize(selectedImage.value)
  closeImageViewer()
  mobileImagePane.value = 'controls'
  void switchView('create')
  showToast('info', '已填入提示词与模型参数')
}

// Cross-Mode Handoff
async function sendAssetToVideo(asset: Record<string, any>) {
  closeImageViewer()
  videoJob.value = null
  clearVideoImageQueue()
  if (asset?.id) {
    videoImageQueue.value = [{
      id: `vgal-${asset.id}-${Date.now()}`,
      sourceKind: 'asset',
      name: String(asset.name || '作品首帧'),
      previewUrl: String(asset.url || asset.remote_url || ''),
      assetId: String(asset.id),
      remoteUrl: String(asset.remote_url || ''),
    }]
  } else if (asset?.url) {
    videoImageQueue.value = [{
      id: `vurl-${Date.now()}`,
      sourceKind: 'url',
      name: String(asset.name || '参考首帧'),
      previewUrl: String(asset.url),
      remoteUrl: String(asset.url),
    }]
  }
  enforceVideoResolutionCaps()
  mobileVideoPane.value = 'controls'
  if (!videoForm.prompt.trim() && asset.prompt) {
    videoForm.prompt = `保持画面主体与光影一致，镜头平稳推进：${String(asset.prompt).slice(0, 140)}`
  }
  await switchView('video')
}

async function sendAssetToImage(
  asset: Record<string, any>,
  opts: { append?: boolean; syncPrompt?: boolean; keepPicker?: boolean } = {},
) {
  closeImageViewer()
  const append = Boolean(opts.append)
  const syncPrompt = opts.syncPrompt !== undefined ? opts.syncPrompt : !append
  if (!opts.keepPicker) imageAssetPickerOpen.value = false
  try {
    const res = await fetch(String(asset.url))
    const blob = await res.blob()
    const mime = blob.type && INPUT_IMAGE_TYPES.has(blob.type) ? blob.type : 'image/png'
    const file = new File([blob], String(asset.name || 'reference.png'), { type: mime })
    if (!append) clearInputImages()
    addInputFiles([file])
    if (syncPrompt && asset.prompt && !form.prompt.trim()) {
      form.prompt = String(asset.prompt)
    }
    if (!isImageJobRunning.value) job.value = null
    mobileImagePane.value = 'controls'
    if (activeView.value !== 'create') await switchView('create')
    showToast('info', append ? `已追加至参考图 (${inputImages.value.length}/${MAX_INPUT_IMAGES})` : '已设为参考图')
  } catch (error: any) {
    showToast('error', error.message)
  }
}

function sendJobToImage(targetJob: Record<string, any>) {
  const img = targetJob?.result?.images?.[0]
  if (img) void sendAssetToImage({ id: img.id, name: `结果 ${img.index || 1}`, url: img.url, prompt: targetJob.prompt })
}

function sendJobToVideo(targetJob: Record<string, any>) {
  const img = targetJob?.result?.images?.[0]
  if (img) void sendAssetToVideo({ id: img.id, name: `结果 ${img.index || 1}`, url: img.url, remote_url: img.remote_url, prompt: targetJob.prompt })
}

// Agent Actions
function applyLoadedRuntimes(runtimes: AgentRuntimeInfo[], setupPrompts?: Record<string, string>) {
  if (setupPrompts && typeof setupPrompts === 'object') {
    Object.assign(agentSetupPrompts, setupPrompts)
  }
  if (Array.isArray(runtimes) && runtimes.length) {
    agentRuntimes.value = runtimes
    try {
      const savedEngine = window.localStorage.getItem(agentEngineStorageKey) || ''
      if (['codex', 'claude', 'agy'].includes(savedEngine)) {
        const found = agentRuntimes.value.find((r) => r.id === savedEngine && r.available)
        if (found) agentEngine.value = savedEngine as AgentEngineId
      }
    } catch {}
    if (agentEngine.value !== 'api') {
      const cur = agentRuntimes.value.find((r) => r.id === agentEngine.value)
      if (!cur?.available) agentEngine.value = 'api'
    }
  }
  syncSelectedModels()
  syncCliModelAndEffort(agentEngine.value)
}

async function hydrateCliRuntimesSilently() {
  try {
    const data = await api('/api/agent/runtimes')
    if (Array.isArray(data?.runtimes)) {
      applyLoadedRuntimes(data.runtimes, data.setup_prompts)
    }
  } catch {}
}

async function loadAgentSessions() {
  try {
    const data = await api('/api/agent/sessions')
    const nextSessions = Array.isArray(data.sessions) ? data.sessions : []
    agentSessions.value = nextSessions
    saveSessionsUiSnapshot(nextSessions)
    applyLoadedRuntimes(data.runtimes || [], data.setup_prompts)
    if (data.runtimes_pending) {
      window.setTimeout(() => {
        void hydrateCliRuntimesSilently()
      }, 350)
    }
  } catch {
  } finally {
    initialSessionsLoaded.value = true
    showDelayedSessionsSkeleton.value = false
    if (sessionsSkeletonTimer !== null) {
      window.clearTimeout(sessionsSkeletonTimer)
      sessionsSkeletonTimer = null
    }
  }
}

function clearSessionSwitchTimers() {
  pendingSessionId.value = ''
  delayedLoadingSessionId.value = ''
  if (sessionSwitchDelayTimer !== null) {
    window.clearTimeout(sessionSwitchDelayTimer)
    sessionSwitchDelayTimer = null
  }
}

function startNewAgentSession() {
  openSessionReqSeq += 1
  clearSessionSwitchTimers()
  stopAgentStreamClient()
  resetStreamSmoothBuffer()
  sendingAgent.value = false
  activeAgentSession.value = null
  editingUserMsgId.value = ''
  activeTappedMsgId.value = ''
  closeMsgMoreMenu()
  agentAssetPickerOpen.value = false
  agentInspectorOpen.value = false
  if (typeof window !== 'undefined' && window.innerWidth <= 820) {
    agentSidebarOpen.value = false
  }
}

function normalizedAgentInputFile(file: File): File | null {
  const img = normalizedInputFile(file)
  if (img) {
    if (img.size > MAX_INPUT_BYTES) {
      showToast('warning', `图片 ${img.name} 超过 30MB 上限`)
      return null
    }
    return img
  }
  const declared = String(file.type || '').toLowerCase()
  const ext = file.name.split('.').pop()?.toLowerCase() || ''
  const vidMime = (declared === 'video/mp4' || ext === 'mp4')
    ? 'video/mp4'
    : (declared === 'video/webm' || ext === 'webm')
      ? 'video/webm'
      : (declared === 'video/quicktime' || ext === 'mov')
        ? 'video/quicktime'
        : ''
  if (vidMime) {
    if (file.size > 35 * 1024 * 1024) {
      showToast('warning', `视频 ${file.name} 超过 35MB 对话直传上限（长视频可直接发 YouTube 链接分析）`)
      return null
    }
    return declared === vidMime ? file : new File([file], file.name, { type: vidMime, lastModified: file.lastModified })
  }
  return null
}

function onAgentRefClick() {
  if (boardAssets.value.length) {
    agentAssetPickerOpen.value = !agentAssetPickerOpen.value
  } else {
    agentFileInput.value?.click()
  }
}

async function uploadAndAttachAgentFiles(rawFiles: File[]) {
  const valid = rawFiles.map(normalizedAgentInputFile).filter((f): f is File => Boolean(f)).slice(0, 8)
  if (!valid.length) return
  try {
    uploadingAgentImage.value = true
    for (const file of valid) {
      const dataUrl = await fileData(file)
      const saved = await api('/api/gallery/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data_url: dataUrl, name: file.name }),
      })
      uploadedAgentAssets[saved.id] = saved
      if (!agentAttachedAssets.value.some((a) => a.id === saved.id)) {
        agentAttachedAssets.value = [...agentAttachedAssets.value, saved]
      }
    }
    agentAssetPickerOpen.value = false
    void loadBoardAssets()
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    uploadingAgentImage.value = false
  }
}

function onAgentFilePick(event: Event) {
  const el = event.target as HTMLInputElement
  const picked = Array.from(el.files || [])
  el.value = ''
  if (picked.length) void uploadAndAttachAgentFiles(picked)
}

function onAgentDrop(event: DragEvent) {
  agentDragOver.value = false
  const dropped = Array.from(event.dataTransfer?.files || [])
  if (dropped.length) void uploadAndAttachAgentFiles(dropped)
}

const agentHeroStarters = [
  { label: '3D 盲盒小恐龙', icon: 'lucide:sparkles', prompt: '请调用生图工具生成一张 3D 毛绒潮玩盲盒风格的小恐龙角色设定图，柔和摄影棚布光，高清细节' },
  { label: '电影感运镜短片', icon: 'lucide:clapperboard', prompt: '请帮我设计一段电影感雨夜赛博街头的 5 秒一镜到底运镜提示词，并调用视频工具生成' },
  { label: '循环 GIF 表情包', icon: 'lucide:film', prompt: '请使用 gpt-image-2.6 生成一张可爱小恐龙开心挥手的循环 GIF 动图（output_format="gif"）' },
  { label: '扩写专业提示词', icon: 'lucide:wand-sparkles', prompt: '请帮我将以下简单想法扩写为专业中英双语 AI 生图与视频运镜提示词方案：' },
]

function applyHeroStarter(promptText: string) {
  agentDraft.value = promptText
  void nextTick(() => {
    resizeAgentComposer()
    const el = agentInputEl.value
    if (el) {
      el.focus()
      const end = el.value.length
      el.setSelectionRange(end, end)
    }
  })
}

function resizeAgentComposer() {
  const el = agentInputEl.value
  if (!el) return
  const stickBottom = isNearBottom()
  const isMobile = typeof window !== 'undefined' && window.innerWidth <= 820
  const minH = isMobile ? 26 : 28
  const maxH = isMobile ? 120 : 150
  const prevH = el.offsetHeight
  if (!agentDraft.value) {
    if (prevH !== minH) el.style.height = `${minH}px`
    el.style.overflowY = 'hidden'
    return
  }
  el.style.height = '0px'
  const fullScrollH = el.scrollHeight
  const nextH = Math.min(maxH, Math.max(minH, fullScrollH))
  el.style.height = `${nextH}px`
  el.style.overflowY = fullScrollH > maxH ? 'auto' : 'hidden'
  if (stickBottom && nextH !== prevH) {
    requestAnimationFrame(() => scrollAgentToBottom(false))
  }
}

function attachAgentAsset(asset: Record<string, any>) {
  if (!agentAttachedAssets.value.some((a) => a.id === asset.id)) {
    agentAttachedAssets.value = [...agentAttachedAssets.value, asset]
  }
  agentAssetPickerOpen.value = false
}

function removeAgentAsset(id: string) {
  agentAttachedAssets.value = agentAttachedAssets.value.filter((a) => a.id !== id)
}

async function deleteQuickReferenceAsset(asset: Record<string, any>) {
  const id = String(asset?.id || '').trim()
  if (!id) return
  const isVid = asset?.media_type === 'video'
  if (!isImgBroken(asset)) {
    const ok = await requestConfirmation({
      title: isVid ? '永久删除该视频？' : '永久删除该作品？',
      message: `将从本地作品库移除「${asset?.name || id}」，删除后不可恢复。`,
      confirmLabel: '删除',
      tone: 'danger',
    })
    if (!ok) return
  }
  boardAssets.value = boardAssets.value.filter((item) => String(item.id) !== id)
  galleryItems.value = galleryItems.value.filter((item) => String(item.id) !== id)
  gallerySelectedIds.delete(id)
  delete uploadedAgentAssets[id]
  removeAgentAsset(id)
  removeVideoImageByAssetId(id)
  removeVideoClipByAssetId(id)
  if (!boardImageAssets.value.length) {
    agentAssetPickerOpen.value = false
    imageAssetPickerOpen.value = false
    videoAssetPickerOpen.value = false
  }
  if (!boardVideoAssets.value.length) {
    videoVideoAssetPickerOpen.value = false
  }
  try {
    await api('/api/gallery/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', scope: 'ids', ids: [id], exclude_ids: [] }),
    })
    brokenAssetIds.delete(id)
    await Promise.all([loadBoardAssets(), loadStorage(), loadJobHistory(true)])
    showToast('success', isVid ? '已删除该视频' : '已删除该作品')
  } catch (error: any) {
    await loadBoardAssets()
    showToast('error', error?.message || '删除引用失败')
  }
}

type SlashCommandOption = {
  cmd: string
  keywords: string
  icon: string
  desc: string
  template: string
}

const AGENT_SLASH_COMMANDS: SlashCommandOption[] = [
  { cmd: '/生图', keywords: 'image draw 图 画 海报', icon: 'lucide:image', desc: '调用图像模型生成高清画作', template: '请调用生图工具生成画面：' },
  { cmd: '/四图并发', keywords: 'batch 4 多图 并发 方案', icon: 'lucide:layout-grid', desc: '一次并发生成 4 张不同构图方案', template: '请调用生图工具并发生成 4 张（count=4）：' },
  { cmd: '/识视频', keywords: 'video analyze 识视频 视频分析 分镜', icon: 'lucide:video', desc: '上传 MP4 或粘贴 YouTube 链接分析运镜与分镜', template: '请观看并详细拆解这段视频的分镜结构、镜头运动、光影色调与复刻提示词：' },
  { cmd: '/图层拆解', keywords: 'layer png 透明 分层 banana3', icon: 'lucide:layers', desc: '拆解画面为独立分层透明 PNG 素材', template: '请调用生图工具将画面拆解为独立分层透明 PNG 图层（主体、装饰与背景分离）：' },
  { cmd: '/无损超分', keywords: 'upscale 4k 8k 超分 放大', icon: 'lucide:maximize-2', desc: '对原图或视频执行高清无损超分放大', template: '请对当前参考素材执行高清超分放大：' },
  { cmd: '/动图GIF', keywords: 'gif 动图 表情包 循环', icon: 'lucide:film', desc: '生成循环 GIF 动图', template: '请调用生图工具生成 GIF 循环动图（output_format="gif"）：' },
  { cmd: '/矢量SVG', keywords: 'svg 矢量 logo 图标', icon: 'lucide:wand-sparkles', desc: '生成可缩放 SVG 矢量图', template: '请调用生图工具生成 SVG 矢量图标或插画（output_format="svg"）：' },
  { cmd: '/转视频', keywords: 'video 视频 运镜 动画', icon: 'lucide:clapperboard', desc: '调用视频模型创作运镜短片', template: '请调用视频生成工具创作视频：' },
  { cmd: '/润色提示词', keywords: 'prompt 提示词 扩写 润色', icon: 'lucide:sparkles', desc: '将简单想法扩写为专业生图与视频运镜提示词', template: '请帮我将以下画面想法扩写润色为高质量 AI 生图与视频运镜提示词（先输出提示词方案，暂不直接调用生成）：' },
  { cmd: '/联网搜索', keywords: 'search web 搜索 联网 资讯', icon: 'lucide:search', desc: '实时检索最新网页信息并整理要点', template: '请联网搜索并整理最新信息：' },
]

const slashMenuIndex = ref(0)
const slashDismissedDraft = ref('')
const renamingSessionId = ref('')
const renameSessionDraft = ref('')
const editingUserMsgId = ref('')
const editingUserText = ref('')
const editingUserAssetIds = ref<string[]>([])
const copiedChatMsgId = ref('')
const activeTappedMsgId = ref('')
const retryModelMenuMsgId = ref('')
const msgMoreSubView = ref<'actions' | 'models'>('actions')
const msgMoreFromActions = ref(false)
const retryMenuFloatingStyle = ref<Record<string, string>>({})
let copiedChatMsgTimer: ReturnType<typeof setTimeout> | null = null

const latestAssistantMsgId = computed<string>(() => {
  const msgs = activeAgentSession.value?.messages
  if (!Array.isArray(msgs) || !msgs.length) return ''
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    if (msgs[i]?.role !== 'user' && msgs[i]?.id) return String(msgs[i].id)
  }
  return ''
})

const activeMoreMenuMsg = computed<Record<string, any> | null>(() => {
  const id = retryModelMenuMsgId.value
  if (!id) return null
  const msgs = activeAgentSession.value?.messages
  if (!Array.isArray(msgs)) return null
  return msgs.find((m: any) => String(m?.id) === id) || null
})

function closeMsgMoreMenu() {
  retryModelMenuMsgId.value = ''
  msgMoreSubView.value = 'actions'
  msgMoreFromActions.value = false
}

function onTapMessageBubble(msgId: string) {
  if (windowWidth.value > 820) return
  if (window.getSelection?.()?.toString().trim()) return
  const id = String(msgId || '')
  activeTappedMsgId.value = activeTappedMsgId.value === id ? '' : id
}

function onTapAssistantBody(msgId: string, ev: MouseEvent) {
  if (windowWidth.value > 820) return
  if (window.getSelection?.()?.toString().trim()) return
  const target = ev.target as HTMLElement | null
  if (target?.closest('button, a, input, textarea, video, img, .ka-plan-card, .ka-think-box, .ka-tool-list, .ka-msg-toolbar, .ka-md-codehead')) {
    return
  }
  const id = String(msgId || '')
  if (id === latestAssistantMsgId.value) return
  activeTappedMsgId.value = activeTappedMsgId.value === id ? '' : id
}

function onAgentScrollBlankClick(ev: MouseEvent) {
  if (retryModelMenuMsgId.value) closeMsgMoreMenu()
  const target = ev.target as HTMLElement | null
  if (!target?.closest('.ka-user-bubble, .ka-agent-body, .ka-msg-toolbar')) {
    activeTappedMsgId.value = ''
  }
}

function onGlobalPointerDown(ev: PointerEvent) {
  if (!retryModelMenuMsgId.value || windowWidth.value <= 820) return
  const target = ev.target as HTMLElement | null
  if (!target) return
  if (msgMorePopoverEl.value?.contains(target)) return
  if (target.closest('.ka-msg-more-trigger')) return
  closeMsgMoreMenu()
}

const filteredSlashCommands = computed<SlashCommandOption[]>(() => {
  const raw = agentDraft.value
  if (!raw.startsWith('/') || raw === slashDismissedDraft.value) return []
  if (/[\s\n]/.test(raw)) return []
  const kw = raw.slice(1).trim().toLowerCase()
  if (!kw) return AGENT_SLASH_COMMANDS
  return AGENT_SLASH_COMMANDS.filter((item) => (
    item.cmd.toLowerCase().includes(kw)
    || item.keywords.toLowerCase().includes(kw)
    || item.desc.toLowerCase().includes(kw)
  ))
})

const slashMenuVisible = computed(() => !isAgentRunning.value && filteredSlashCommands.value.length > 0)

watch(filteredSlashCommands, (list) => {
  if (slashMenuIndex.value >= list.length) slashMenuIndex.value = 0
})

watch(agentDraft, (val) => {
  if (slashDismissedDraft.value && val !== slashDismissedDraft.value) {
    slashDismissedDraft.value = ''
  }
})

function applySlashCommand(cmd: SlashCommandOption) {
  agentDraft.value = cmd.template
  slashDismissedDraft.value = ''
  void nextTick(() => {
    resizeAgentComposer()
    const el = agentInputEl.value
    if (el) {
      el.focus()
      const end = el.value.length
      el.setSelectionRange(end, end)
    }
  })
}

const retryModelOptions = computed<SelectOption[]>(() => (
  agentEngine.value === 'api' ? agentModelSelectOptions.value : cliModelSelectOptions.value
))

function openMsgMoreMenu(msgId: string, ev?: MouseEvent, initialView: 'actions' | 'models' = 'actions') {
  if (retryModelMenuMsgId.value === msgId && msgMoreSubView.value === initialView) {
    closeMsgMoreMenu()
    return
  }
  msgMoreSubView.value = initialView
  msgMoreFromActions.value = false
  if (ev && typeof window !== 'undefined' && window.innerWidth > 820) {
    const btn = (ev.currentTarget as HTMLElement | null) || (ev.target as HTMLElement | null)
    const rect = btn?.getBoundingClientRect()
    if (rect) {
      const menuWidth = initialView === 'models' ? 252 : 212
      const left = Math.max(10, Math.min(rect.left, window.innerWidth - menuWidth - 10))
      if (rect.top - 16 >= 230) {
        retryMenuFloatingStyle.value = {
          position: 'fixed',
          left: `${Math.round(left)}px`,
          bottom: `${Math.round(window.innerHeight - rect.top + 6)}px`,
          top: 'auto',
          zIndex: '295',
        }
      } else {
        retryMenuFloatingStyle.value = {
          position: 'fixed',
          left: `${Math.round(left)}px`,
          top: `${Math.round(rect.bottom + 6)}px`,
          bottom: 'auto',
          zIndex: '295',
        }
      }
    }
  }
  retryModelMenuMsgId.value = msgId
}

function onAgentKeydown(event: KeyboardEvent) {
  if (slashMenuVisible.value) {
    const list = filteredSlashCommands.value
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      slashMenuIndex.value = (slashMenuIndex.value + 1) % list.length
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      slashMenuIndex.value = (slashMenuIndex.value - 1 + list.length) % list.length
      return
    }
    if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      const picked = list[slashMenuIndex.value] || list[0]
      if (picked) applySlashCommand(picked)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      slashDismissedDraft.value = agentDraft.value
      return
    }
  }
  if (event.key === 'ArrowUp' && !agentDraft.value && !event.isComposing) {
    const msgs = activeAgentSession.value?.messages || []
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      if (msgs[i]?.role === 'user' && String(msgs[i]?.content || '').trim()) {
        event.preventDefault()
        agentDraft.value = String(msgs[i].content)
        void nextTick(() => resizeAgentComposer())
        return
      }
    }
  }
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    if (!isAgentRunning.value && (agentDraft.value.trim() || agentAttachedAssets.value.length)) submitAgentTurn()
  }
}

function submitAgentTurn() {
  const hasOnlyVideos = agentAttachedAssets.value.length > 0 && agentAttachedAssets.value.every((a) => a.media_type === 'video')
  const text = agentDraft.value.trim() || (agentAttachedAssets.value.length ? (hasOnlyVideos ? '请帮我观看并分析这段视频的画面内容、运镜节奏与细节' : '请帮我分析这份参考素材') : '')
  if (!text || isAgentRunning.value) return
  const assetIds = agentAttachedAssets.value.map((a) => String(a.id))
  agentDraft.value = ''
  agentAttachedAssets.value = []
  agentAssetPickerOpen.value = false
  activeTappedMsgId.value = ''
  closeMsgMoreMenu()
  void nextTick(() => resizeAgentComposer())
  void sendAgentMessage({ message: text, assetIds })
}

function scrollAgentToBottom(smooth = true) {
  const el = agentScrollEl.value
  if (!el) return
  if (!smooth) {
    el.scrollTop = el.scrollHeight
    return
  }
  el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
}

function isNearBottom() {
  const el = agentScrollEl.value
  if (!el) return true
  return el.scrollHeight - el.scrollTop - el.clientHeight < 140
}

let agentStreamUnsub: (() => void) | null = null
let streamRafId = 0
const streamSmoothBuffer = {
  sessionId: '',
  messageId: '',
  targetContent: '',
  shownContent: '',
  targetThinking: '',
  shownThinking: '',
}

function stopAgentStreamClient() {
  if (agentStreamUnsub) {
    agentStreamUnsub()
    agentStreamUnsub = null
  }
  if (streamRafId) {
    window.cancelAnimationFrame(streamRafId)
    streamRafId = 0
  }
  if (agentPollTimer) {
    clearTimeout(agentPollTimer)
    agentPollTimer = undefined
  }
}

function resetStreamSmoothBuffer() {
  streamSmoothBuffer.sessionId = ''
  streamSmoothBuffer.messageId = ''
  streamSmoothBuffer.targetContent = ''
  streamSmoothBuffer.shownContent = ''
  streamSmoothBuffer.targetThinking = ''
  streamSmoothBuffer.shownThinking = ''
}

function stepStreamSmoothFrame() {
  streamRafId = 0
  const sess = activeAgentSession.value
  if (!sess || sess.id !== streamSmoothBuffer.sessionId) return
  const msg = (sess.messages || []).find((m: any) => m.id === streamSmoothBuffer.messageId)
  if (!msg) return
  const stick = isNearBottom()
  let needsMore = false

  const tTarget = streamSmoothBuffer.targetThinking
  if (streamSmoothBuffer.shownThinking !== tTarget) {
    if (!tTarget.startsWith(streamSmoothBuffer.shownThinking)) {
      streamSmoothBuffer.shownThinking = tTarget
    } else {
      const rem = tTarget.length - streamSmoothBuffer.shownThinking.length
      const step = Math.max(3, Math.ceil(rem * 0.34))
      streamSmoothBuffer.shownThinking = tTarget.slice(0, streamSmoothBuffer.shownThinking.length + step)
    }
    msg.thinking = streamSmoothBuffer.shownThinking
    if (streamSmoothBuffer.shownThinking.length < tTarget.length) needsMore = true
  }

  const cTarget = streamSmoothBuffer.targetContent
  if (streamSmoothBuffer.shownContent !== cTarget) {
    if (!cTarget.startsWith(streamSmoothBuffer.shownContent)) {
      streamSmoothBuffer.shownContent = cTarget
    } else {
      const rem = cTarget.length - streamSmoothBuffer.shownContent.length
      const step = Math.max(2, Math.ceil(rem * 0.28))
      streamSmoothBuffer.shownContent = cTarget.slice(0, streamSmoothBuffer.shownContent.length + step)
    }
    msg.content = streamSmoothBuffer.shownContent
    if (streamSmoothBuffer.shownContent.length < cTarget.length) needsMore = true
  }

  if (stick) scrollAgentToBottom(false)
  if (needsMore && msg.status === 'streaming') {
    streamRafId = window.requestAnimationFrame(stepStreamSmoothFrame)
  }
}

function ensureStreamRaf() {
  if (!streamRafId && typeof window !== 'undefined') {
    streamRafId = window.requestAnimationFrame(stepStreamSmoothFrame)
  }
}

function syncJobsFromSession(sess: Record<string, any>) {
  for (const msg of sess.messages || []) {
    for (const jref of msg.jobs || []) {
      if (jref?.id) {
        if (!agentJobsById[jref.id]) void refreshAgentJobCard(jref.id)
        else if (['queued', 'running'].includes(agentJobsById[jref.id].status)) startPollingJob(jref.id)
      }
    }
  }
}

function applyFullSessionUpdate(sess: Record<string, any>, shouldStick: boolean) {
  const cur = activeAgentSession.value
  if (!cur || cur.id !== sess.id) {
    activeAgentSession.value = sess
  } else {
    cur.title = sess.title
    cur.pinned = sess.pinned
    cur.status = sess.status
    cur.model = sess.model
    cur.engine = sess.engine
    cur.reasoning_effort = sess.reasoning_effort
    cur.updated_at = sess.updated_at
    const incomingMsgs: Array<Record<string, any>> = Array.isArray(sess.messages) ? sess.messages : []
    const curMsgs: Array<Record<string, any>> = Array.isArray(cur.messages) ? cur.messages : []
    if (curMsgs.length === incomingMsgs.length && curMsgs.every((m, idx) => m.id === incomingMsgs[idx]?.id)) {
      incomingMsgs.forEach((im, idx) => Object.assign(curMsgs[idx], im))
    } else {
      cur.messages = incomingMsgs
    }
  }
  syncJobsFromSession(sess)
  if (shouldStick) void nextTick(() => scrollAgentToBottom(false))
}

async function finishAgentStreamLifecycle(status: string, shouldStick: boolean) {
  stopAgentStreamClient()
  resetStreamSmoothBuffer()
  if (status === 'awaiting_approval') {
    sendingAgent.value = false
    agentInspectorOpen.value = true
    await loadAgentSessions()
    if (shouldStick) void nextTick(() => scrollAgentToBottom(true))
    return
  }
  sendingAgent.value = false
  await Promise.all([loadAgentSessions(), loadJobHistory(true), loadBoardAssets()])
  if (shouldStick) void nextTick(() => scrollAgentToBottom(false))
  setTimeout(() => {
    void loadAgentSessions()
  }, 2400)
}

async function subscribeToAgentSession(sessionId: string) {
  stopAgentStreamClient()
  resetStreamSmoothBuffer()
  const rt = await getRuntime()
  agentStreamUnsub = rt.subscribeAgentSession(sessionId, (ev: AgentStreamEvent) => {
    if (ev.type === 'stream_error') {
      stopAgentStreamClient()
      void pollAgentSession(sessionId)
      return
    }
    const shouldStick = isNearBottom()
    if (ev.type === 'message_patch' && ev.message_id && ev.patch) {
      const cur = activeAgentSession.value
      if (!cur || cur.id !== sessionId) return
      if (ev.session_status) cur.status = ev.session_status
      const target = (cur.messages || []).find((m: any) => m.id === ev.message_id)
      if (!target) return
      if (streamSmoothBuffer.sessionId !== sessionId || streamSmoothBuffer.messageId !== ev.message_id) {
        streamSmoothBuffer.sessionId = sessionId
        streamSmoothBuffer.messageId = ev.message_id
        streamSmoothBuffer.shownContent = String(target.content || '')
        streamSmoothBuffer.shownThinking = String(target.thinking || '')
      }
      streamSmoothBuffer.targetContent = String(ev.patch.content ?? target.content ?? '')
      streamSmoothBuffer.targetThinking = String(ev.patch.thinking ?? target.thinking ?? '')
      const { content: _c, thinking: _t, ...metaPatch } = ev.patch
      Object.assign(target, metaPatch)
      if (Array.isArray(metaPatch.jobs)) {
        for (const jref of metaPatch.jobs) {
          if (jref?.id && !agentJobsById[jref.id]) void refreshAgentJobCard(jref.id)
        }
      }
      if (target.status !== 'streaming') {
        target.content = streamSmoothBuffer.targetContent
        target.thinking = streamSmoothBuffer.targetThinking
        if (shouldStick) void nextTick(() => scrollAgentToBottom(false))
      } else {
        ensureStreamRaf()
      }
      if (ev.session_status && ev.session_status !== 'running') {
        target.content = streamSmoothBuffer.targetContent
        target.thinking = streamSmoothBuffer.targetThinking
        void finishAgentStreamLifecycle(ev.session_status, shouldStick)
      }
      return
    }
    if (ev.type === 'full_session' && ev.session) {
      if (streamRafId) {
        window.cancelAnimationFrame(streamRafId)
        streamRafId = 0
      }
      if (activeAgentSession.value?.id === sessionId) {
        applyFullSessionUpdate(ev.session, shouldStick)
      }
      const st = String(ev.session_status || ev.session.status || 'idle')
      if (st !== 'running') {
        void finishAgentStreamLifecycle(st, shouldStick)
      }
    }
  })
}

async function stopAgentTurn() {
  const sid = activeAgentSession.value?.id
  if (!sid) {
    sendingAgent.value = false
    return
  }
  stopAgentStreamClient()
  resetStreamSmoothBuffer()
  try {
    const sess = await api(`/api/agent/sessions/${sid}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    if (sess?.messages) applyFullSessionUpdate(sess, false)
    sendingAgent.value = false
    await loadAgentSessions()
  } catch (error: any) {
    sendingAgent.value = false
    showToast('error', error.message)
  }
}

async function openAgentSession(sessionId: string) {
  if (activeAgentSession.value?.id === sessionId && !pendingSessionId.value) {
    if (typeof window !== 'undefined' && window.innerWidth <= 960) {
      agentSidebarOpen.value = false
    }
    return
  }
  const reqSeq = ++openSessionReqSeq
  pendingSessionId.value = sessionId
  delayedLoadingSessionId.value = ''
  if (sessionSwitchDelayTimer !== null) window.clearTimeout(sessionSwitchDelayTimer)
  sessionSwitchDelayTimer = window.setTimeout(() => {
    sessionSwitchDelayTimer = null
    if (reqSeq === openSessionReqSeq && pendingSessionId.value === sessionId) {
      delayedLoadingSessionId.value = sessionId
    }
  }, 260)
  try {
    stopAgentStreamClient()
    resetStreamSmoothBuffer()
    editingUserMsgId.value = ''
    activeTappedMsgId.value = ''
    closeMsgMoreMenu()
    if (typeof window !== 'undefined' && window.innerWidth <= 960) {
      agentSidebarOpen.value = false
    }
    const sess = await api(`/api/agent/sessions/${sessionId}`)
    if (reqSeq !== openSessionReqSeq) return
    activeAgentSession.value = sess
    if (sess?.engine === 'api') {
      agentEngine.value = 'api'
      if (sess.reasoning_effort) agentReasoningEffort.value = String(sess.reasoning_effort)
    } else if (['codex', 'claude', 'agy'].includes(String(sess?.engine || ''))) {
      const rt = agentRuntimes.value.find((r) => r.id === sess.engine && r.available)
      if (rt) {
        agentEngine.value = sess.engine
        syncCliModelAndEffort(sess.engine)
        const savedMsgModel = cleanMsgModelLabel(sess.model)
        if (savedMsgModel) cliAgentModel.value = savedMsgModel
        if (sess.reasoning_effort) agentReasoningEffort.value = String(sess.reasoning_effort)
      }
    }
    sendingAgent.value = sess.status === 'running'
    syncJobsFromSession(sess)
    void nextTick(() => scrollAgentToBottom(false))
    if (sess.status === 'running') void subscribeToAgentSession(sessionId)
  } catch (error: any) {
    if (reqSeq === openSessionReqSeq) showToast('error', error.message)
  } finally {
    if (reqSeq === openSessionReqSeq) {
      clearSessionSwitchTimers()
    }
  }
}

async function deleteAgentSession(sessionId: string) {
  try {
    if (activeAgentSession.value?.id === sessionId) {
      stopAgentStreamClient()
      resetStreamSmoothBuffer()
    }
    await api(`/api/agent/sessions/${sessionId}/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    if (activeAgentSession.value?.id === sessionId) {
      activeAgentSession.value = null
      sendingAgent.value = false
    }
    await loadAgentSessions()
  } catch (error: any) {
    showToast('error', error.message)
  }
}

function startRenameAgentSession(sess: Record<string, any>) {
  renamingSessionId.value = String(sess.id)
  renameSessionDraft.value = String(sess.title || '新对话')
  void nextTick(() => {
    const input = document.querySelector<HTMLInputElement>('.ka-session-rename-input')
    input?.focus()
    input?.select()
  })
}

function cancelRenameAgentSession() {
  renamingSessionId.value = ''
  renameSessionDraft.value = ''
}

async function commitRenameAgentSession(sess: Record<string, any>) {
  if (renamingSessionId.value !== sess.id) return
  const clean = renameSessionDraft.value.trim().slice(0, 48)
  renamingSessionId.value = ''
  if (!clean || clean === String(sess.title || '').trim()) return
  try {
    const res = await api(`/api/agent/sessions/${sess.id}/mutate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'rename', title: clean }),
    })
    sess.title = clean
    if (activeAgentSession.value && activeAgentSession.value.id === sess.id && res?.session) {
      activeAgentSession.value.title = res.session.title
    }
    await loadAgentSessions()
  } catch (error: any) {
    showToast('error', error.message)
  }
}

async function togglePinAgentSession(sess: Record<string, any>) {
  try {
    const res = await api(`/api/agent/sessions/${sess.id}/mutate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pin' }),
    })
    if (activeAgentSession.value && activeAgentSession.value.id === sess.id && res?.session) {
      activeAgentSession.value.pinned = res.session.pinned
    }
    await loadAgentSessions()
  } catch (error: any) {
    showToast('error', error.message)
  }
}

function startEditUserMessage(msg: Record<string, any>) {
  editingUserMsgId.value = String(msg.id)
  editingUserText.value = String(msg.content || '')
  editingUserAssetIds.value = Array.isArray(msg.asset_ids) ? msg.asset_ids.map(String) : []
  void nextTick(() => {
    const el = document.querySelector<HTMLTextAreaElement>('.ka-user-edit-textarea')
    el?.focus()
  })
}

function cancelEditUserMessage() {
  editingUserMsgId.value = ''
  editingUserText.value = ''
  editingUserAssetIds.value = []
}

function removeEditingUserAsset(assetId: string) {
  editingUserAssetIds.value = editingUserAssetIds.value.filter((id) => id !== assetId)
}

async function submitEditUserMessage(msg: Record<string, any>) {
  const clean = editingUserText.value.trim()
  if (!clean) return
  const targetId = String(msg.id)
  const assetIds = [...editingUserAssetIds.value]
  cancelEditUserMessage()
  await sendAgentMessage({
    message: clean,
    assetIds,
    turnAction: 'edit',
    targetMessageId: targetId,
  })
}

async function retractUserMessage(msg: Record<string, any>) {
  const sid = activeAgentSession.value?.id
  if (!sid) return
  try {
    stopAgentStreamClient()
    resetStreamSmoothBuffer()
    const res = await api(`/api/agent/sessions/${sid}/mutate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'truncate_from', message_id: msg.id }),
    })
    sendingAgent.value = false
    if (res?.session) activeAgentSession.value = res.session
    const ret = res?.retracted || {}
    if (ret.content) agentDraft.value = String(ret.content)
    if (Array.isArray(ret.asset_ids) && ret.asset_ids.length) {
      const restored = ret.asset_ids
        .map((id: string) => assetById(String(id)))
        .filter(Boolean)
      if (restored.length) agentAttachedAssets.value = restored
    }
    await loadAgentSessions()
    void nextTick(() => {
      resizeAgentComposer()
      agentInputEl.value?.focus()
    })
    showToast('info', '已撤回该轮对话并回填至输入框')
  } catch (error: any) {
    showToast('error', error.message)
  }
}

async function copyChatMessageText(msg: Record<string, any>) {
  const text = String(msg?.content || '').trim()
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    copiedChatMsgId.value = String(msg.id)
    if (copiedChatMsgTimer) clearTimeout(copiedChatMsgTimer)
    copiedChatMsgTimer = setTimeout(() => {
      if (copiedChatMsgId.value === String(msg.id)) copiedChatMsgId.value = ''
    }, 1800)
    showToast('success', '已复制消息内容')
  } catch {
    copyPrompt(text)
  }
}

async function deleteChatMessage(msg: Record<string, any>, pair = false) {
  const sid = activeAgentSession.value?.id
  if (!sid || isAgentRunning.value) return
  try {
    const res = await api(`/api/agent/sessions/${sid}/mutate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_message', message_id: msg.id, pair }),
    })
    if (res?.session) activeAgentSession.value = res.session
    await loadAgentSessions()
    showToast('info', pair ? '已删除该轮问答' : '已删除该条回复')
  } catch (error: any) {
    showToast('error', error.message)
  }
}

async function branchFromChatMessage(msg: Record<string, any>) {
  const sid = activeAgentSession.value?.id
  if (!sid) return
  try {
    const res = await api(`/api/agent/sessions/${sid}/mutate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'branch_from', message_id: msg.id }),
    })
    if (res?.session) {
      stopAgentStreamClient()
      resetStreamSmoothBuffer()
      sendingAgent.value = false
      activeAgentSession.value = res.session
      syncJobsFromSession(res.session)
      await loadAgentSessions()
      showToast('success', `已从此处创建分支对话「${res.session.title}」`)
    }
  } catch (error: any) {
    showToast('error', error.message)
  }
}

async function regenerateAssistantMessage(
  msg: Record<string, any>,
  overrideModel?: { model: string; connectionId?: string },
) {
  if (isAgentRunning.value) return
  closeMsgMoreMenu()
  if (overrideModel) {
    if (agentEngine.value === 'api') {
      agentModel.value = overrideModel.model
      if (overrideModel.connectionId) agentConnectionId.value = overrideModel.connectionId
    } else {
      cliAgentModel.value = overrideModel.model
    }
  }
  await sendAgentMessage({
    message: '',
    assetIds: [],
    turnAction: 'regenerate',
    targetMessageId: String(msg.id),
  })
}

function regenerateWithModelOption(msg: Record<string, any>, opt: SelectOption) {
  if (agentEngine.value === 'api') {
    const { connectionId, model } = decodeScopedModel(opt.value)
    void regenerateAssistantMessage(msg, { model, connectionId })
  } else {
    void regenerateAssistantMessage(msg, { model: String(opt.value) })
  }
}

async function continueAssistantMessage(msg: Record<string, any>) {
  if (isAgentRunning.value) return
  closeMsgMoreMenu()
  await sendAgentMessage({
    message: '',
    assetIds: [],
    turnAction: 'continue',
    targetMessageId: String(msg.id),
  })
}

async function refreshAgentJobCard(jobId: string) {
  try {
    const j = await api(`/api/jobs/${jobId}`)
    agentJobsById[jobId] = j
    if (['queued', 'running'].includes(j.status)) startPollingJob(jobId)
  } catch {}
}

async function sendAgentMessage(payload: {
  message: string
  assetIds: string[]
  turnAction?: 'send' | 'edit' | 'regenerate' | 'continue'
  targetMessageId?: string
}) {
  if (agentEngine.value === 'api') {
    if (!hasAnyReadyKey.value) {
      openSettings('connections')
      showToast('warning', '请先配置 API 密钥')
      return
    }
    if (!agentModel.value) {
      openSettings('connections')
      showToast('warning', '当前密钥暂无可用对话模型，请添加对话密钥')
      return
    }
  } else {
    const rt = agentRuntimes.value.find((r) => r.id === agentEngine.value)
    if (!rt?.available) {
      openCliEngineSetup(agentEngine.value)
      return
    }
  }
  try {
    stopAgentStreamClient()
    resetStreamSmoothBuffer()
    sendingAgent.value = true
    const turnAction = payload.turnAction || 'send'
    const sess = await api('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: activeAgentSession.value?.id || '',
        turn_action: turnAction,
        ...(payload.targetMessageId ? { target_message_id: payload.targetMessageId } : {}),
        engine: agentEngine.value,
        model: agentEngine.value === 'api' ? agentModel.value : (cliAgentModel.value || activeCliRuntime.value?.default_model || ''),
        reasoning_effort: agentReasoningEffort.value || 'auto',
        connection_id: agentConnectionId.value || '',
        message: payload.message,
        asset_ids: payload.assetIds,
        auto_approve: agentApprovalMode.value === 'auto',
        preferred_image_model: form.model || '',
        preferred_image_connection_id: form.connection_id || '',
        preferred_video_model: videoForm.model || '',
        preferred_video_connection_id: videoForm.connection_id || '',
      }),
    })
    activeAgentSession.value = sess
    await loadAgentSessions()
    if (turnAction !== 'continue') {
      void nextTick(() => scrollAgentToBottom(true))
    }
    void subscribeToAgentSession(sess.id)
  } catch (error: any) {
    showToast('error', error.message)
    sendingAgent.value = false
  }
}

async function pollAgentSession(sessionId: string) {
  try {
    const shouldStick = isNearBottom()
    const sess = await api(`/api/agent/sessions/${sessionId}`)
    if (activeAgentSession.value?.id === sessionId) {
      applyFullSessionUpdate(sess, shouldStick)
    }
    if (sess.status === 'running') {
      if (agentPollTimer) clearTimeout(agentPollTimer)
      agentPollTimer = setTimeout(() => void pollAgentSession(sessionId), 120)
      return
    }
    await finishAgentStreamLifecycle(String(sess.status || 'idle'), shouldStick)
  } catch {
    sendingAgent.value = false
  }
}

// Job Polling
function startPollingJob(jobId: string) {
  if (!jobId || pollingJobIds.has(jobId)) return
  pollingJobIds.add(jobId)
  void pollJob(jobId)
}

async function pollJob(jobId: string, pollErrors = 0) {
  try {
    const updated = await api(`/api/jobs/${jobId}`)
    agentJobsById[jobId] = updated
    upsertJobHistory(updated)
    if (job.value?.id === jobId) {
      job.value = updated
      const jobStartMs = Date.parse(updated.started_at || updated.created_at || '') || startedAt.value
      if (['queued', 'running'].includes(updated.status)) {
        elapsed.value = Math.max(0, Math.round((Date.now() - jobStartMs) / 1000))
      } else {
        elapsed.value = Math.round(Number(updated.result?.duration_seconds) || Math.max(0, (Date.now() - jobStartMs) / 1000))
      }
    }
    if (videoJob.value?.id === jobId) {
      videoJob.value = updated
      const vidStartMs = Date.parse(updated.started_at || updated.created_at || '') || videoStartedAt.value
      if (['queued', 'running'].includes(updated.status)) {
        videoElapsed.value = Math.max(0, Math.round((Date.now() - vidStartMs) / 1000))
      } else {
        videoElapsed.value = Math.round(Number(updated.result?.duration_seconds) || Math.max(0, (Date.now() - vidStartMs) / 1000))
      }
    }
    if (['queued', 'running'].includes(updated.status)) {
      setTimeout(() => void pollJob(jobId, 0), updated.media_type === 'video' ? 2500 : 1200)
      return
    }
    pollingJobIds.delete(jobId)
    void Promise.all([loadBoardAssets(), loadStorage(), loadJobHistory(true)])
    if (activeView.value === 'gallery') void resetGallery()
  } catch {
    if (pollErrors < 3) {
      setTimeout(() => void pollJob(jobId, pollErrors + 1), 2000)
      return
    }
    pollingJobIds.delete(jobId)
    submitting.value = false
    videoSubmitting.value = false
  }
}

function dismissBatchFailure(failureKey: string) {
  dismissedFailureKeys.add(failureKey)
  persistDismissedFailures()
  if (job.value && stageBatchImageCount.value === 0 && !['queued', 'running'].includes(job.value.status) && visibleBatchFailures.value.length === 0) {
    job.value = null
  }
}

function dismissAllCurrentJobErrors() {
  for (const f of visibleBatchFailures.value) {
    dismissedFailureKeys.add(f.key)
  }
  persistDismissedFailures()
  if (stageBatchImageCount.value === 0) {
    job.value = null
  }
}

async function retryFailedBatchSlot(failureKey: string) {
  const currentJob = job.value
  if (!currentJob || isImageSubmitLocked.value || ['queued', 'running'].includes(String(currentJob.status || ''))) return
  dismissedFailureKeys.add(failureKey)
  persistDismissedFailures()
  try {
    submitting.value = true
    const qualities = modelQualityOptions(currentJob.model || form.model)
    const created: Job = await api('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        continue_job_id: currentJob.id,
        media_type: 'image',
        connection_id: currentJob.connection_id || form.connection_id,
        model: currentJob.model || form.model,
        prompt: currentJob.prompt || form.prompt,
        size: currentJob.size || form.size,
        aspect_ratio: currentJob.aspect_ratio || '',
        image_size: currentJob.image_size || '',
        submitted_aspect_ratio: currentJob.submitted_aspect_ratio || currentJob.aspect_ratio || '',
        submitted_image_size: currentJob.submitted_image_size || currentJob.image_size || '',
        quality: (qualities.length && form.quality !== 'auto') ? form.quality : '',
        count: 1,
        concurrency: 1,
        timeout: requestTimeout.value,
        retries: networkRetries.value,
      }),
    })
    job.value = created
    startedAt.value = Date.now()
    elapsed.value = 0
    upsertJobHistory(created)
    startPollingJob(created.id)
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    submitting.value = false
  }
}

async function deleteHistoryJobById(jobId: string, silent = false) {
  try {
    await api(`/api/jobs/${jobId}/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    jobHistory.value = jobHistory.value.filter((item) => item.id !== jobId)
    if (job.value?.id === jobId) {
      job.value = null
      submitting.value = false
    }
    if (videoJob.value?.id === jobId) {
      videoJob.value = null
      videoSubmitting.value = false
    }
    if (!silent) showToast('success', '已移除该条创作记录')
  } catch (error: any) {
    if (!silent) showToast('error', error.message)
  }
}

function deleteHistoryJobItem(item: HistoryRecordItem) {
  void deleteHistoryJobById(item.id)
}

async function deleteHistoryJobIds(ids: string[]) {
  if (!ids.length) return
  for (const id of ids) {
    await deleteHistoryJobById(id, true)
  }
  showToast('success', `已清理 ${ids.length} 条创作记录`)
}

function deleteCurrentImageJob() {
  if (job.value?.id) void deleteHistoryJobById(job.value.id)
}

function deleteCurrentVideoJob() {
  if (videoJob.value?.id) void deleteHistoryJobById(videoJob.value.id)
}

async function refillFromImageHistory(item: HistoryRecordItem) {
  try {
    const full = await api(`/api/jobs/${item.id}`).catch(() => item)
    await reuseArtworkRecipe(full, false)
  } catch {
    if (item.full_prompt || item.prompt) form.prompt = String(item.full_prompt || item.prompt)
    if (item.model) {
      form.model = item.model
      normalizeModel()
    }
    mobileImagePane.value = 'controls'
    showToast('info', '已回填该记录的提示词与模型')
  }
}

async function refillFromVideoHistory(item: HistoryRecordItem) {
  const full = await api(`/api/jobs/${item.id}`).catch(() => item)
  if (full.prompt) videoForm.prompt = String(full.prompt)
  if (full.model) {
    videoForm.model = String(full.model)
    normalizeVideoModel()
  }
  if (full.aspect_ratio) videoForm.aspect_ratio = String(full.aspect_ratio)
  if (full.resolution) videoForm.resolution = String(full.resolution)
  if (full.seconds) videoForm.seconds = Number(full.seconds)
  mobileVideoPane.value = 'controls'
  showToast('info', '已回填该视频记录的完整提示词与参数')
}

function summaryFromJob(value: Job): JobSummary {
  const mediaType = value.media_type || value.result?.media_type || (value.result?.videos?.length ? 'video' : 'image')
  const firstImg = value.result?.images?.[0]
  const firstVid = value.result?.videos?.[0]
  const refCount = Number(value.reference_count ?? value.references?.length ?? value.reference_ids?.length ?? 0) || 0
  return {
    id: value.id,
    media_type: mediaType,
    name: deriveSmartJobTitle(value.prompt, value.name, mediaType),
    status: value.status,
    created_at: value.created_at,
    updated_at: value.updated_at || value.completed_at || value.created_at,
    model: value.model,
    prompt: String(value.prompt || '').slice(0, 140),
    full_prompt: String(value.prompt || ''),
    submitted_aspect_ratio: String(value.submitted_aspect_ratio || value.aspect_ratio || ''),
    submitted_image_size: String(value.submitted_image_size || value.image_size || ''),
    reference_count: refCount,
    count: Number(value.result?.requested ?? value.count) || 1,
    concurrency: Number(value.concurrency) || 1,
    succeeded: Number(value.result?.succeeded ?? value.result?.images?.length ?? 0),
    failed: Number(value.result?.failed ?? value.result?.failures?.length ?? 0),
    project_id: value.project_id || 'default',
    thumbnail_url: firstImg?.url || '',
    video_url: firstVid?.url || '',
    error: String(value.error || '').slice(0, 240),
  }
}

function upsertJobHistory(value: Job) {
  const summary = summaryFromJob(value)
  jobHistory.value = [summary, ...jobHistory.value.filter((item) => item.id !== summary.id)].slice(0, 50)
}

async function loadJobHistory(silent = false) {
  try {
    const data = await api('/api/jobs?limit=50')
    jobHistory.value = data.items || []
    for (const item of jobHistory.value) {
      if (['queued', 'running'].includes(item.status)) startPollingJob(item.id)
    }
  } catch (error: any) {
    if (!silent) showToast('error', error.message)
  }
}

async function restoreHistoryJob(item: JobSummary) {
  try {
    const restored = await api(`/api/jobs/${item.id}`)
    job.value = restored
    form.prompt = restored.prompt || ''
    if (restored.connection_id) form.connection_id = restored.connection_id
    if (restored.model) {
      form.model = restored.model
      normalizeModel()
    }
    restoreFormRatioAndSize(restored)
    form.count = Math.max(1, Number(restored.count) || 1)
    await loadReferencesIntoForm(Array.isArray(restored.references) ? restored.references : [], false)
    elapsed.value = Math.round(Number(restored.result?.duration_seconds) || 0)
    if (['queued', 'running'].includes(restored.status)) {
      startedAt.value = Date.parse(restored.started_at || restored.created_at || '') || Date.now()
      startPollingJob(restored.id)
    }
  } catch (error: any) {
    showToast('error', error.message)
  }
}

// Prompts
function preview(item: Prompt) {
  if (broken.has(item.id) || !item.preview) return ''
  return item.preview
}

function onPreviewError(item: Prompt) {
  broken.add(item.id)
}

async function loadLibrary(polling = false) {
  try {
    const wasSyncing = library.syncing
    Object.assign(library, await api('/api/library'))
    if (library.syncing) {
      if (libraryTimer) clearTimeout(libraryTimer)
      libraryTimer = setTimeout(() => void loadLibrary(true), 1400)
    } else if (polling && wasSyncing) {
      await resetPrompts()
    }
  } catch {}
}

async function requestPage(offset: number, version: number) {
  if (version !== requestVersion) return
  loadingPrompts.value = true
  const params = new URLSearchParams({ offset: String(offset), limit: String(PAGE_SIZE) })
  if (filters.keyword.trim()) params.set('keyword', filters.keyword.trim())
  if (filters.source !== 'all') params.set('source', filters.source)
  if (filters.category !== 'all') params.set('category', filters.category)
  try {
    const page = await api(`/api/prompts?${params.toString()}`)
    if (version !== requestVersion) return
    prompts.value = offset === 0 ? page.items : [...prompts.value, ...page.items]
    promptTotal.value = page.total
    categories.value = page.categories || []
    hasMore.value = page.has_more
  } finally {
    if (version === requestVersion) loadingPrompts.value = false
  }
}

async function resetPrompts() {
  const version = ++requestVersion
  prompts.value = []
  hasMore.value = true
  await requestPage(0, version)
}

async function loadNextPage() {
  if (loadingPrompts.value || !hasMore.value) return
  await requestPage(prompts.value.length, requestVersion)
}

async function refreshAll() {
  if (library.syncing) return
  library.syncing = true
  try {
    await api('/api/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    void loadLibrary(true)
  } catch {
    library.syncing = false
  }
}

function applyPromptToImage(item: Prompt) {
  if (!item.prompt) {
    openPromptDetail(item)
    return
  }
  form.prompt = item.prompt
  form.filename = item.title.replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 60) || 'generated'
  mobileImagePane.value = 'controls'
  void switchView('create')
}

function onPromptCardAction(item: Prompt) {
  if (item.prompt) {
    applyPromptToImage(item)
  } else {
    openPromptDetail(item)
  }
}

async function applyPromptFromViewer() {
  const current = selectedImage.value
  if (!current?.prompt) return
  form.prompt = current.prompt
  if (current.url) {
    await loadReferencesIntoForm([{ name: current.name || 'prompt-ref', url: current.url }], false)
  }
  mobileImagePane.value = 'controls'
  closeImageViewer()
  void switchView('create')
}

function openPromptDetail(item: Prompt) {
  const url = preview(item)
  imageViewerSource.value = 'prompt'
  selectedImage.value = {
    id: item.id,
    media_type: 'image',
    name: item.title,
    bytes: 0,
    created_at: '',
    url: url || '',
    prompt: item.prompt || '',
    model: item.image_model,
  }
}

// Gallery
async function requestGalleryPage(pageNumber: number, version: number) {
  if (version !== galleryRequestVersion) return
  loadingGallery.value = true
  const limit = Number(galleryPageSize.value)
  const params = new URLSearchParams({
    offset: String((Math.max(1, pageNumber) - 1) * limit),
    limit: String(limit),
    sort: gallerySort.value,
    media_type: galleryMediaType.value === 'starred' ? 'all' : galleryMediaType.value,
  })
  if (galleryMediaType.value === 'starred') {
    params.set('starred', '1')
  }
  if (galleryKeyword.value.trim()) params.set('keyword', galleryKeyword.value.trim())
  try {
    const page = await api(`/api/gallery?${params.toString()}`)
    if (version !== galleryRequestVersion) return
    galleryItems.value = page.items
    galleryPage.value = page.page
    galleryPageCount.value = page.page_count
  } finally {
    if (version === galleryRequestVersion) loadingGallery.value = false
  }
}

async function resetGallery(pageNumber = 1) {
  await requestGalleryPage(pageNumber, ++galleryRequestVersion)
}

async function setGalleryMediaType(kind: 'all' | 'image' | 'video' | 'starred') {
  galleryMediaType.value = kind
  gallerySelectedIds.clear()
  await resetGallery(1)
}

async function goGalleryPage(pageNumber: number) {
  if (pageNumber < 1 || pageNumber > galleryPageCount.value) return
  await resetGallery(pageNumber)
  stageScrollEl.value?.scrollTo({ top: 0, behavior: 'smooth' })
}

function isGallerySelected(id: string) {
  return gallerySelectedIds.has(id)
}

function toggleGalleryItem(id: string) {
  if (gallerySelectedIds.has(id)) gallerySelectedIds.delete(id)
  else gallerySelectedIds.add(id)
}

function toggleGalleryPage() {
  const allSelected = galleryPageSelected.value
  for (const item of galleryItems.value) {
    if (allSelected) gallerySelectedIds.delete(item.id)
    else gallerySelectedIds.add(item.id)
  }
}

async function runGalleryAction(action: 'delete', singleId = '') {
  const ids = singleId ? [singleId] : [...gallerySelectedIds]
  if (!ids.length) return
  if (!await requestConfirmation({ title: `永久删除 ${ids.length} 件作品？`, message: '删除后不可恢复。', confirmLabel: '删除', tone: 'danger' })) return
  try {
    galleryMutationBusy.value = true
    await api('/api/gallery/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, scope: 'ids', ids, exclude_ids: [] }) })
    if (singleId) closeImageViewer()
    gallerySelectedIds.clear()
    await Promise.all([resetGallery(galleryPage.value), loadBoardAssets(), loadStorage()])
  } finally {
    galleryMutationBusy.value = false
  }
}

async function downloadGalleryArchive() {
  if (!gallerySelectedIds.size) return
  try {
    galleryArchiveBusy.value = true
    const blob = await (await getRuntime()).archive({ scope: 'ids', ids: [...gallerySelectedIds], exclude_ids: [] })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `klong-archive-${new Date().toISOString().slice(0, 10)}.zip`
    document.body.appendChild(link)
    link.click()
    setTimeout(() => { link.remove(); URL.revokeObjectURL(url) }, 30_000)
  } finally {
    galleryArchiveBusy.value = false
  }
}

// Updates
async function checkForUpdates(notify = false) {
  if (updateStatus.checking) return
  updateStatus.checking = true
  updateStatus.error = ''
  try {
    const latestVersion = await fetchLatestStudioVersion(updateCheckUrl, rawPkgCheckUrl)
    updateStatus.latestVersion = latestVersion
    updateStatus.checkedAt = Date.now()
    updateStatus.checked = true
    try { window.localStorage.setItem(updateCacheKey, JSON.stringify({ latestVersion, checkedAt: updateStatus.checkedAt })) } catch {}
    if (notify) showToast(updateAvailable.value ? 'info' : 'success', updateAvailable.value ? `发现新版本 ${latestVersion}` : '当前已是最新')
  } catch (error: any) {
    updateStatus.error = error?.message || '检查失败'
    if (notify) showToast('error', updateStatus.error)
  } finally {
    updateStatus.checking = false
  }
}

async function runOneClickUpdate() {
  if (updatingSystem.value) return
  try {
    updatingSystem.value = true
    const res = await api('/api/system/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target_version: updateStatus.latestVersion || '' }) })
    showToast('success', `校验通过 (${res.sha256 || 'OK'})，正在热重启…`)
    for (let i = 0; i < 20; i += 1) {
      await new Promise((r) => window.setTimeout(r, 900))
      try {
        const health = await fetch('/api/health', { cache: 'no-store' })
        if (health.ok) { window.location.reload(); return }
      } catch {}
    }
    window.location.reload()
  } catch (error: any) {
    updatingSystem.value = false
    showToast('error', error.message)
  }
}

// Helpers
async function switchView(view: WorkspaceView) {
  activeView.value = view
  activeTappedMsgId.value = ''
  closeMsgMoreMenu()
  if (typeof window !== 'undefined' && view !== 'agent') {
    window.scrollTo({ top: 0, behavior: 'auto' })
  }
  if (view === 'create' || view === 'video') void loadJobHistory(true)
  if (view === 'agent' || view === 'create' || view === 'video') void loadBoardAssets()
  if (view === 'gallery') await resetGallery()
  await nextTick()
  bindObserver()
}

function openGalleryImage(item: GalleryItem) {
  imageViewerSource.value = 'gallery'
  selectedImage.value = item
}

function openGeneratedImage(image: any) {
  if (!image?.url) return
  imageViewerSource.value = 'gallery'
  const refs = Array.isArray(image.references) && image.references.length
    ? image.references
    : (Array.isArray(job.value?.references) ? job.value!.references : [])
  selectedImage.value = {
    id: image.id || String(image.index || 1),
    media_type: 'image',
    name: image.output?.split(/[\\/]/).pop() || `结果 ${image.index || 1}`,
    bytes: image.bytes || 0,
    created_at: image.created_at || '',
    url: image.url,
    prompt: image.prompt || job.value?.prompt || form.prompt,
    model: image.model || job.value?.model || form.model,
    submitted_aspect_ratio: image.submitted_aspect_ratio || job.value?.submitted_aspect_ratio || job.value?.aspect_ratio,
    submitted_image_size: image.submitted_image_size || job.value?.submitted_image_size || job.value?.image_size,
    size: image.size || job.value?.size,
    references: refs,
    reference_count: refs.length,
    job_id: job.value?.id || '',
    width: image.width,
    height: image.height,
  }
}

function closeImageViewer() {
  selectedImage.value = null
}

const selectedPromptView = computed(() => renderPromptPreviewHtml(selectedImage.value?.prompt || ''))

function sourceShortName(source: any) {
  return sourceDisplay[source.id] || source.name
}
function clearFilters() {
  filters.keyword = ''
  filters.source = 'all'
  filters.category = 'all'
}
function browseSource(id: string) {
  filters.keyword = ''
  filters.category = 'all'
  filters.source = id
}
function historyItemTitle(item: JobSummary) {
  return deriveSmartJobTitle(item.prompt, item.name, item.media_type || 'image')
}
function statusLabel(value: string) {
  return ({ queued: '排队', running: '生成中', completed: '已完成', failed: '失败' } as Record<string, string>)[value] || value
}
function pixelDimensions(item: GalleryItem) {
  return item.width && item.height ? `${item.width} × ${item.height}` : ''
}
function formatBytes(value: number) {
  if (!value || value <= 0) return '0 B'
  const tib = 1024 ** 4
  const gib = 1024 ** 3
  const mib = 1024 ** 2
  if (value >= tib) return `${(value / tib).toFixed(2)} TiB`
  if (value >= gib) return `${(value / gib).toFixed(1)} GiB`
  if (value >= mib) return `${(value / mib).toFixed(2)} MiB`
  if (value >= 1024) return `${Math.round(value / 1024)} KiB`
  return `${Math.round(value)} B`
}

async function copyPrompt(value = '') {
  if (!value) return
  try { await navigator.clipboard.writeText(value); showToast('success', '已复制') } catch {}
}

function showToast(type: ToastTone, message: string) {
  const id = `${Date.now()}-${++toastSequence}`
  while (toasts.value.length >= 4) {
    toasts.value.shift()
  }
  toasts.value.push({ id, type, message })
  setTimeout(() => removeToast(id), 3000)
}
function removeToast(id: string) {
  toasts.value = toasts.value.filter((t) => t.id !== id)
}

function requestConfirmation(options: ConfirmationOptions) {
  if (confirmationResolver) confirmationResolver(false)
  confirmation.value = {
    title: options.title,
    message: options.message,
    confirmLabel: options.confirmLabel || '确认',
    cancelLabel: options.cancelLabel || '取消',
    tone: options.tone || 'neutral',
  }
  return new Promise<boolean>((resolve) => { confirmationResolver = resolve })
}
function resolveConfirmation(confirmed: boolean) {
  const resolve = confirmationResolver
  confirmationResolver = null
  confirmation.value = null
  resolve?.(confirmed)
}

function toggleColorTheme() {
  colorTheme.value = colorTheme.value === 'dark' ? 'light' : 'dark'
  document.documentElement.dataset.theme = colorTheme.value
  document.documentElement.style.colorScheme = colorTheme.value
  const tc = document.querySelector('meta[name="theme-color"]')
  if (tc) tc.setAttribute('content', colorTheme.value === 'light' ? '#ffffff' : '#171719')
  try { window.localStorage.setItem(themeStorageKey, colorTheme.value) } catch {}
}

function onPasteImages(event: ClipboardEvent) {
  const files = Array.from(event.clipboardData?.items || [])
    .filter((i) => i.kind === 'file')
    .map((i) => i.getAsFile())
    .filter((f): f is File => Boolean(f))
  if (!files.length) return
  if (activeView.value === 'agent') {
    event.preventDefault()
    void uploadAndAttachAgentFiles(files)
  } else if (activeView.value === 'create') {
    event.preventDefault()
    addInputFiles(files)
  } else if (activeView.value === 'video') {
    const valid = files.map(normalizedInputFile).filter((f): f is File => Boolean(f))
    if (valid.length && !isSeedanceEditOrExtend.value) {
      event.preventDefault()
      appendLocalVideoImageFiles(valid)
    }
  }
}

function onKeydown(event: KeyboardEvent) {
  if (
    selectedImage.value
    && selectedImage.value.media_type !== 'video'
    && selectedImage.value.url
    && !confirmation.value
    && !updaterOpen.value
    && !connectionOpen.value
    && (event.metaKey || event.ctrlKey)
    && !event.shiftKey
    && !event.altKey
    && event.key.toLowerCase() === 'c'
  ) {
    const target = event.target as HTMLElement | null
    const inEditable = Boolean(target && (['INPUT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable))
    const hasTextSelection = Boolean(window.getSelection?.()?.toString().trim())
    if (!inEditable && !hasTextSelection) {
      event.preventDefault()
      void copyMediaImage(selectedImage.value.url, selectedImage.value.id || selectedImage.value.url)
      return
    }
  }
  if (event.key !== 'Escape') return
  if (retryModelMenuMsgId.value) { closeMsgMoreMenu(); return }
  if (confirmation.value) resolveConfirmation(false)
  else if (updaterOpen.value) updaterOpen.value = false
  else if (connectionOpen.value) closeConnection()
  else if (selectedImage.value) closeImageViewer()
}

watch(() => filters.keyword, () => {
  if (filterTimer) clearTimeout(filterTimer)
  filterTimer = setTimeout(() => void resetPrompts(), 300)
})
watch(() => filters.source, () => {
  if (filters.category !== 'all') filters.category = 'all'
  void resetPrompts()
})
watch(() => filters.category, () => void resetPrompts())
watch(galleryKeyword, () => {
  if (galleryFilterTimer) clearTimeout(galleryFilterTimer)
  galleryFilterTimer = setTimeout(() => void resetGallery(1), 300)
})
watch(() => form.count, () => normalizeModel())
watch(
  () => inputImages.value.length,
  (count) => {
    if (count > 0 && form.output_format === 'svg') {
      form.output_format = 'auto'
    }
  },
)
watch(
  () => Boolean(connectionOpen.value || updaterOpen.value || selectedImage.value || confirmation.value),
  (locked) => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('modal-lock', locked)
    }
  },
)
watch(mobileImagePane, () => {
  if (typeof window !== 'undefined' && window.innerWidth <= 820) {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
})
watch(mobileVideoPane, () => {
  if (typeof window !== 'undefined' && window.innerWidth <= 820) {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
})

function bindObserver() {
  observer?.disconnect()
  if (activeView.value === 'prompts' && loadSentinel.value) observer?.observe(loadSentinel.value)
}

onMounted(async () => {
  syncVisualViewport()
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('pointerdown', onGlobalPointerDown)
  window.addEventListener('paste', onPasteImages)
  window.addEventListener('resize', onWindowResize, { passive: true })
  window.addEventListener('focusin', onGlobalFocusChange, { passive: true })
  window.addEventListener('focusout', onGlobalFocusChange, { passive: true })
  window.visualViewport?.addEventListener('resize', syncVisualViewport, { passive: true })
  window.visualViewport?.addEventListener('scroll', syncVisualViewport, { passive: true })
  elapsedTickTimer = setInterval(() => {
    if (isImageJobRunning.value && startedAt.value > 0) {
      elapsed.value = Math.max(0, Math.round((Date.now() - startedAt.value) / 1000))
    }
    if (isVideoJobRunning.value && videoStartedAt.value > 0) {
      videoElapsed.value = Math.max(0, Math.round((Date.now() - videoStartedAt.value) / 1000))
    }
  }, 1000)
  if (!initialSessionsLoaded.value && !agentSessions.value.length) {
    sessionsSkeletonTimer = window.setTimeout(() => {
      sessionsSkeletonTimer = null
      if (!initialSessionsLoaded.value && !agentSessions.value.length) {
        showDelayedSessionsSkeleton.value = true
      }
    }, 220)
  }
  stageLoadingDelayTimer = window.setTimeout(() => {
    stageLoadingDelayTimer = null
    if (!initialStageLoaded.value) showDelayedStageLoading.value = true
  }, 220)

  await getRuntime()
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting) && activeView.value === 'prompts') void loadNextPage()
    },
    { rootMargin: '500px 0px' },
  )
  // Critical UI Wave 1: unblock sidebar sessions & active key/model state immediately in parallel
  const criticalSessions = loadAgentSessions()
  const criticalSettings = loadSettings()
    .then(() => {
      void syncSavedConnectionsInBackground()
    })
    .finally(() => {
      settingsReady.value = true
    })
  const backgroundPrompts = (async () => {
    await loadLibrary()
    await resetPrompts()
    await nextTick()
    bindObserver()
  })()
  void loadCatalog().then(() => syncSelectedModels())
  void loadStorage()
  const stageTasks = Promise.all([loadJobHistory(true), loadBoardAssets()]).finally(() => {
    initialStageLoaded.value = true
    showDelayedStageLoading.value = false
    if (stageLoadingDelayTimer !== null) {
      window.clearTimeout(stageLoadingDelayTimer)
      stageLoadingDelayTimer = null
    }
  })
  await Promise.all([criticalSessions, criticalSettings, stageTasks])
  void backgroundPrompts
  try {
    const cached = JSON.parse(window.localStorage.getItem(updateCacheKey) || '{}')
    if (cached.latestVersion && cached.checkedAt && Date.now() - Number(cached.checkedAt) < updateCacheMaxAge) {
      updateStatus.latestVersion = String(cached.latestVersion)
      updateStatus.checkedAt = Number(cached.checkedAt)
      updateStatus.checked = true
    } else {
      void checkForUpdates(false)
    }
  } catch {
    void checkForUpdates(false)
  }
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('pointerdown', onGlobalPointerDown)
  window.removeEventListener('paste', onPasteImages)
  window.removeEventListener('resize', onWindowResize)
  window.removeEventListener('focusin', onGlobalFocusChange)
  window.removeEventListener('focusout', onGlobalFocusChange)
  window.visualViewport?.removeEventListener('resize', syncVisualViewport)
  window.visualViewport?.removeEventListener('scroll', syncVisualViewport)
  if (mobileKbdSettleTimer !== null) {
    window.clearTimeout(mobileKbdSettleTimer)
    mobileKbdSettleTimer = null
  }
  if (sessionsSkeletonTimer !== null) {
    window.clearTimeout(sessionsSkeletonTimer)
    sessionsSkeletonTimer = null
  }
  if (stageLoadingDelayTimer !== null) {
    window.clearTimeout(stageLoadingDelayTimer)
    stageLoadingDelayTimer = null
  }
  clearSessionSwitchTimers()
  observer?.disconnect()
  stopAgentStreamClient()
  if (elapsedTickTimer) clearInterval(elapsedTickTimer)
  clearInputImages()
  clearImageDocFile()
  clearImageVideoFile()
  clearVideoImageQueue()
  clearVideoRefVideos()
  clearVideoRefAudios()
  clearVideoDrivingAudio()
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove('modal-lock')
  }
  studioRuntime?.dispose()
})
</script>
