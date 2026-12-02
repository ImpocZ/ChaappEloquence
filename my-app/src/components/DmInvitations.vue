<script setup>
import { onMounted, ref } from 'vue';

const emit = defineEmits(['accepted']);

const invitations = ref([]);
const loading = ref(false);
const busy = ref(false);
const error = ref('');

async function loadInvitations() {
  loading.value = true;
  error.value = '';

  try {
    const response = await fetch('/api/dms/invitations', {
      credentials: 'include',
    });

    if (!response.ok) throw new Error('Could not load invitations.');

    invitations.value = await response.json();
  } catch (err) {
    error.value = err.message;
  } finally {
    loading.value = false;
  }
}

async function respond(roomId, decision) {
  busy.value = true;
  error.value = '';

  try {
    const response = await fetch(
      `/api/dms/invitations/${roomId}/respond`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      },
    );

    if (!response.ok) throw new Error('Could not respond to invitation.');

    invitations.value = invitations.value.filter(
      invitation => invitation.room_id !== roomId,
    );

    if (decision === 'accepted') emit('accepted');
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = false;
  }
}

onMounted(loadInvitations);
</script>

<template>
  <section
    class="mb-4 rounded-xl border border-yellow-300 bg-yellow-100 p-3 text-yellow-950"
    aria-labelledby="invitation-heading"
  >
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h3
        id="invitation-heading"
        class="flex items-center gap-2 text-sm font-bold"
      >
        <span
          v-if="invitations.length"
          class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-700 text-sm font-black text-white"
          aria-hidden="true"
        >
          !
        </span>

        DM requests ({{ invitations.length }})
      </h3>

      <button
        type="button"
        class="rounded-md px-2 py-1 text-xs font-medium hover:bg-yellow-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-yellow-800 disabled:cursor-wait disabled:opacity-50"
        :disabled="loading || busy"
        @click="loadInvitations"
      >
        Refresh
      </button>
    </header>

    <p
      v-if="error"
      class="mt-3 text-sm text-red-800"
      role="alert"
    >
      {{ error }}
    </p>

    <p v-if="loading" class="mt-3 text-sm" role="status">
      Loading…
    </p>

    <article
      v-for="invitation in invitations"
      :key="invitation.room_id"
      class="mt-3 border-t border-yellow-300 pt-3"
    >
      <div class="flex items-center gap-2">
        <img
          v-if="invitation.avatar"
          :src="invitation.avatar"
          class="h-8 w-8 shrink-0 rounded-full object-cover"
          alt=""
          referrerpolicy="no-referrer"
        >

        <strong class="min-w-0 break-words text-sm">
          {{ invitation.username }}
        </strong>
      </div>

      <p class="my-3 whitespace-pre-wrap break-words text-sm">
        {{ invitation.intro_message }}
      </p>

      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          class="rounded-md bg-green-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-800 disabled:cursor-wait disabled:opacity-50"
          :disabled="busy"
          @click="respond(invitation.room_id, 'accepted')"
        >
          Accept
        </button>

        <button
          type="button"
          class="rounded-md bg-red-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-800 disabled:cursor-wait disabled:opacity-50"
          :disabled="busy"
          @click="respond(invitation.room_id, 'declined')"
        >
          Deny
        </button>
      </div>
    </article>

    <p
      v-if="!loading && !error && !invitations.length"
      class="mt-3 text-sm"
    >
      No pending requests.
    </p>
  </section>
</template>