<script setup>
import { computed, onMounted, ref } from "vue";
import { apiFetch } from "../composables/tabLogin";

const props = defineProps({
  roomId: { type: String, required: true },
  message: { type: Object, required: true },
  limit: { type: Number, required: true },
});
const emit = defineEmits(["close", "refresh"]);
const input = ref(null);
const saving = ref(false);
const error = ref("");
// Keep the initial version even if another tab updates the room while typing.
const original = props.message.content ?? "";
const version = props.message.edited_at;
const draft = ref(original);
const stale = computed(() => version !== props.message.edited_at);
const canSave = computed(() => {
  const text = draft.value.trim();
  return !saving.value && !stale.value && text !== original &&
    draft.value.length <= props.limit && Boolean(text || props.message.attachment);
});

function resize() {
  const field = input.value;
  field.style.height = "auto";
  field.style.height = `${field.scrollHeight + 2}px`;
}

onMounted(() => {
  resize();
  const field = input.value;
  field.focus({ preventScroll: true });
  field.setSelectionRange(field.value.length, field.value.length);
  field.form.scrollIntoView({ block: "nearest" });
});

function cancel() {
  if (!saving.value) emit("close");
}

function onEnter(event) {
  if (event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  save();
}

async function save() {
  if (!canSave.value) return;
  saving.value = true;
  error.value = "";
  try {
    const response = await apiFetch(
      `/api/rooms/${props.roomId}/messages/${props.message.message_id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: draft.value, expected_edited_at: version }),
      },
    );
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      error.value = data.error || "Could not edit this message.";
      if ([403, 404, 409].includes(response.status)) emit("refresh");
      return;
    }
    emit("close");
    emit("refresh");
  } catch {
    error.value = "Could not confirm the edit. Check the message before retrying.";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <form
    aria-label="Edit message"
    class="scroll-my-3"
    @submit.prevent="save"
    @keydown.esc.stop="cancel"
  >
    <textarea
      ref="input"
      v-model="draft"
      rows="1"
      class="chat-field block max-h-[30dvh] resize-none text-base leading-relaxed sm:text-sm"
      :aria-label="message.attachment ? 'GIF caption' : 'Message text'"
      :placeholder="message.attachment ? 'Add a GIF caption' : 'Message text'"
      :maxlength="limit"
      :readonly="saving || stale"
      @input="resize"
      @keydown.enter.exact="onEnter"
    ></textarea>
    <p v-if="stale || error" role="alert" class="mt-2 text-sm text-[var(--danger)]">
      {{ stale ? "This message changed. Reopen it to edit the latest version." : error }}
    </p>
    <div class="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-[var(--muted)]">
      <button type="button" class="min-h-10 hover:underline sm:min-h-7" :disabled="saving" @click="cancel">
        <span class="hidden sm:inline">Esc to </span>Cancel
      </button>
      <button
        type="submit"
        class="min-h-10 text-[var(--accent)] hover:underline disabled:opacity-50 sm:min-h-7"
        :disabled="!canSave"
      >
        <template v-if="saving">Saving…</template>
        <template v-else><span class="hidden sm:inline">Enter to </span>Save</template>
      </button>
      <span class="ml-auto tabular-nums">{{ draft.length }} / {{ limit }}</span>
    </div>
  </form>
</template>
