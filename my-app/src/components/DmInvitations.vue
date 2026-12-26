<script setup>
import { apiFetch } from "../composables/tabLogin";
import { nextTick, onMounted, ref, watch } from "vue";
import ChatIcon from "./ChatIcon.vue";
const emit = defineEmits(["accepted", "count"]);
const invitations = ref([]);
const selected = ref(null);
const dialog = ref(null);
const loading = ref(false);
const busy = ref(false);
const error = ref("");
let generation = 0;
watch(
  () => invitations.value.length,
  (count) => emit("count", count),
  { immediate: true },
);
async function loadInvitations() {
  const request = ++generation;
  loading.value = true;
  error.value = "";
  try {
    const response = await apiFetch("/api/dms/invitations", {
      credentials: "include",
    });
    if (!response.ok) throw new Error("Could not load invitations.");
    const data = await response.json();
    if (request !== generation) return;
    invitations.value = data;
    if (selected.value && !busy.value) {
      selected.value =
        data.find(
          (item) => String(item.room_id) === String(selected.value.room_id),
        ) ?? null;
    }
  } catch (err) {
    if (request === generation) error.value = err.message;
  } finally {
    if (request === generation) loading.value = false;
  }
}
async function open() {
  selected.value = null;
  await nextTick();
  if (!dialog.value.open) dialog.value.showModal();
  loadInvitations();
}
function close() {
  if (!busy.value) dialog.value?.close();
}
async function respond(decision) {
  if (busy.value || !selected.value) return;
  const roomId = selected.value.room_id;
  busy.value = true;
  error.value = "";
  // Invalidate a GET started before this decision.
  ++generation;
  loading.value = false;
  try {
    const response = await apiFetch(`/api/dms/invitations/${roomId}/respond`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Could not respond to invitation.");
    }
    ++generation;
    loading.value = false;
    invitations.value = invitations.value.filter(
      (item) => String(item.room_id) !== String(roomId),
    );
    selected.value = null;
    if (decision === "accepted") {
      dialog.value.close();
      emit("accepted", roomId);
    }
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = false;
  }
}
onMounted(loadInvitations);
defineExpose({ refresh: loadInvitations, open });
</script>
<template>
  <dialog
    ref="dialog"
    class="keyboard-dialog chat-dialog"
    aria-labelledby="requests-title"
    @close="selected = null"
    @cancel="busy && $event.preventDefault()"
  >
    <header class="mb-5 flex items-center justify-between gap-3">
      <h2 id="requests-title" class="font-semibold">
        {{ selected ? "DM request" : "Message requests"
        }}<span v-if="!selected" class="ml-2 text-sm text-[var(--muted)]">{{
          invitations.length
        }}</span>
      </h2>
      <button
        type="button"
        class="icon-button"
        autofocus
        aria-label="Close requests"
        :disabled="busy"
        @click="close"
      >
        <ChatIcon name="close" />
      </button>
    </header>
    <p v-if="error" role="alert" class="mb-3 text-sm text-[var(--danger)]">
      {{ error }}
      <button
        type="button"
        class="underline"
        :disabled="loading || busy"
        @click="loadInvitations"
      >
        Retry
      </button>
    </p>
    <template v-if="selected">
      <div class="flex items-center gap-3">
        <img
          v-if="selected.avatar"
          :src="selected.avatar"
          alt=""
          referrerpolicy="no-referrer"
          class="h-10 w-10 rounded-full object-cover"
        /><span
          v-else
          class="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-400/30 text-[var(--accent)]"
          >{{ selected.username?.charAt(0).toUpperCase() }}</span
        ><strong class="min-w-0 break-words">{{ selected.username }}</strong>
      </div>
      <p
        v-if="selected.intro_message"
        class="my-5 max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-[var(--line)] bg-[var(--panel)] p-4 text-sm leading-relaxed"
      >
        {{ selected.intro_message }}
      </p>
      <p v-else class="my-5 text-sm text-[var(--muted)]">
        Accept to start chatting.
      </p>
      <div class="flex flex-wrap justify-end gap-2" :aria-busy="busy">
        <button
          type="button"
          class="chat-button mr-auto"
          :disabled="busy"
          @click="selected = null"
        >
          Back</button
        ><button
          type="button"
          class="chat-button text-[var(--danger)]"
          :disabled="busy"
          @click="respond('declined')"
        >
          Deny</button
        ><button
          type="button"
          class="chat-button border-transparent bg-indigo-600 text-white hover:!bg-indigo-500"
          :disabled="busy"
          @click="respond('accepted')"
        >
          {{ busy ? "Saving…" : "Accept" }}
        </button>
      </div>
    </template>
    <template v-else>
      <p v-if="loading" role="status" class="mb-3 text-sm text-[var(--muted)]">
        Checking requests…
      </p>
      <ul class="divide-y divide-[var(--line)]">
        <li v-for="invitation in invitations" :key="invitation.room_id">
          <button
            type="button"
            class="flex min-h-16 w-full items-center gap-3 rounded-md p-3 text-left hover:bg-[var(--hover)]"
            @click="
              selected = invitation;
              error = '';
            "
          >
            <img
              v-if="invitation.avatar"
              :src="invitation.avatar"
              alt=""
              referrerpolicy="no-referrer"
              class="h-10 w-10 shrink-0 rounded-full object-cover"
            /><span
              v-else
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-400/30 text-[var(--accent)]"
              >{{ invitation.username?.charAt(0).toUpperCase() || "?" }}</span
            ><span class="min-w-0 flex-1"
              ><span class="block break-words text-sm font-semibold">{{
                invitation.username
              }}</span
              ><span class="block text-xs text-[var(--muted)]"
                >Wants to start a conversation</span
              ></span
            ><ChatIcon name="chevron" class="-rotate-90" />
          </button>
        </li>
      </ul>
      <p
        v-if="!loading && !error && !invitations.length"
        class="py-10 text-center text-sm text-[var(--muted)]"
      >
        You're all caught up. No pending requests.
      </p>
    </template>
  </dialog>
</template>
