<script setup>
import { computed, ref } from 'vue';

const props = defineProps({
  person: { type: Object, required: true },
});

const emit = defineEmits(['close']);

const introMessage = ref('');
const sending = ref(false);
const error = ref('');
const result = ref(null);

const confirmation = computed(() => {
  if (!result.value) return '';

  if (!result.value.existing) {
    return 'Invitation sent. Your introductory message was saved.';
  }

  switch (result.value.status) {
    case 'accepted':
      return 'You already have a DM with this user.';
    case 'pending':
      return 'There is already a pending invitation between you.';
    case 'declined':
      return 'An invitation between you was declined. No new invitation was sent.';
    default:
      return 'A conversation between you already exists.';
  }
});

async function sendInvitation() {
  const content = introMessage.value.trim();

  if (!content || content.length > 2000 || sending.value) return;

  sending.value = true;
  error.value = '';

  try {
    const response = await fetch('/api/dms/invitations', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipient_id: String(props.person.user_id),
        intro_message: content,
      }),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      error.value = data.error || 'Could not send the invitation.';
      return;
    }

    result.value = data;
    introMessage.value = '';
  } catch {
    error.value =
      'Could not confirm the invitation. Retrying will check for an existing invitation.';
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <section aria-label="DM invitation">
    <h2>Invite {{ props.person.username }} to a DM</h2>

    <p v-if="result" role="status">{{ confirmation }}</p>

    <form v-else @submit.prevent="sendInvitation">
      <p>
        Send one introductory message. Further messages become available
        after your invitation is accepted.
      </p>

      <label for="dm-intro-message">Introductory message</label>

      <textarea
        id="dm-intro-message"
        v-model="introMessage"
        rows="4"
        maxlength="2000"
        required
        :disabled="sending"
      ></textarea>

      <p>{{ introMessage.length }} / 2000 characters</p>

      <button
        type="submit"
        :disabled="sending || !introMessage.trim()"
      >
        {{ sending ? 'Sending…' : 'Send invitation' }}
      </button>

      <p v-if="error" role="alert">{{ error }}</p>
    </form>

    <button
      type="button"
      :disabled="sending"
      @click="emit('close')"
    >
      {{ result ? 'Close' : 'Cancel' }}
    </button>
  </section>
</template>