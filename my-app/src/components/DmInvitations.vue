<script setup>
import { nextTick, onMounted, ref } from 'vue';

const emit = defineEmits(['accepted']);

const invitations = ref([]);
const selected = ref(null);
const dialog = ref(null);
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

    if (!response.ok) {
      throw new Error('Could not load invitations.');
    }

    invitations.value = await response.json();
  } catch (err) {
    error.value = err.message;
  } finally {
    loading.value = false;
  }
}

async function openInvitation(invitation) {
  selected.value = invitation;
  error.value = '';

  await nextTick();
  dialog.value.showModal();
}

function closeDialog() {
  if (!busy.value) dialog.value.close();
}

async function respond(decision) {
  if (busy.value || !selected.value) return;

  const roomId = selected.value.room_id;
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

    if (!response.ok) {
      throw new Error('Could not respond to invitation.');
    }

    invitations.value = invitations.value.filter(
      invitation => invitation.room_id !== roomId,
    );

    dialog.value.close();

    if (decision === 'accepted') emit('accepted', roomId);
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = false;
  }
}

onMounted(loadInvitations);
defineExpose({
  refresh: loadInvitations,
});
</script>

<template>
  <section
    class="rounded-xl border border-yellow-300 bg-yellow-100 p-3 text-yellow-950"
    aria-labelledby="invitation-heading"
  >
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h2 id="invitation-heading" class="text-sm font-bold">
        <span
          v-if="invitations.length"
          class="mr-1 font-black text-red-700"
          aria-hidden="true"
        >!</span>
        Requests ({{ invitations.length }})
      </h2>

      <button v-if="error"
        type="button"
        class="rounded px-2 py-1 text-xs hover:bg-yellow-200 disabled:opacity-50"
        :disabled="loading || busy"
        @click="loadInvitations"
      >
        Retry
      </button>
    </header>

    <p v-if="error" class="mt-2 text-sm text-red-800" role="alert">
      {{ error }}
    </p>

    <p v-if="loading" class="mt-2 text-sm" role="status">
      Loading…
    </p>

    <ul class="mt-2 space-y-1">
      <li
        v-for="invitation in invitations"
        :key="invitation.room_id"
      >
        <button
          type="button"
          class="flex w-full items-center gap-2 rounded-lg p-2 text-left hover:bg-yellow-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-yellow-800"
          aria-haspopup="dialog"
          @click="openInvitation(invitation)"
        >
          <img
            v-if="invitation.avatar"
            :src="invitation.avatar"
            class="h-8 w-8 shrink-0 rounded-full object-cover"
            alt=""
            referrerpolicy="no-referrer"
          >
          <span
            v-else
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-yellow-300 font-bold"
            aria-hidden="true"
          >
            {{ invitation.username?.charAt(0).toUpperCase() || '?' }}
          </span>

          <span class="min-w-0 break-words text-sm font-medium">
            {{ invitation.username }}
          </span>
        </button>
      </li>
    </ul>

    <p
      v-if="!loading && !error && !invitations.length"
      class="mt-2 text-sm"
    >
      No pending requests.
    </p>
  </section>

  <dialog
    ref="dialog"
    class="m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl bg-white p-5 text-slate-900 shadow-xl backdrop:bg-black/50"
    aria-labelledby="request-dialog-heading"
    @close="selected = null"
    @cancel="busy && $event.preventDefault()"
  >
    <template v-if="selected">
      <header class="flex items-center justify-between gap-3">
        <h2 id="request-dialog-heading" class="min-w-0 break-words font-bold">
          DM request from {{ selected.username }}
        </h2>

        <button
          type="button"
          class="shrink-0 rounded px-2 py-1 text-sm hover:bg-slate-100 disabled:opacity-50"
          :disabled="busy"
          autofocus
          @click="closeDialog"
        >
          Close
        </button>
      </header>

      <p class="my-5 whitespace-pre-wrap break-words rounded-lg bg-yellow-50 p-3">
        {{ selected.intro_message }}
      </p>

      <p v-if="error" class="mb-3 text-sm text-red-800" role="alert">
        {{ error }}
      </p>

      <div class="flex justify-end gap-2" :aria-busy="busy">
        <button
          type="button"
          class="rounded-lg bg-red-800 px-4 py-2 font-medium text-white hover:bg-red-900 disabled:opacity-50"
          :disabled="busy"
          @click="respond('declined')"
        >
          Deny
        </button>

        <button
          type="button"
          class="rounded-lg bg-green-800 px-4 py-2 font-medium text-white hover:bg-green-900 disabled:opacity-50"
          :disabled="busy"
          @click="respond('accepted')"
        >
          Accept
        </button>
      </div>
    </template>
  </dialog>
</template>