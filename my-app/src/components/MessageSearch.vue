<script setup>
import { onMounted, onUnmounted, ref, watch } from "vue";
import { apiFetch } from "../composables/tabLogin";
import ChatIcon from "./ChatIcon.vue";

const props = defineProps({ roomId: String, title: String });
const emit = defineEmits(["jump", "close"]);
const input = ref(null);
const query = ref("");
const results = ref(null);
const error = ref("");
const loading = ref(false);
let controller;

function reset() {
  controller?.abort();
  results.value = null;
  error.value = "";
  loading.value = false;
}

watch(query, reset);
onMounted(() => input.value?.focus());
onUnmounted(reset);

async function search() {
  const q = query.value.trim();
  if (!q || loading.value) return;
  reset();
  loading.value = true;
  controller = new AbortController();
  const { signal } = controller;
  try {
    const response = await apiFetch(
      `/api/rooms/${props.roomId}/messages/search?q=${encodeURIComponent(q)}`,
      { signal },
    );
    const data = await response.json();
    if (signal.aborted) return;
    if (!response.ok) throw new Error(data.error || "Search failed.");
    results.value = data;
    input.value?.blur();
  } catch (err) {
    if (!signal.aborted) error.value = err.message;
  } finally {
    if (!signal.aborted) loading.value = false;
  }
}
</script>

<template>
  <div
    class="shrink-0 border-b border-[var(--line)] bg-[var(--surface)] p-2"
    @keydown.esc.stop="emit('close')"
  >
    <form
      role="search"
      class="flex items-center gap-1"
      @submit.prevent="search"
    >
      <input
        ref="input"
        v-model="query"
        type="search"
        maxlength="200"
        autocomplete="off"
        class="chat-field min-w-0 flex-1 text-base lg:text-sm"
        :aria-label="`Search messages in ${title}`"
        :placeholder="`Search in ${title}…`"
      />
      <button
        type="submit"
        class="icon-button"
        aria-label="Run search"
        :disabled="loading || !query.trim()"
      >
        <ChatIcon name="search" />
      </button>
      <button
        type="button"
        class="icon-button"
        aria-label="Close message search"
        @click="emit('close')"
      >
        <ChatIcon name="close" />
      </button>
    </form>
    <p v-if="error" role="alert" class="p-2 text-sm text-[var(--danger)]">
      {{ error }}
    </p>
    <p v-if="loading" role="status" class="p-2 text-sm">Searching…</p>
    <div
      v-if="results"
      class="chat-scroll max-h-[35dvh] overflow-y-auto overscroll-contain"
    >
      <p role="status" class="p-2 text-xs text-[var(--muted)]">
        {{
          results.hasMore
            ? "Latest 50 matches. Refine your search to see others."
            : results.items.length
              ? "Matches · " + results.items.length
              : "No messages found."
        }}
      </p>
      <button
        v-for="hit in results.items"
        :key="hit.message_id"
        type="button"
        class="block w-full rounded border-t border-[var(--line)] p-2 text-left text-sm hover:bg-[var(--hover)]"
        @click="emit('jump', hit.message_id)"
      >
        <span class="font-semibold">{{ hit.username }}</span>
        <time
          :datetime="hit.created_at"
          class="ml-2 text-xs text-[var(--muted)]"
          >{{ new Date(hit.created_at).toLocaleString() }}</time
        >
        <span v-if="hit.edited_at" class="ml-1 text-xs italic text-[var(--muted)]">(edited)</span>
        <span class="block break-words">{{ hit.excerpt }}</span>
      </button>
    </div>
  </div>
</template>
