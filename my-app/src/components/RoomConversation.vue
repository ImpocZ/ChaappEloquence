<script setup>
import { nextTick, onMounted, onUnmounted, ref } from 'vue';
import { io } from 'socket.io-client';
import GifPicker from './GifPicker.vue';

const props = defineProps({
  roomId: { type: String, required: true },
  title: { type: String, required: true },
  currentUsername: { type: String, required: true },
  roomType: { type: String, required: true },
  dmUsernames: { type: Array, default: () => [] },
});

const emit = defineEmits(['dm-request', 'forward-request']);

const messages = ref([]);
const loading = ref(true);
const error = ref('');
const draft = ref('');
const sending = ref(false);
const sendError = ref('');
const replyingTo = ref(null);
const openMenuId = ref(null);
const draftInput = ref(null);
const contextMessageId = ref(null);
const jumping = ref(false);
const jumpError = ref('');
const messageList = ref(null);
const deleting = ref(false);
const deleteError = ref('');
const gifDialog = ref(null);
const selectedGif = ref(null);

function formatDate(value) {
  return new Date(value).toLocaleString();
}

function isAtBottom() {
  const list = messageList.value;
  if (!list) return true;

  const distanceFromBottom =
    list.scrollHeight - list.scrollTop - list.clientHeight;

  return distanceFromBottom <= 40;
}

async function scrollToBottom() {
  await nextTick();

  const list = messageList.value;
  if (!list) return;

  list.scrollTop = list.scrollHeight;
}

async function loadMessages() {
  error.value = '';

  try {
    const url = contextMessageId.value
      ? `/api/rooms/${props.roomId}/messages/${contextMessageId.value}/context`
      : `/api/rooms/${props.roomId}/messages`;

    const response = await fetch(url, {
      credentials: 'include',
    });

    if (response.status === 401) {
      error.value = 'Your session expired. Sign in again to load messages.';
      return;
    }

    if (response.status === 403) {
      error.value = 'You do not have access to this room.';
      return;
    }

    if (!response.ok) {
      throw new Error(`Message request failed (${response.status})`);
    }

    const incomingMessages = await response.json();

    const followLatest =
      !contextMessageId.value && isAtBottom();

    messages.value = incomingMessages;
    loading.value = false;

    if (followLatest) {
      await scrollToBottom();
    }

    if (replyingTo.value) {
      const original = messages.value.find(
        message => message.message_id === replyingTo.value.message_id,
      );

      if (original && !canUseMessage(original)) {
        replyingTo.value = null;
        sendError.value =
          'That message is no longer available for replies.';
      }
    }
  } catch (err) {
    console.error('Could not load messages:', err);
    error.value = 'Could not load messages. Try refreshing.';
  } finally {
    loading.value = false;
  }
}

function toggleMenu(messageId) {
  openMenuId.value =
    openMenuId.value === messageId ? null : messageId;
}

function canUseMessage(message) {
  return (
    !message.deleted_at &&
    message.author_deleted === false
  );
}

function canContact(message) {
  return (
    canUseMessage(message) &&
    props.roomType === 'general' &&
    Boolean(message.username) &&
    Boolean(props.currentUsername) &&
    message.username.toLowerCase() !== props.currentUsername.toLowerCase()
  );
}

function dmActionLabel(message) {
  const hasDm = props.dmUsernames.some(
    username =>
      username?.toLowerCase() === message.username?.toLowerCase(),
  );

  return hasDm ? 'Open DM' : 'Invite to DM';
}

function requestDm(message) {
  if (!canContact(message)) return;

  openMenuId.value = null;
  emit('dm-request', message.username);
}

function requestForward(message) {
  if (!canUseMessage(message) || sending.value) return;

  openMenuId.value = null;
  emit('forward-request', message);
}

async function openGifPicker() {
  if (sending.value) return;

  await nextTick();
  gifDialog.value?.showModal();
}

async function selectGif(gif) {
  selectedGif.value = gif;
  gifDialog.value?.close();

  await nextTick();
  draftInput.value?.focus({ preventScroll: true });
}

async function deleteMessage(message) {
  if (!message.is_own || message.deleted_at || deleting.value) return;

  if (!window.confirm('Delete this message?')) return;

  deleting.value = true;
  deleteError.value = '';
  openMenuId.value = null;

  try {
    const response = await fetch(
      `/api/rooms/${props.roomId}/messages/${message.message_id}`,
      {
        method: 'DELETE',
        credentials: 'include',
      },
    );

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Could not delete the message.');
    }

    await loadMessages();
  } catch (err) {
    deleteError.value = err.message;
  } finally {
    deleting.value = false;
  }
}

async function selectReply(message) {
  if (message.deleted_at || sending.value) return;

  replyingTo.value = {
    message_id: message.message_id,
    username: message.username,
    content: message.content,
    attachment: message.attachment,
  };

  openMenuId.value = null;
  sendError.value = '';

  await nextTick();
  draftInput.value?.focus();
}

async function sendMessage() {
  const content = draft.value.trim();

  if ((!content && !selectedGif.value) || sending.value) return;

  sending.value = true;
  sendError.value = '';
  openMenuId.value = null;

  try {
    const response = await fetch(
      `/api/rooms/${props.roomId}/messages`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content,
          gif_slug: selectedGif.value?.slug ?? null,
          reply_to_message_id: replyingTo.value?.message_id ?? null,
        }),
      },
    );

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      sendError.value = data.error || 'Could not send your message.';
      return;
    }

    draft.value = '';
    selectedGif.value = null;
    replyingTo.value = null;
    contextMessageId.value = null;
    jumpError.value = '';

    await loadMessages();
  } catch {
    sendError.value =
      'Could not confirm the send. Check the room before retrying.';
  } finally {
    sending.value = false;

    await nextTick();
    draftInput.value?.focus({ preventScroll: true });
  }
}

function messageElementId(messageId) {
  return `room-${props.roomId}-message-${messageId}`;
}

async function jumpToMessage(messageId) {
  if (jumping.value) return;

  jumping.value = true;
  jumpError.value = '';
  openMenuId.value = null;

  try {
    const response = await fetch(
      `/api/rooms/${props.roomId}/messages/${messageId}/context`,
      { credentials: 'include' },
    );

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      jumpError.value = data.error || 'Could not find the original message.';
      return;
    }

    const history = await response.json();
    const original = history.find(
      message => message.message_id === messageId,
    );

    if (!original || original.deleted_at) {
      jumpError.value = 'Original message deleted or unavailable.';
      return;
    }

    contextMessageId.value = messageId;
    messages.value = history;

    await nextTick();

    const element = document.getElementById(messageElementId(messageId));

    if (element) {
      element.focus({ preventScroll: true });
      element.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });

      element.animate(
        [
          { backgroundColor: 'rgba(129, 140, 248, 0.4)' },
          { backgroundColor: 'transparent' },
        ],
        { duration: 1800 },
      );
    }
  } catch (err) {
    console.error('Could not jump to message:', err);
    jumpError.value = 'Could not load the original message. Try again.';
  } finally {
    jumping.value = false;
  }
}

async function returnToLatest() {
  contextMessageId.value = null;
  jumpError.value = '';

  await loadMessages();

  if (!error.value && contextMessageId.value === null) {
    await scrollToBottom();
  }
}

let socket;

onMounted(() => {
  loadMessages();

  socket = io({
    withCredentials: true,
    auth: { roomId: props.roomId },
  });

  socket.on('room:ready', loadMessages);
  socket.on('messages:changed', loadMessages);

  socket.on('connect_error', err => {
    console.error('Chat socket could not connect:', err.message);
  });
});

onUnmounted(() => {
  socket?.disconnect();
});
</script>

<template>
  <section @keydown.esc="openMenuId = null">
    <h2>{{ props.title }}</h2>
    <p v-if="deleteError" class="text-red-500" role="alert">
      {{ deleteError }}
    </p>

    <button v-if="contextMessageId" type="button" :disabled="jumping" @click="returnToLatest">
      Back to latest messages
    </button>

    <p v-if="jumpError" role="alert">{{ jumpError }}</p>

    <p v-if="loading">Loading messages…</p>
    <p v-else-if="error" role="alert">{{ error }}</p>
    <p v-else-if="messages.length === 0">No messages yet.</p>

    <ul v-else ref="messageList" class="max-h-[60vh] overflow-y-auto">
      <li v-for="message in messages" :key="message.message_id" :id="messageElementId(message.message_id)"
        tabindex="-1">
        <header>
          <div class="flex items-center gap-2">
            <button v-if="canContact(message)" type="button"
              class="shrink-0 rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
              :aria-label="`${dmActionLabel(message)} with ${message.username}`" @click="requestDm(message)">
              <img v-if="message.avatar" :src="message.avatar" class="h-8 w-8 rounded-full object-cover" alt=""
                referrerpolicy="no-referrer">
              <span v-else
                class="flex h-8 w-8 items-center justify-center rounded-full bg-slate-200 font-bold text-slate-800"
                aria-hidden="true">
                {{ message.username.charAt(0).toUpperCase() }}
              </span>
            </button>

            <img v-else-if="message.avatar" :src="message.avatar" class="h-8 w-8 rounded-full object-cover" alt=""
              referrerpolicy="no-referrer">

            <button v-if="canContact(message)" type="button"
              class="rounded font-bold hover:text-sky-400 hover:underline"
              :aria-label="`${dmActionLabel(message)} with ${message.username}`" @click="requestDm(message)">
              {{ message.username }}
            </button>

            <strong v-else>{{ message.username }}</strong>
          </div>

          <div v-if="canUseMessage(message)">
            <button type="button" :aria-expanded="openMenuId === message.message_id" aria-label="Message options"
              @click="toggleMenu(message.message_id)">
              ⋯
            </button>

            <div v-if="openMenuId === message.message_id"
              class="flex flex-col gap-1 rounded-lg border border-slate-500 p-2">
              <button type="button" class="rounded px-3 py-2 text-left hover:bg-sky-700 hover:text-white"
                :disabled="sending" @click="selectReply(message)">
                Reply
              </button>
              <button type="button" class="rounded px-3 py-2 text-left hover:bg-sky-700 hover:text-white"
                :disabled="sending" @click="requestForward(message)">
                Forward
              </button>
              <button v-if="message.is_own" type="button"
                class="rounded px-3 py-2 text-left text-red-500 hover:bg-red-900 hover:text-white disabled:opacity-50"
                :disabled="deleting" @click="deleteMessage(message)">
                Delete
              </button>

              <button v-if="canContact(message)" type="button"
                class="rounded px-3 py-2 text-left hover:bg-sky-700 hover:text-white" @click="requestDm(message)">
                {{ dmActionLabel(message) }}
              </button>
            </div>
          </div>
        </header>

        <p v-if="message.deleted_at">
          Original message deleted
        </p>

        <template v-else>
          <blockquote v-if="message.reply">
            <span v-if="message.reply.deleted_at">
              Original message deleted
            </span>

            <button v-else type="button" :disabled="jumping"
              :aria-label="`Jump to original message by ${message.reply.username}`"
              @click="jumpToMessage(message.reply.message_id)">
              <strong>{{ message.reply.username }}</strong>

              <span v-if="message.reply.content">
                — {{ message.reply.content }}
              </span>

              <img v-if="message.reply.attachment" :src="message.reply.attachment.url" alt="GIF in original message"
                width="80" height="60" class="mt-1 h-[60px] w-20 rounded object-contain">
            </button>
          </blockquote>

          <div :class="{
            'my-2 rounded-lg border-l-4 border-sky-500 bg-sky-500/10 p-3':
              message.is_forwarded,
          }">
            <p v-if="message.is_forwarded" class="mb-1 text-xs font-semibold text-sky-500">
              Sent forward
            </p>

            <p v-if="message.content" class="whitespace-pre-wrap break-words">
              {{ message.content }}
            </p>

            <img v-if="message.attachment" :src="message.attachment.url" alt="GIF attachment" width="256" height="192"
              class="mt-2 h-48 w-64 max-w-full rounded-lg object-contain">
          </div>
        </template>

        <time :datetime="message.created_at">
          {{ formatDate(message.created_at) }}
        </time>
      </li>
    </ul>

    <form v-if="!loading && !error" @submit.prevent="sendMessage">
      <div v-if="replyingTo">
        <strong>Replying to {{ replyingTo.username }}</strong>

        <p v-if="replyingTo.content">
          {{ replyingTo.content.slice(0, 150) }}
        </p>

        <img v-if="replyingTo.attachment" :src="replyingTo.attachment.url" alt="GIF you are replying to" width="80"
          height="60" class="mt-1 h-[60px] w-20 rounded object-contain">

        <button type="button" aria-label="Cancel reply" :disabled="sending" @click="replyingTo = null">
          ✕
        </button>
      </div>

      <div v-if="selectedGif" class="my-3 w-fit max-w-full rounded-lg border border-slate-500 p-2">
        <img :src="selectedGif.url" :alt="selectedGif.title" :width="selectedGif.width" :height="selectedGif.height"
          class="max-h-40 max-w-full rounded object-contain">

        <button type="button" class="mt-2 rounded px-2 py-1 text-sm text-red-500 hover:bg-red-900 hover:text-white"
          :disabled="sending" @click="selectedGif = null">
          Remove GIF
        </button>
      </div>

      <label for="message-draft">Message</label>

      <input id="message-draft" ref="draftInput" v-model="draft" :disabled="sending" autocomplete="off" />

      <button type="button" class="rounded-lg bg-slate-700 px-3 py-2 text-white hover:bg-slate-600 disabled:opacity-50"
        :disabled="sending" aria-haspopup="dialog" @click="openGifPicker">
        GIF
      </button>

      <button type="submit" :disabled="sending || (!draft.trim() && !selectedGif)">
        {{ sending ? 'Sending…' : 'Send' }}
      </button>

      <p v-if="sendError" role="alert">{{ sendError }}</p>
    </form>
    <dialog ref="gifDialog"
      class="m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-xl bg-slate-900 p-4 text-slate-100 shadow-xl backdrop:bg-black/60"
      aria-labelledby="gif-picker-title">
      <header class="mb-3 flex items-center justify-between gap-3">
        <h2 id="gif-picker-title" class="font-bold">
          Choose a GIF
        </h2>

        <button type="button" class="rounded px-2 py-1 hover:bg-slate-700" aria-label="Close GIF picker"
          @click="gifDialog.close()">
          ✕
        </button>
      </header>

      <GifPicker @select="selectGif" />
    </dialog>
  </section>
</template>