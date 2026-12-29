<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import ChatIcon from "./ChatIcon.vue";

const props = defineProps({
  messages: { type: Array, required: true },
  canUseMessage: { type: Function, required: true },
  canEdit: { type: Function, required: true },
  canContact: { type: Function, required: true },
  dmActionLabel: { type: Function, required: true },
  archived: Boolean,
  sending: { type: Boolean, default: false },
  deleting: { type: Boolean, default: false },
});
const emit = defineEmits(["reply", "forward", "dm-request", "edit", "delete"]);
const dialog = ref(null);
const selectedId = ref(null);
const selected = computed(() =>
  props.messages.find(
    (message) => String(message.message_id) === String(selectedId.value),
  ),
);
let phoneQuery;
let hold = null;
let timer;
let discardClickUntil = 0;

function findMessage(id) {
  return props.messages.find(
    (message) => String(message.message_id) === String(id),
  );
}

function cancelHold() {
  clearTimeout(timer);
  timer = undefined;
  hold = null;
}

function isInteractive(target) {
  return Boolean(
    target?.closest?.(
      "button, a, input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='button']",
    ),
  );
}

async function open(message) {
  if (!phoneQuery?.matches || dialog.value?.open) return;
  const current = findMessage(message.message_id);
  if (!current || !props.canUseMessage(current)) return;

  selectedId.value = current.message_id;
  await nextTick();
  const latest = selected.value;
  if (!phoneQuery?.matches || !latest || !props.canUseMessage(latest)) return;
  window.getSelection()?.removeAllRanges();
  dialog.value?.showModal();
}

function startPress(event, message) {
  if (!event.isPrimary) {
    cancelHold();
    return;
  }
  if (
    !phoneQuery?.matches ||
    !["touch", "pen"].includes(event.pointerType) ||
    isInteractive(event.target) ||
    !props.canUseMessage(message) ||
    dialog.value?.open
  )
    return;

  cancelHold();
  hold = {
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    messageId: message.message_id,
  };
  timer = setTimeout(() => {
    if (!hold) return;
    const current = findMessage(hold.messageId);
    if (!current || !props.canUseMessage(current)) {
      cancelHold();
      return;
    }
    timer = undefined;
    // Ignore the release click from this same held finger.
    discardClickUntil = Date.now() + 2000;
    open(current);
  }, 500);
}

function pointerDown(event) {
  // A fresh gesture is allowed to click normally.
  discardClickUntil = 0;
  if (hold && event.pointerId !== hold.pointerId) cancelHold();
}

function pointerMove(event) {
  if (!hold || event.pointerId !== hold.pointerId) return;
  if (Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 10)
    cancelHold();
}

function pointerEnd(event) {
  if (hold?.pointerId === event.pointerId) cancelHold();
}

function discardReleaseClick(event) {
  if (event.detail === 0 || Date.now() > discardClickUntil) return;
  discardClickUntil = 0;
  event.preventDefault();
  event.stopImmediatePropagation();
}

function preventNativeMenu(event, message) {
  if (
    phoneQuery?.matches &&
    !isInteractive(event.target) &&
    props.canUseMessage(message)
  ) {
    event.preventDefault();
  }
}

function close() {
  cancelHold();
  dialog.value?.close();
}

function afterClose() {
  if (!dialog.value?.open) selectedId.value = null;
}

async function choose(action) {
  const message = selected.value;
  if (!message || !props.canUseMessage(message)) return close();
  if (action === "reply" && props.archived) return;
  if (action === "edit" && !props.canEdit(message)) return;
  if (["reply", "forward"].includes(action) && props.sending) return;
  if (action === "delete" && (!message.is_own || props.deleting)) return;
  if (action === "dm-request" && !props.canContact(message)) return;

  close();
  await nextTick();
  // Close the sheet before opening the existing confirmation/forward/DM dialog.
  const latest = findMessage(message.message_id);
  if (latest && props.canUseMessage(latest)) emit(action, latest);
}

function breakpointChanged() {
  if (!phoneQuery.matches) close();
}

watch(selected, (message) => {
  if (selectedId.value !== null && (!message || !props.canUseMessage(message)))
    close();
});

onMounted(() => {
  phoneQuery = window.matchMedia("(max-width: 639px)");
  phoneQuery.addEventListener("change", breakpointChanged);
  window.addEventListener("pointerdown", pointerDown, {
    capture: true,
    passive: true,
  });
  window.addEventListener("pointermove", pointerMove, {
    capture: true,
    passive: true,
  });
  window.addEventListener("pointerup", pointerEnd, {
    capture: true,
    passive: true,
  });
  window.addEventListener("pointercancel", pointerEnd, {
    capture: true,
    passive: true,
  });
  window.addEventListener("scroll", cancelHold, {
    capture: true,
    passive: true,
  });
  window.addEventListener("blur", cancelHold);
  window.addEventListener("click", discardReleaseClick, true);
});

onUnmounted(() => {
  cancelHold();
  phoneQuery?.removeEventListener("change", breakpointChanged);
  window.removeEventListener("pointerdown", pointerDown, true);
  window.removeEventListener("pointermove", pointerMove, true);
  window.removeEventListener("pointerup", pointerEnd, true);
  window.removeEventListener("pointercancel", pointerEnd, true);
  window.removeEventListener("scroll", cancelHold, true);
  window.removeEventListener("blur", cancelHold);
  window.removeEventListener("click", discardReleaseClick, true);
});

defineExpose({ startPress, preventNativeMenu, open });
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="message-actions-title"
    class="keyboard-dialog keyboard-sheet fixed inset-x-0 bottom-0 top-auto m-0 max-h-[85dvh] w-full max-w-none overflow-y-auto rounded-t-xl border border-[var(--line)] bg-[var(--surface)] p-3 pb-[max(1rem,env(safe-area-inset-bottom))] text-[var(--ink)] shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-sm"
    @close="afterClose"
    @click="$event.target === dialog && close()"
  >
    <div
      aria-hidden="true"
      class="mx-auto mb-4 h-1 w-10 rounded-full bg-[var(--muted)] opacity-40"
    ></div>
    <header class="mb-3 flex items-center justify-between gap-3 px-1">
      <h2 id="message-actions-title" class="text-sm font-semibold">
        Message options
      </h2>
      <button
        type="button"
        class="icon-button"
        aria-label="Close message options"
        autofocus
        @click="close"
      >
        <ChatIcon name="close" />
      </button>
    </header>

    <div
      v-if="selected"
      class="grid grid-cols-2 gap-1 rounded-md border border-[var(--line)] bg-[var(--panel)] p-1"
    >
      <button
        v-if="!props.archived"
        type="button"
        class="chat-button w-full border-transparent"
        :disabled="props.sending"
        @click="choose('reply')"
      >
        <ChatIcon name="reply" /> Reply
      </button>
      <button
        :class="{ 'col-span-2': props.archived }"
        type="button"
        class="chat-button w-full border-transparent"
        :disabled="props.sending"
        @click="choose('forward')"
      >
        <ChatIcon name="forward" /> Forward
      </button>
      <button
        v-if="props.canContact(selected)"
        type="button"
        class="chat-button col-span-2 w-full border-transparent"
        @click="choose('dm-request')"
      >
        <ChatIcon name="chat" /> {{ props.dmActionLabel(selected) }}
      </button>
      <button
        v-if="props.canEdit(selected)"
        type="button"
        class="chat-button col-span-2 w-full border-transparent"
        @click="choose('edit')"
      >
        <ChatIcon name="edit" /> Edit message
      </button>
      <button
        v-if="selected.is_own"
        type="button"
        class="chat-button col-span-2 w-full border-transparent text-[var(--danger)] hover:bg-red-500/15 hover:text-red-700 dark:hover:text-red-300"
        :disabled="props.deleting"
        @click="choose('delete')"
      >
        <ChatIcon name="trash" /> Delete
      </button>
    </div>
    <button type="button" class="chat-button mt-3 w-full" @click="close">
      Cancel
    </button>
  </dialog>
</template>
