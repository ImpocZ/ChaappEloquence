<script setup>
import { computed, ref } from "vue";
import ChatIcon from "./ChatIcon.vue";

const props = defineProps({ person: { type: Object, required: true } });
const emit = defineEmits(["close"]);
const introMessage = ref("");
const sending = ref(false);
const error = ref("");
const result = ref(null);

const confirmation = computed(() => {
  if (!result.value) return "";
  if (!result.value.existing)
    return "Invitation sent. Your introductory message was saved.";
  switch (result.value.status) {
    case "accepted":
      return "You already have a DM with this user.";
    case "pending":
      return "There is already a pending invitation between you.";
    case "declined":
      return "An invitation between you was declined. No new invitation was sent.";
    default:
      return "A conversation between you already exists.";
  }
});

async function sendInvitation() {
  const content = introMessage.value.trim();
  if (!content || content.length > 2000 || sending.value) return;
  sending.value = true;
  error.value = "";
  try {
    const response = await fetch("/api/dms/invitations", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient_id: String(props.person.user_id),
        intro_message: content,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      error.value = data.error || "Could not send the invitation.";
      return;
    }
    result.value = data;
    introMessage.value = "";
  } catch {
    error.value =
      "Could not confirm the invitation. Retrying will check for an existing invitation.";
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <section aria-label="DM invitation" class="min-w-0 text-[var(--ink)]">
    <div
      class="mb-5 flex min-w-0 items-center gap-3 rounded-md border border-[var(--line)] bg-[var(--panel)] p-3"
    >
      <img
        v-if="props.person.avatar"
        :src="props.person.avatar"
        alt=""
        referrerpolicy="no-referrer"
        class="h-11 w-11 shrink-0 rounded-full object-cover"
      />
      <span
        v-else
        aria-hidden="true"
        class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-indigo-400/25 font-semibold text-[var(--accent)]"
        >{{ props.person.username?.charAt(0).toUpperCase() || "?" }}</span
      >
      <div class="min-w-0">
        <p class="text-[11px] text-[var(--muted)]">Start a conversation with</p>
        <p class="break-words text-sm font-semibold">
          {{ props.person.username }}
        </p>
      </div>
    </div>

    <template v-if="result">
      <div
        role="status"
        class="rounded-md border border-[var(--line)] bg-[var(--panel)] p-4"
      >
        <div class="mb-3 flex items-center gap-2 text-[var(--accent)]">
          <ChatIcon name="chat" /><span class="text-sm font-semibold">{{
            result.existing ? "Conversation status" : "Request sent"
          }}</span>
        </div>
        <p class="text-sm leading-relaxed">{{ confirmation }}</p>
      </div>
      <div class="mt-5 flex justify-end">
        <button type="button" class="chat-button" @click="emit('close')">
          Close
        </button>
      </div>
    </template>

    <form v-else :aria-busy="sending" @submit.prevent="sendInvitation">
      <p
        id="dm-invitation-help"
        class="mb-5 text-sm leading-relaxed text-[var(--muted)]"
      >
        Send one introductory message. You can continue chatting once your
        invitation is accepted.
      </p>
      <label for="dm-intro-message" class="mb-2 block text-sm font-medium"
        >Your introduction</label
      >
      <textarea
        id="dm-intro-message"
        v-model="introMessage"
        rows="5"
        maxlength="2000"
        required
        :disabled="sending"
        :aria-invalid="Boolean(error)"
        aria-describedby="dm-invitation-help dm-intro-count dm-invitation-error"
        placeholder="Say hello…"
        class="dm-intro-input chat-field min-h-32 w-full resize-y text-base leading-relaxed placeholder:text-[var(--muted)] disabled:opacity-50 sm:text-sm"
      ></textarea>
      <p
        id="dm-intro-count"
        class="mt-2 text-right text-[11px] text-[var(--muted)]"
      >
        {{ introMessage.length }} / 2000 characters
      </p>
      <p
        id="dm-invitation-error"
        v-show="error"
        role="alert"
        class="mt-3 text-sm text-[var(--danger)]"
      >
        {{ error }}
      </p>
      <div
        class="mt-5 flex flex-col-reverse gap-2 border-t border-[var(--line)] pt-4 sm:flex-row sm:justify-end"
      >
        <button
          type="button"
          class="chat-button"
          :disabled="sending"
          @click="emit('close')"
        >
          Cancel</button
        ><button
          type="submit"
          :disabled="
            sending || !introMessage.trim() || introMessage.trim().length > 2000
          "
          class="chat-button border-transparent bg-indigo-600 text-white hover:!bg-indigo-500"
        >
          <ChatIcon name="send" class="!h-4 !w-4" />{{
            sending ? "Sending…" : "Send invitation"
          }}
        </button>
      </div>
    </form>
  </section>
</template>
