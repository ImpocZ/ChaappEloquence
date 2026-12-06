<template>
  <p v-if="loading">Checking your sign-in…</p>
  <p v-else-if="error" role="alert">{{ error }}</p>

  <ChooseUsername
    v-else-if="user && user.username === null"
    @saved="user.username = $event"
  />

  <div v-else-if="user" class="p-4">
    <header class="mb-6 flex items-center gap-3">
      <img
        v-if="user.avatar"
        :src="user.avatar"
        class="h-10 w-10 rounded-full object-cover"
        alt="Profile avatar"
      >
      <span class="font-semibold">{{ user.username }}</span>
    </header>

    <p v-if="roomsLoading" class="mb-3" role="status">
      Loading rooms…
    </p>
    <p v-if="roomsError" class="mb-3 text-red-600" role="alert">
      {{ roomsError }}
    </p>

    <div
      class="relative grid min-w-0 grid-cols-1 items-start gap-6 xl:grid-cols-[10rem_minmax(0,1fr)_14rem]"
    >
      <nav aria-label="General rooms" class="flex flex-col gap-2">
        <h2 class="mb-2 font-bold">General rooms</h2>

        <button
          v-for="room in rooms.filter(room => room.type === 'general')"
          :key="room.room_id"
          type="button"
          class="rounded-lg px-3 py-2 text-left hover:bg-sky-700 hover:text-white"
          :class="{
            'bg-sky-800 text-white': selectedRoom?.room_id === room.room_id,
          }"
          :aria-pressed="selectedRoom?.room_id === room.room_id"
          @click="selectedRoom = room"
        >
          {{ room.name }}
        </button>
      </nav>

      <main class="min-w-0">
      <RoomConversation
        v-if="selectedRoom"
        :key="selectedRoom.room_id"
        :room-id="String(selectedRoom.room_id)"
        :title="selectedRoom.name || 'Direct message'"
        :current-username="user.username"
        :room-type="selectedRoom.type"
        @dm-request="startDm"
      />
        <p v-else-if="!roomsLoading">Select a conversation.</p>
      </main>

      <aside class="min-w-0">
        <h2 class="mb-3 font-bold">Direct messages</h2>

        <p v-if="dmActionError" class="mb-3 text-sm text-red-600" role="alert">
          {{ dmActionError }}
        </p>
        <UserSearch @select="selectedDmUser = $event" />

        <DmInvitationForm
          v-if="selectedDmUser"
          :key="selectedDmUser.user_id"
          :person="selectedDmUser"
          @close="selectedDmUser = null"
        />

        <nav aria-label="Direct messages" class="mt-4 flex flex-col gap-2">
          <button
            v-for="room in rooms.filter(room => room.type === 'dm')"
            :key="room.room_id"
            type="button"
            class="flex w-full items-center gap-2 rounded-lg p-2 text-left hover:bg-sky-700 hover:text-white"
            :class="{
              'bg-sky-800 text-white': selectedRoom?.room_id === room.room_id,
            }"
            :aria-pressed="selectedRoom?.room_id === room.room_id"
            @click="selectedRoom = room"
          >
            <img
              v-if="room.avatar"
              :src="room.avatar"
              class="h-8 w-8 shrink-0 rounded-full object-cover"
              alt=""
              referrerpolicy="no-referrer"
            >
            <span
              v-else
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200 font-bold text-slate-800"
              aria-hidden="true"
            >
              {{ room.name?.charAt(0).toUpperCase() || '?' }}
            </span>

            <span class="min-w-0 break-words text-sm">
              {{ room.name || 'Direct message' }}
            </span>
          </button>

          <p
            v-if="!roomsLoading && !rooms.some(room => room.type === 'dm')"
            class="text-sm"
          >
            No direct messages yet.
          </p>
        </nav>
      </aside>

      <aside
        class="min-w-0 2xl:absolute 2xl:left-full 2xl:top-0 2xl:ml-6 2xl:w-48"
        aria-label="DM invitations"
      >
        <DmInvitations @accepted="handleInvitationAccepted" />
      </aside>
    </div>
  </div>

  <p v-else>
    You’re signed out. <RouterLink to="/">Go to sign in</RouterLink>
  </p>
</template>

<script setup>
import { ref, watch } from 'vue';
import { io } from 'socket.io-client';

import RoomConversation from '../components/RoomConversation.vue';

//Hardcoded for now, before a room selector is added into the UI
//const selectedRoom = { room_id: '1', title: 'General' };

console.log('ChatRoom.vue loaded');
import { useAuth } from '../composables/useAuth';
import ChooseUsername from '../components/ChooseUsername.vue';
import UserSearch from '../components/UserSearch.vue';
import DmInvitationForm from '../components/DmInvitationForm.vue';
import DmInvitations from '../components/DmInvitations.vue';

const { user, loading, error } = useAuth();

const rooms = ref([]);
const selectedRoom = ref(null);
const roomsLoading = ref(false);
const roomsError = ref('');
const selectedDmUser = ref(null);
const dmActionError = ref('');
const findingDmUser = ref(false);

async function startDm(username) {
  if (!username || findingDmUser.value) return;

  const normalized = username.toLowerCase();

  if (normalized === user.value?.username?.toLowerCase()) return;

  dmActionError.value = '';

  const existingRoom = rooms.value.find(
    room =>
      room.type === 'dm' &&
      room.name?.toLowerCase() === normalized,
  );

  if (existingRoom) {
    selectedDmUser.value = null;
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

    selectedDmUser.value = await response.json();
  } catch (err) {
    dmActionError.value = err.message;
  } finally {
    findingDmUser.value = false;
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

    selectedRoom.value =
      rooms.value.find(
        room => String(room.room_id) === String(selectedRoom.value?.room_id),
      )
      ?? rooms.value.find(room => room.type === 'general')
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

watch(
  () => Boolean(user.value?.username),
  (hasUsername, _previous, onCleanup) => {
    if (!hasUsername) {
      rooms.value = [];
      selectedRoom.value = null;
      return;
    }

    loadRooms();

    const notificationSocket = io({
      withCredentials: true,
      forceNew: true,
      autoConnect: false,
    });

    notificationSocket.on('user:ready', loadRooms);
    notificationSocket.on('rooms:changed', loadRooms);

    notificationSocket.on('connect_error', err => {
      console.error('Notification socket could not connect:', err.message);
    });

    onCleanup(() => {
      notificationSocket.disconnect();
    });

    notificationSocket.connect();
  },
  { immediate: true },
);
</script>