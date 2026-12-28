<template>
  <Transition name="ka-dialog">
    <div v-if="confirmation" class="ka-backdrop" @mousedown.self="$emit('resolve', false)">
      <section class="ka-modal ka-confirm-modal" role="alertdialog" aria-modal="true">
        <strong class="ka-confirm-title">{{ confirmation.title }}</strong>
        <p class="ka-confirm-desc">{{ confirmation.message }}</p>
        <div class="ka-confirm-actions">
          <button type="button" class="ka-btn" @click="$emit('resolve', false)">{{ confirmation.cancelLabel }}</button>
          <button
            type="button"
            class="ka-btn"
            :class="confirmation.tone === 'danger' ? 'danger' : 'primary'"
            @click="$emit('resolve', true)"
          >
            {{ confirmation.confirmLabel }}
          </button>
        </div>
      </section>
    </div>
  </Transition>
</template>

<script setup lang="ts">
defineProps<{
  confirmation: {
    title: string
    message: string
    confirmLabel: string
    cancelLabel: string
    tone: 'neutral' | 'danger'
  } | null
}>()

defineEmits<{
  (e: 'resolve', confirmed: boolean): void
}>()
</script>
