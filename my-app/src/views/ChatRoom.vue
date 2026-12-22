<template>
  <p v-if="loading">Checking your sign-in…</p>
  <p v-else-if="error" role="alert">{{ error }}</p>

  <ChooseUsername v-else-if="user && user.username === null" @saved="user.username = $event" />

  <div v-else-if="user" class="p-4">
    <header class="mb-6 flex items-center gap-3">
      <button type="button" aria-haspopup="dialog" aria-label="Open your account settings"
        class="flex min-w-0 items-center gap-3 rounded-md bg-zinc-200 px-3 py-2 text-zinc-900 transition-colors hover:bg-zinc-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-600"
        @click="accountSettings?.open()">
        <img v-if="user.avatar" :src="user.avatar" alt="" referrerpolicy="no-referrer"
          class="h-10 w-10 shrink-0 rounded-full object-cover">

        <span v-else aria-hidden="true"
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-500 font-semibold text-white">
          {{ user.username?.charAt(0).toUpperCase() || "?" }}
        </span>

        <span class="min-w-0 break-words text-left font-semibold">
          {{ user.username }}
        </span>
      </button>

      <button type="button" class="ml-auto rounded-lg px-3 py-2 hover:bg-slate-700 disabled:opacity-50"
        :disabled="loggingOut" @click="handleLogout">
        {{ loggingOut ? 'Logging out…' : 'Log out' }}
      </button>
    </header>

    <p v-if="logoutError" class="mb-3 text-red-600" role="alert">
      {{ logoutError }}
    </p>

    <p v-if="roomsLoading" class="mb-3" role="status">
      Loading rooms…
    </p>

    <p v-if="roomsError" class="mb-3 text-red-600" role="alert">
      {{ roomsError }}
    </p>

    <div class="relative grid min-w-0 grid-cols-1 items-start gap-6 xl:grid-cols-[10rem_minmax(0,1fr)_14rem]">
      <nav aria-label="General rooms" class="flex flex-col gap-2">
        <h2 class="mb-2 font-bold">General rooms</h2>

        <button v-for="room in generalRooms" :key="room.room_id" type="button"
          class="rounded-lg px-3 py-2 text-left hover:bg-sky-700 hover:text-white" :class="{
            'bg-sky-800 text-white': selectedRoom?.room_id === room.room_id,
          }" :aria-pressed="selectedRoom?.room_id === room.room_id" @click="selectedRoom = room">
          {{ room.name }}
        </button>
      </nav>

      <main class="min-w-0">
        <RoomConversation v-if="selectedRoom" :key="`${selectedRoom.room_id}:${user.username}`"
          :room-id="String(selectedRoom.room_id)" :room-type="selectedRoom.type"
          :title="selectedRoom.name || 'Direct message'" :current-username="user.username" :dm-usernames="dmUsernames"
          @dm-request="startDm" @forward-request="openForwardDialog" />

        <p v-else-if="!roomsLoading">Select a conversation.</p>
      </main>

      <aside class="min-w-0">
        <h2 class="mb-3 font-bold">Direct messages</h2>

        <p v-if="dmActionError" class="mb-3 text-sm text-red-600" role="alert">
          {{ dmActionError }}
        </p>

        <p v-if="findingDmUser" class="mb-3 text-sm" role="status">
          Finding user…
        </p>

        <UserSearch @select="startDm($event.username)" />

        <nav aria-label="Direct messages" class="mt-4 flex flex-col gap-2">
          <button v-for="room in directMessages" :key="room.room_id" type="button"
            class="flex w-full items-center gap-2 rounded-lg p-2 text-left hover:bg-sky-700 hover:text-white" :class="{
              'bg-sky-800 text-white': selectedRoom?.room_id === room.room_id,
            }" :aria-pressed="selectedRoom?.room_id === room.room_id" @click="selectedRoom = room">
            <img v-if="room.avatar" :src="room.avatar" class="h-8 w-8 shrink-0 rounded-full object-cover" alt=""
              referrerpolicy="no-referrer">

            <span v-else
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200 font-bold text-slate-800"
              aria-hidden="true">
              {{ room.name?.charAt(0).toUpperCase() || '?' }}
            </span>

            <span class="min-w-0 break-words text-sm">
              {{ room.name || 'Direct message' }}
            </span>
          </button>

          <p v-if="!roomsLoading && directMessages.length === 0" class="text-sm">
            No direct messages yet.
          </p>
        </nav>
      </aside>

      <aside class="min-w-0 2xl:absolute 2xl:left-full 2xl:top-0 2xl:ml-6 2xl:w-48" aria-label="DM invitations">
        <DmInvitations ref="dmInvitations" @accepted="handleInvitationAccepted" />
      </aside>
    </div>
    <AccountSettings ref="accountSettings" :user="user" @renamed="handleUsernameRenamed"
      @deleted="handleAccountDeleted" />
    <dialog ref="dmDialog"
      class="m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl bg-slate-900 p-6 text-slate-100 shadow-xl backdrop:bg-black/60"
      aria-labelledby="dm-dialog-title" @close="selectedDmUser = null">
      <header class="mb-4 flex items-center justify-between gap-3">
        <h2 id="dm-dialog-title" class="min-w-0 break-words font-bold">
          Invite {{ selectedDmUser?.username }} to a DM
        </h2>

        <button type="button" class="shrink-0 rounded px-2 py-1 hover:bg-slate-700" aria-label="Close DM invitation"
          @click="closeDmDialog">
          ✕
        </button>
      </header>

      <DmInvitationForm v-if="selectedDmUser" :key="selectedDmUser.user_id" :person="selectedDmUser"
        @close="closeDmDialog" />
    </dialog>
    <dialog ref="forwardDialog"
      class="m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl bg-slate-900 p-6 text-slate-100 shadow-xl backdrop:bg-black/60"
      aria-labelledby="forward-dialog-title" @close="forwardSource = null; forwardDestinationIds = []"
      @cancel="forwarding && $event.preventDefault()">
      <header class="mb-4 flex items-center justify-between gap-3">
        <h2 id="forward-dialog-title" class="font-bold">
          Forward message
        </h2>

        <button type="button" class="rounded px-2 py-1 hover:bg-slate-700" aria-label="Close forwarding"
          :disabled="forwarding" @click="closeForwardDialog">
          ✕
        </button>
      </header>

      <template v-if="forwardSource">
        <div class="mb-4 max-h-48 overflow-y-auto rounded-lg bg-slate-800 p-3">
          <p v-if="forwardSource.content" class="whitespace-pre-wrap break-words">
            {{ forwardSource.content }}
          </p>

          <img v-if="forwardSource.attachment" :src="forwardSource.attachment.url" alt="GIF to forward" width="160"
            height="120" class="mt-2 h-[120px] w-40 max-w-full rounded object-contain">
        </div>

        <p class="mb-3 text-sm">Choose destinations:</p>

        <ul class="max-h-60 space-y-2 overflow-y-auto">
          <li v-for="room in forwardDestinations" :key="room.room_id">
            <label class="flex cursor-pointer items-center gap-3 rounded-lg p-2 hover:bg-slate-800">
              <input v-model="forwardDestinationIds" type="checkbox" :value="String(room.room_id)"
                class="h-4 w-4 accent-sky-500" :disabled="forwarding">

              <span class="min-w-0 break-words">
                {{ room.type === 'general' ? '#' : 'DM:' }}
                {{ room.name || 'Direct message' }}
              </span>
            </label>
          </li>
        </ul>

        <p v-if="!forwardDestinations.length" class="text-sm">
          No available destinations.
        </p>

        <p class="mt-4 text-sm">
          Selected: {{ forwardDestinationIds.length }}
        </p>

        <p v-if="forwardError" class="mt-3 text-sm text-red-400" role="alert">
          {{ forwardError }}
        </p>

        <div class="mt-4 flex justify-end">
          <button type="button"
            class="rounded-lg bg-sky-700 px-4 py-2 font-semibold text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="forwarding || forwardDestinationIds.length === 0" @click="forwardMessage">
            {{ forwarding ? 'Forwarding…' : 'Forward' }}
          </button>
        </div>
      </template>
    </dialog>
  </div>

  <p v-else>
    You’re signed out. <RouterLink to="/">Go to sign in</RouterLink>
  </p>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { io } from 'socket.io-client';
import { useRouter } from 'vue-router';
import { useAuth } from '../composables/useAuth';
import RoomConversation from '../components/RoomConversation.vue';
import ChooseUsername from '../components/ChooseUsername.vue';
import UserSearch from '../components/UserSearch.vue';
import DmInvitationForm from '../components/DmInvitationForm.vue';
import DmInvitations from '../components/DmInvitations.vue';
import AccountSettings from "../components/AccountSettings.vue";

const { user, loading, error, logout } = useAuth();
const router = useRouter();
const loggingOut = ref(false);
const logoutError = ref('');
const dmInvitations = ref(null);
const forwardDialog = ref(null);
const forwardSource = ref(null);
const forwardDestinationIds = ref([]);
const forwarding = ref(false);
const forwardError = ref('');
const accountSettings = ref(null);

async function handleLogout() {
  if (loggingOut.value) return;

  loggingOut.value = true;
  logoutError.value = '';

  try {
    await logout();
    await router.replace('/');

    window.alert(
      'You are signed out of the chat app. If you are using a shared computer, also sign out of GitHub to prevent someone else from signing back in as you.',
    );
  } catch (err) {
    logoutError.value = err.message;
  } finally {
    loggingOut.value = false;
  }
}

const rooms = ref([]);
const selectedRoom = ref(null);
const roomsLoading = ref(false);
const roomsError = ref('');

const selectedDmUser = ref(null);
const dmActionError = ref('');
const findingDmUser = ref(false);
const dmDialog = ref(null);

const generalRooms = computed(() =>
  rooms.value.filter(room => room.type === 'general'),
);

const directMessages = computed(() =>
  rooms.value.filter(room => room.type === 'dm'),
);

const dmUsernames = computed(() =>
  directMessages.value.map(room => room.name),
);

const forwardDestinations = computed(() =>
  rooms.value.filter(room =>
    room.type === 'dm' ||
    (
      forwardSource.value?.roomType === 'general' &&
      room.type === 'general'
    ),
  ),
);

function handleAccountDeleted() {
  try {
    const key = roomStorageKey();

    if (key) localStorage.removeItem(key);
  } catch {
    // Browser storage may be unavailable.
  }

  window.location.replace("/");
}

async function handleUsernameRenamed(username) {
  user.value.username = username;

  // Preserve the selected room under the new username's storage key.
  try {
    const key = roomStorageKey();

    if (key && selectedRoom.value) {
      localStorage.setItem(key, String(selectedRoom.value.room_id));
    }
  } catch {
    // Room persistence may be unavailable in the browser.
  }

  await loadRooms();
}

function roomStorageKey() {
  const username = user.value?.username;

  return username
    ? `chat:last-room:${username.toLowerCase()}`
    : null;
}

function readSavedRoomId() {
  try {
    const key = roomStorageKey();
    return key ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

async function loadRooms() {
  roomsLoading.value = true;
  roomsError.value = '';

  try {
    const response = await fetch('/api/rooms', {
      credentials: 'include',
    });

    if (!response.ok) {
      throw new Error(`Room request failed (${response.status})`);
    }

    rooms.value = await response.json();

    const preferredRoomId =
      selectedRoom.value?.room_id ?? readSavedRoomId();

    selectedRoom.value =
      rooms.value.find(
        room => String(room.room_id) === String(preferredRoomId),
      )
      ?? generalRooms.value[0]
      ?? rooms.value[0]
      ?? null;
  } catch (err) {
    console.error('Could not load rooms:', err);
    roomsError.value = 'Could not load your rooms. Try refreshing.';
  } finally {
    roomsLoading.value = false;
  }
}

async function handleInvitationAccepted(roomId) {
  await loadRooms();

  const acceptedRoom = rooms.value.find(
    room => String(room.room_id) === String(roomId),
  );

  if (acceptedRoom) selectedRoom.value = acceptedRoom;
}

async function openDmDialog(person) {
  selectedDmUser.value = person;

  await nextTick();

  const dialog = dmDialog.value;

  if (dialog && !dialog.open) {
    dialog.showModal();
  }
}

function closeDmDialog() {
  dmDialog.value?.close();
  selectedDmUser.value = null;
}

async function startDm(username) {
  if (!username || findingDmUser.value) return;

  const normalized = username.toLowerCase();

  if (normalized === user.value?.username?.toLowerCase()) return;

  dmActionError.value = '';

  const existingRoom = directMessages.value.find(
    room => room.name?.toLowerCase() === normalized,
  );

  if (existingRoom) {
    closeDmDialog();
    selectedRoom.value = existingRoom;
    return;
  }

  findingDmUser.value = true;

  try {
    const response = await fetch(
      `/api/dms/user?username=${encodeURIComponent(username)}`,
      { credentials: 'include' },
    );

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Could not find that user.');
    }

    await openDmDialog(await response.json());
  } catch (err) {
    dmActionError.value = err.message;
  } finally {
    findingDmUser.value = false;
  }
}

async function openForwardDialog(message) {
  if (message.deleted_at || !selectedRoom.value) return;

  forwardSource.value = {
    roomId: String(selectedRoom.value.room_id),
    roomType: selectedRoom.value.type,
    messageId: String(message.message_id),
    content: message.content,
    attachment: message.attachment,
  };

  forwardDestinationIds.value = [];
  forwardError.value = '';

  await nextTick();
  forwardDialog.value?.showModal();
}

function closeForwardDialog() {
  if (!forwarding.value) {
    forwardDialog.value?.close();
  }
}

async function forwardMessage() {
  if (
    forwarding.value ||
    !forwardSource.value ||
    forwardDestinationIds.value.length === 0
  ) {
    return;
  }

  const source = forwardSource.value;
  const destinationIds = [...forwardDestinationIds.value];

  forwarding.value = true;
  forwardError.value = '';

  try {
    const response = await fetch(
      `/api/rooms/${source.roomId}/messages/${source.messageId}/forward`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          destination_room_ids: destinationIds,
        }),
      },
    );

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));

      forwardError.value =
        data.error || 'Could not forward the message.';
      return;
    }

    forwardDialog.value?.close();
  } catch {
    forwardError.value =
      'Could not confirm forwarding. Check the destination rooms before retrying.';
  } finally {
    forwarding.value = false;
  }
}

watch(
  () => selectedRoom.value?.room_id,
  roomId => {
    if (roomId == null) return;

    try {
      const key = roomStorageKey();

      if (key) {
        localStorage.setItem(key, String(roomId));
      }
    } catch {

    }
  },
);

function refreshInvitations() {
  dmInvitations.value?.refresh();
}

watch(
  () => Boolean(user.value?.username),
  (hasUsername, _previous, onCleanup) => {
    if (!hasUsername) {
      rooms.value = [];
      selectedRoom.value = null;
      selectedDmUser.value = null;
      return;
    }

    loadRooms();

    const notificationSocket = io({
      withCredentials: true,
      forceNew: true,
      autoConnect: false,
    });

    notificationSocket.on('user:ready', loadRooms);
    notificationSocket.on("account:deleted", handleAccountDeleted);
    notificationSocket.on('rooms:changed', loadRooms);

    notificationSocket.on('user:ready', refreshInvitations);
    notificationSocket.on('invitations:changed', refreshInvitations);

    notificationSocket.on('connect_error', err => {
      console.error(
        'Notification socket could not connect:',
        err.message,
      );
    });

    onCleanup(() => {
      notificationSocket.disconnect();
    });

    notificationSocket.connect();
  },
  { immediate: true },
);
</script>