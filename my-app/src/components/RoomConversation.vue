<script setup>
import { nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { io } from "socket.io-client";
import GifPicker from "./GifPicker.vue";
import ChatIcon from "./ChatIcon.vue";
import MessageActionsSheet from "./MessageActionsSheet.vue";

const props = defineProps({
  roomId: { type: String, required: true },
  title: { type: String, required: true },
  currentUsername: { type: String, required: true },
  roomType: { type: String, required: true },
  dmUsernames: { type: Array, default: () => [] },
});

const emit = defineEmits(["dm-request", "forward-request"]);

const messages = ref([]);
const loading = ref(true);
const error = ref("");
const draft = ref("");
const sending = ref(false);
const sendError = ref("");
const replyingTo = ref(null);
const openMenuId = ref(null);
const draftInput = ref(null);
const contextMessageId = ref(null);
const jumping = ref(false);
const jumpError = ref("");
const messageList = ref(null);
const deleting = ref(false);
const deleteError = ref("");
const gifDialog = ref(null);
const gifPickerOpen = ref(false);
const selectedGif = ref(null);
const deleteDialog = ref(null);
const messageToDelete = ref(null);
const messageActionsSheet = ref(null);
const atLatest = ref(true);

function formatTime(value) {
  return new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDate(value) {
  return new Date(value).toLocaleString();
}

function resizeDraft() {
  const input = draftInput.value;
  if (!input) return;

  // Reset first so deleting text also shrinks the field.
  input.style.height = "auto";

  const maximumHeight = Math.max(
    48,
    Math.min(192, (window.visualViewport?.height ?? window.innerHeight) * 0.22),
  );

  input.style.height = `${Math.min(input.scrollHeight, maximumHeight)}px`;
  input.style.overflowY =
    input.scrollHeight > maximumHeight ? "auto" : "hidden";
}

function handleDraftKeydown(event) {
  if (
    event.key !== "Enter" ||
    event.shiftKey ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.isComposing ||
    event.keyCode === 229
  ) {
    return;
  }

  event.preventDefault();
  sendMessage();
}

watch(draft, resizeDraft, { flush: "post" });

function isAtBottom() {
  const list = messageList.value;
  if (!list) return true;

  const distanceFromBottom =
    list.scrollHeight - list.scrollTop - list.clientHeight;

  return distanceFromBottom <= 40;
}

function updateScrollState() {
  atLatest.value = isAtBottom();
}

async function scrollToBottom() {
  await nextTick();

  const list = messageList.value;
  if (!list) return;

  list.scrollTop = list.scrollHeight;
  updateScrollState();
}

async function loadMessages() {
  error.value = "";

  try {
    const url = contextMessageId.value
      ? `/api/rooms/${props.roomId}/messages/${contextMessageId.value}/context`
      : `/api/rooms/${props.roomId}/messages`;

    const response = await fetch(url, {
      credentials: "include",
    });

    if (response.status === 401) {
      error.value = "Your session expired. Sign in again to load messages.";
      return;
    }

    if (response.status === 403) {
      error.value = "You do not have access to this room.";
      return;
    }

    if (!response.ok) {
      throw new Error(`Message request failed (${response.status})`);
    }

    const incomingMessages = await response.json();

    const followLatest = !contextMessageId.value && isAtBottom();

    messages.value = incomingMessages;
    loading.value = false;

    if (followLatest) {
      await scrollToBottom();
    }

    if (replyingTo.value) {
      const original = messages.value.find(
        (message) => message.message_id === replyingTo.value.message_id,
      );

      if (original && !canUseMessage(original)) {
        replyingTo.value = null;
        sendError.value = "That message is no longer available for replies.";
      }
    }
  } catch (err) {
    console.error("Could not load messages:", err);
    error.value = "Could not load messages. Try refreshing.";
  } finally {
    loading.value = false;
    await nextTick();
    updateScrollState();
  }
}

async function toggleMenu(messageId) {
  openMenuId.value = openMenuId.value === messageId ? null : messageId;

  // Only scroll when opening a menu on a phone.
  if (
    openMenuId.value === null ||
    !window.matchMedia("(max-width: 639px)").matches
  ) {
    return;
  }

  // Wait until Vue has displayed the buttons.
  await nextTick();

  if (openMenuId.value !== messageId) return;

  const list = messageList.value;
  const menu = document.getElementById(
    `${messageElementId(messageId)}-options`,
  );

  if (!list || !menu) return;

  const listBounds = list.getBoundingClientRect();
  const menuBounds = menu.getBoundingClientRect();

  const visibleTop = listBounds.top + list.clientTop + 8;
  const visibleBottom = listBounds.top + list.clientTop + list.clientHeight - 8;

  let distance = 0;

  if (menuBounds.bottom > visibleBottom) {
    distance = menuBounds.bottom - visibleBottom;
  } else if (menuBounds.top < visibleTop) {
    distance = menuBounds.top - visibleTop;
  }

  if (distance !== 0) {
    list.scrollBy({
      top: distance,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
  }
}

function canUseMessage(message) {
  return !message.deleted_at && message.author_deleted === false;
}

function canContact(message) {
  return (
    canUseMessage(message) &&
    props.roomType === "general" &&
    Boolean(message.username) &&
    Boolean(props.currentUsername) &&
    message.username.toLowerCase() !== props.currentUsername.toLowerCase()
  );
}

function dmActionLabel(message) {
  const hasDm = props.dmUsernames.some(
    (username) => username?.toLowerCase() === message.username?.toLowerCase(),
  );

  return hasDm ? "Open DM" : "Invite to DM";
}

function requestDm(message) {
  if (!canContact(message)) return;

  openMenuId.value = null;
  emit("dm-request", message.username);
}

function requestForward(message) {
  if (!canUseMessage(message) || sending.value) return;

  openMenuId.value = null;
  emit("forward-request", message);
}

async function openGifPicker() {
  if (sending.value) return;
  gifPickerOpen.value = true;

  await nextTick();
  gifDialog.value?.showModal();
}

async function selectGif(gif) {
  selectedGif.value = gif;
  gifDialog.value?.close();

  await nextTick();
  draftInput.value?.focus({ preventScroll: true });
}

// Changed to a dialogue to avoid problems with prompt() and confirm()
function deleteMessage(message) {
  if (!message.is_own || message.deleted_at || deleting.value) return;
  if (!deleteDialog.value || deleteDialog.value.open) return;

  messageToDelete.value = message;
  deleteError.value = "";
  openMenuId.value = null;
  deleteDialog.value.showModal();
}

async function confirmDeleteMessage() {
  const message = messageToDelete.value;
  if (!message || deleting.value) return;

  deleting.value = true;
  deleteError.value = "";

  try {
    const response = await fetch(
      `/api/rooms/${props.roomId}/messages/${message.message_id}`,
      {
        method: "DELETE",
        credentials: "include",
      },
    );

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Could not delete the message.");
    }

    deleteDialog.value.close();
    await loadMessages();
  } catch (err) {
    deleteError.value = err.message;
  } finally {
    deleting.value = false;
  }
}

async function selectReply(message) {
  if (!canUseMessage(message) || sending.value) return;

  replyingTo.value = {
    message_id: message.message_id,
    username: message.username,
    content: message.content,
    attachment: message.attachment,
  };

  openMenuId.value = null;
  sendError.value = "";

  await nextTick();
  draftInput.value?.focus();
}

async function sendMessage() {
  const content = draft.value.trim();

  if ((!content && !selectedGif.value) || sending.value) return;

  sending.value = true;
  sendError.value = "";
  openMenuId.value = null;

  try {
    const response = await fetch(`/api/rooms/${props.roomId}/messages`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content,
        gif_slug: selectedGif.value?.slug ?? null,
        reply_to_message_id: replyingTo.value?.message_id ?? null,
      }),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      sendError.value = data.error || "Could not send your message.";
      return;
    }

    draft.value = "";
    selectedGif.value = null;
    replyingTo.value = null;
    contextMessageId.value = null;
    jumpError.value = "";

    await loadMessages();
  } catch {
    sendError.value =
      "Could not confirm the send. Check the room before retrying.";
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
  jumpError.value = "";
  openMenuId.value = null;

  try {
    const response = await fetch(
      `/api/rooms/${props.roomId}/messages/${messageId}/context`,
      { credentials: "include" },
    );

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      jumpError.value = data.error || "Could not find the original message.";
      return;
    }

    const history = await response.json();
    const original = history.find(
      (message) => message.message_id === messageId,
    );

    if (!original || original.deleted_at) {
      jumpError.value = "Original message deleted or unavailable.";
      return;
    }

    contextMessageId.value = messageId;
    messages.value = history;

    await nextTick();

    const element = document.getElementById(messageElementId(messageId));

    if (element) {
      element.focus({ preventScroll: true });
      element.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });

      element.animate(
        [
          { backgroundColor: "rgba(129, 140, 248, 0.4)" },
          { backgroundColor: "transparent" },
        ],
        { duration: 1800 },
      );
    }
  } catch (err) {
    console.error("Could not jump to message:", err);
    jumpError.value = "Could not load the original message. Try again.";
  } finally {
    jumping.value = false;
  }
}

async function returnToLatest() {
  contextMessageId.value = null;
  jumpError.value = "";

  await loadMessages();

  if (!error.value && contextMessageId.value === null) {
    await scrollToBottom();
  }
}

let socket;
let listResizeObserver;

onMounted(() => {
  loadMessages();

  socket = io({
    withCredentials: true,
    auth: { roomId: props.roomId },
  });

  socket.on("room:ready", loadMessages);
  socket.on("messages:changed", loadMessages);

  window.addEventListener("resize", resizeDraft);
  window.visualViewport?.addEventListener("resize", resizeDraft);
  resizeDraft();
  listResizeObserver = new ResizeObserver(async () => {
    const followLatest = atLatest.value && !contextMessageId.value;
    await nextTick();
    if (followLatest) await scrollToBottom();
    else updateScrollState();
  });
  if (messageList.value) listResizeObserver.observe(messageList.value);

  socket.on("connect_error", (err) => {
    console.error("Chat socket could not connect:", err.message);
  });
});

onUnmounted(() => {
  window.removeEventListener("resize", resizeDraft);
  window.visualViewport?.removeEventListener("resize", resizeDraft);
  listResizeObserver?.disconnect();
  socket?.disconnect();
});
</script>

<template>
  <section
    class="flex h-full min-h-0 min-w-0 flex-col"
    @keydown.esc="openMenuId = null"
  >
    <header
      class="hidden min-h-20 shrink-0 items-center gap-2 border-b border-[var(--line)] px-5 py-4 lg:flex"
    >
      <ChatIcon
        :name="props.roomType === 'general' ? 'hash' : 'chat'"
        class="!h-6 !w-6 shrink-0"
      />
      <div class="min-w-0">
        <h1 class="break-words text-lg font-semibold">{{ props.title }}</h1>
        <p class="mt-1 text-xs text-[var(--muted)]">
          {{
            props.roomType === "general"
              ? "A place for everyone"
              : "Your private conversation"
          }}
        </p>
      </div>
    </header>
    <p
      v-if="deleteError || jumpError"
      role="alert"
      class="shrink-0 px-4 py-2 text-sm text-[var(--danger)]"
    >
      {{ deleteError || jumpError }}
    </p>
    <p v-if="loading" role="status" class="p-5 text-sm text-[var(--muted)]">
      Loading messages…
    </p>
    <p v-else-if="error" role="alert" class="p-5 text-sm text-[var(--danger)]">
      {{ error }}
    </p>
    <p v-else-if="!messages.length" class="p-5 text-sm text-[var(--muted)]">
      No messages yet. Start the conversation.
    </p>
    <div class="relative flex min-h-0 flex-1 flex-col">
      <ul
        v-show="!loading && !error"
        ref="messageList"
        aria-label="Messages"
        @scroll.passive="updateScrollState"
        class="chat-scroll min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 sm:p-4"
      >
        <li
          v-for="message in messages"
          :key="message.message_id"
          :id="messageElementId(message.message_id)"
          tabindex="-1"
          @pointerdown="messageActionsSheet?.startPress($event, message)"
          @contextmenu="messageActionsSheet?.preventNativeMenu($event, message)"
          class="group rounded-md border border-[var(--line)] bg-[var(--panel)] p-3 sm:p-4 message-long-press"
        >
          <header class="flex items-start gap-3">
            <button
              v-if="canContact(message)"
              type="button"
              class="shrink-0 rounded-full"
              :aria-label="`${dmActionLabel(message)} with ${message.username}`"
              @click="requestDm(message)"
            >
              <img
                v-if="message.avatar"
                :src="message.avatar"
                alt=""
                referrerpolicy="no-referrer"
                class="h-9 w-9 rounded-full object-cover"
              /><span
                v-else
                class="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-400/30 font-semibold text-[var(--accent)]"
                >{{ message.username?.charAt(0).toUpperCase() || "?" }}</span
              >
            </button>
            <span v-else class="shrink-0"
              ><img
                v-if="message.avatar"
                :src="message.avatar"
                alt=""
                referrerpolicy="no-referrer"
                class="h-9 w-9 rounded-full object-cover"
              /><span
                v-else
                class="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-400/20 font-semibold text-[var(--muted)]"
                >{{ message.username?.charAt(0).toUpperCase() || "?" }}</span
              ></span
            >
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <button
                  v-if="canContact(message)"
                  type="button"
                  class="min-w-0 break-words text-left text-sm font-semibold hover:text-[var(--accent)] hover:underline"
                  :aria-label="`${dmActionLabel(message)} with ${message.username}`"
                  @click="requestDm(message)"
                >
                  {{ message.username }}</button><strong
                  v-else
                  class="min-w-0 break-words text-sm"
                  >{{ message.username }}</strong
                >
                <time
                  :datetime="message.created_at"
                  :title="formatDate(message.created_at)"
                  class="text-[11px] text-[var(--muted)]"
                  >{{ formatTime(message.created_at) }}</time
                >
              </div>
            </div>
            <div v-if="canUseMessage(message)" class="flex shrink-0 items-end">
              <button
                type="button"
                class="icon-button hidden !h-8 !w-8 opacity-0 focus:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 xl:inline-flex"
                aria-label="Reply"
                :disabled="sending"
                @click="selectReply(message)"
              >
                <ChatIcon name="reply" class="!h-4 !w-4" />
              </button>
              <button
                type="button"
                class="icon-button hidden !h-8 !w-8 opacity-0 focus:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 xl:inline-flex"
                aria-label="Forward"
                :disabled="sending"
                @click="requestForward(message)"
              >
                <ChatIcon name="forward" class="!h-4 !w-4" />
              </button>
              <button
                type="button"
                class="message-more-button icon-button hidden !h-8 !w-8 opacity-0 focus:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 sm:inline-flex"
                aria-label="Message options"
                :aria-expanded="openMenuId === message.message_id"
                @click="toggleMenu(message.message_id)"
              >
                <ChatIcon name="more" class="!h-4 !w-4" />
              </button>

              <button
                type="button"
                class="sr-only focus:not-sr-only sm:hidden"
                aria-label="Message options"
                aria-haspopup="dialog"
                @click="messageActionsSheet?.open(message)"
              >
                Message options
              </button>
            </div>
          </header>
          <div
            v-if="openMenuId === message.message_id && canUseMessage(message)"
            :id="`${messageElementId(message.message_id)}-options`"
            class="my-3 hidden w-fit max-w-full flex-wrap gap-1 rounded-md border border-[var(--line)] bg-[var(--surface)] p-1 sm:ml-auto sm:flex"
          >
            <button
              type="button"
              class="chat-button w-full border-transparent sm:w-auto"
              :disabled="sending"
              @click="selectReply(message)"
            >
              <ChatIcon name="reply" class="!h-4 !w-4" />
              Reply
            </button>

            <button
              type="button"
              class="chat-button w-full border-transparent sm:w-auto"
              :disabled="sending"
              @click="requestForward(message)"
            >
              <ChatIcon name="forward" class="!h-4 !w-4" />
              Forward
            </button>

            <button
              v-if="canContact(message)"
              type="button"
              class="chat-button col-span-2 w-full border-transparent sm:w-auto"
              @click="requestDm(message)"
            >
              <ChatIcon name="chat" class="!h-4 !w-4" />
              {{ dmActionLabel(message) }}
            </button>

            <button
              v-if="message.is_own"
              type="button"
              class="chat-button col-span-2 w-full border-transparent text-[var(--danger)] hover:bg-red-500/15 hover:text-red-700 dark:hover:text-red-300 sm:w-auto"
              :disabled="deleting"
              @click="deleteMessage(message)"
            >
              <ChatIcon name="trash" class="!h-4 !w-4" />
              Delete
            </button>
          </div>
          <div class="mt-2 min-w-0 pl-12 text-sm leading-relaxed">
            <p v-if="message.deleted_at" class="italic text-[var(--muted)]">
              Original message deleted
            </p>
            <template v-else>
              <blockquote
                v-if="message.reply"
                class="mb-3 rounded border-l-[3px] border-[var(--accent)] bg-indigo-400/10 px-3 py-2"
              >
                <span
                  v-if="message.reply.deleted_at"
                  class="text-xs italic text-[var(--muted)]"
                  >Original message deleted</span
                >
                <button
                  v-else
                  type="button"
                  class="block w-full text-left"
                  :disabled="jumping"
                  :aria-label="`Jump to original message by ${message.reply.username}`"
                  @click="jumpToMessage(message.reply.message_id)"
                >
                  <strong
                    class="block break-words text-xs text-[var(--accent)]"
                    >{{ message.reply.username }}</strong><span
                    v-if="message.reply.content"
                    class="block break-words text-xs"
                    >{{ message.reply.content }}</span
                  ><img
                    v-if="message.reply.attachment"
                    :src="message.reply.attachment.url"
                    alt="GIF in original message"
                    width="80"
                    height="60"
                    class="mt-1 h-[60px] w-20 rounded object-contain"
                  />
                </button>
              </blockquote>
              <p
                v-if="message.is_forwarded"
                class="mb-2 flex items-center gap-2 text-xs italic text-[var(--muted)]"
              >
                <ChatIcon name="forward" class="!h-3.5 !w-3.5" />Sent forward
              </p>
              <p
                v-if="message.content"
                class="whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
              >
                {{ message.content }}
              </p>
              <img
                v-if="message.attachment"
                :src="message.attachment.url"
                alt="GIF attachment"
                width="256"
                height="192"
                class="mt-2 h-48 w-64 max-w-full rounded-md object-contain"
              />
            </template>
          </div>
        </li>
      </ul>
      <button
        v-if="!loading && !error && (contextMessageId || !atLatest)"
        type="button"
        class="absolute bottom-3 left-1/2 z-10 inline-flex max-w-[calc(100%_-_1.5rem)] -translate-x-1/2 items-center justify-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold text-[var(--accent)] shadow-lg hover:bg-[var(--hover)] disabled:opacity-50"
        :disabled="jumping"
        @click="returnToLatest"
      >
        <ChatIcon name="chevron" class="!h-4 !w-4" />
        Back to latest messages
      </button>
    </div>

    <form
      v-if="!loading && !error"
      class="message-composer shrink-0 border-t border-[var(--line)] bg-[var(--surface)] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4"
      @submit.prevent="sendMessage"
    >
      <div v-if="replyingTo || selectedGif" class="composer-previews">
        <div
          v-if="replyingTo"
          class="composer-reply mb-3 flex items-start gap-3 rounded-md border-l-[3px] border-[var(--accent)] bg-[var(--panel)] p-3"
        >
          <div class="min-w-0 flex-1">
            <strong class="block break-words text-xs text-[var(--accent)]"
              >Replying to {{ replyingTo.username }}</strong
            >
            <p
              v-if="replyingTo.content"
              class="mt-1 truncate text-xs text-[var(--muted)]"
            >
              {{ replyingTo.content.slice(0, 150) }}
            </p>
            <img
              v-if="replyingTo.attachment"
              :src="replyingTo.attachment.url"
              alt="GIF you are replying to"
              width="80"
              height="60"
              class="mt-1 h-[60px] w-20 rounded object-contain"
            />
          </div>
          <button
            type="button"
            class="icon-button !h-8 !w-8"
            aria-label="Cancel reply"
            :disabled="sending"
            @click="replyingTo = null"
          >
            <ChatIcon name="close" />
          </button>
        </div>
        <div
          v-if="selectedGif"
          class="composer-gif mb-3 flex items-start gap-2 rounded-md border border-[var(--line)] bg-[var(--panel)] p-2"
        >
          <img
            :src="selectedGif.url"
            :alt="selectedGif.title || 'Selected GIF'"
            :width="selectedGif.width"
            :height="selectedGif.height"
            class="max-h-28 min-w-0 max-w-[calc(100%_-_3rem)] rounded object-contain"
          /><button
            type="button"
            class="icon-button ml-auto"
            aria-label="Remove GIF"
            :disabled="sending"
            @click="selectedGif = null"
          >
            <ChatIcon name="close" />
          </button>
        </div>
      </div>
      <div
        class="composer-row flex min-w-0 items-end gap-2 rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 py-1.5 focus-within:border-[var(--accent)]"
      >
        <label for="message-draft" class="sr-only">Message</label>
        <textarea
          id="message-draft"
          ref="draftInput"
          v-model="draft"
          rows="1"
          :disabled="sending"
          maxlength="2000"
          :placeholder="`Message ${props.roomType === 'general' ? '#' : ''}${props.title}`"
          autocomplete="off"
          class="min-w-0 flex-1 resize-none overflow-y-hidden whitespace-pre-wrap break-words border-0 bg-transparent px-0 py-2 text-base leading-6 outline-none placeholder:text-[var(--muted)] sm:text-sm"
          @keydown="handleDraftKeydown"
        ></textarea>
        <button
          type="button"
          class="chat-button !min-h-9 shrink-0 !px-2 !py-1 text-xs font-bold"
          :disabled="sending"
          aria-label="Choose a GIF"
          aria-haspopup="dialog"
          @click="openGifPicker"
        >
          GIF
        </button>
        <button
          type="submit"
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-indigo-500 text-white hover:bg-indigo-400 disabled:opacity-40"
          :disabled="sending || (!draft.trim() && !selectedGif)"
          :aria-label="sending ? 'Sending message' : 'Send message'"
        >
          <ChatIcon name="send" />
        </button>
      </div>
      <p
        class="mt-1 text-right text-xs"
        :class="
          draft.length >= 1800
            ? 'text-amber-600 dark:text-amber-400'
            : 'text-[var(--muted)]'
        "
      >
        {{ draft.length }} / 2000
      </p>
      <p
        v-if="sendError"
        role="alert"
        class="mt-2 text-sm text-[var(--danger)]"
      >
        {{ sendError }}
      </p>
      <p
        class="mt-1.5 hidden text-right text-[10px] text-[var(--muted)] sm:block"
      >
        Enter to send
      </p>
    </form>
    <dialog
      ref="gifDialog"
      class="keyboard-dialog chat-dialog !max-w-lg"
      aria-labelledby="gif-picker-title"
      @close="gifPickerOpen = false"
    >
      <header class="mb-4 flex items-center justify-between gap-3">
        <h2 id="gif-picker-title" class="font-semibold">Choose a GIF</h2>
        <button
          type="button"
          class="icon-button"
          aria-label="Close GIF picker"
          @click="gifDialog.close()"
        >
          <ChatIcon name="close" />
        </button>
      </header>
      <GifPicker v-if="gifPickerOpen" @select="selectGif" />
    </dialog>
    <dialog
      ref="deleteDialog"
      class="keyboard-dialog chat-dialog !max-w-sm"
      aria-labelledby="delete-message-title"
      aria-describedby="delete-message-description"
      :aria-busy="deleting"
      @cancel="deleting && $event.preventDefault()"
      @close="
        messageToDelete = null;
        deleteError = '';
      "
    >
      <h2 id="delete-message-title" class="text-lg font-semibold">
        Delete message?
      </h2>

      <p
        id="delete-message-description"
        class="mt-3 text-sm text-[var(--muted)]"
      >
        This message will be deleted from the conversation. You cannot undo
        this.
      </p>

      <p
        v-if="deleteError"
        role="alert"
        class="mt-3 text-sm text-[var(--danger)]"
      >
        {{ deleteError }}
      </p>

      <div class="mt-6 flex justify-end gap-2">
        <button
          type="button"
          class="chat-button"
          autofocus
          :disabled="deleting"
          @click="deleteDialog.close()"
        >
          Cancel
        </button>

        <button
          type="button"
          class="chat-button border-transparent bg-red-700 text-white hover:bg-red-800"
          :disabled="deleting"
          @click="confirmDeleteMessage"
        >
          {{ deleting ? "Deleting…" : "Delete message" }}
        </button>
      </div>
    </dialog>
    <MessageActionsSheet
      ref="messageActionsSheet"
      :messages="messages"
      :can-use-message="canUseMessage"
      :can-contact="canContact"
      :dm-action-label="dmActionLabel"
      :sending="sending"
      :deleting="deleting"
      @reply="selectReply"
      @forward="requestForward"
      @dm-request="requestDm"
      @delete="deleteMessage"
    />
  </section>
</template>

<style scoped>
@media (max-width: 639px) {
  .message-long-press {
    -webkit-touch-callout: none;
  }
}

/* Keep the control visible on larger touch screens without hover. */
@media (min-width: 640px) and (hover: none) {
  .message-more-button {
    opacity: 1;
  }
}
</style>
