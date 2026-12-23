<template>
  <p v-if="loading" class="p-6" role="status">Checking your sign-in…</p>
  <p v-else-if="error" class="p-6 text-[var(--danger)]" role="alert">
    {{ error }}
  </p>
  <ChooseUsername
    v-else-if="user && user.username === null"
    @saved="user.username = $event"
  />

  <div
    v-else-if="user"
    class="chat-shell flex h-dvh min-h-0 flex-col overflow-hidden bg-[var(--surface)] text-left text-[var(--ink)]"
  >
    <header
      class="chat-brand-header flex h-16 shrink-0 items-center justify-between gap-3 border-b border-[var(--line)] px-4 sm:px-6"
    >
      <a
        href="/chat"
        class="flex min-w-0 items-center gap-2 text-xl font-bold tracking-tight"
      >
        <ChatIcon name="chat" class="!h-7 !w-7" /><span>Eloquence</span>
      </a>
      <div class="flex items-center gap-2">
        <button
          type="button"
          class="icon-button lg:hidden"
          aria-label="Toggle light or dark mode"
          @click="toggleTheme"
        >
          <ChatIcon
            :name="
              theme === 'system' ? 'sun' : theme === 'light' ? 'sun' : 'moon'
            "
          />
        </button>
        <label class="hidden items-center gap-1 text-[var(--muted)] lg:flex">
          <ChatIcon :name="theme === 'light' ? 'sun' : 'moon'" />
          <span class="sr-only">Colour theme</span>
          <select
            :value="theme"
            class="max-w-24 rounded-md border border-[var(--line)] bg-[var(--surface)] p-2 text-xs text-[var(--ink)]"
            @change="setTheme($event.target.value)"
          >
            <option value="dark">Dark</option>
            <option value="light">Light</option>
            <option value="system">System</option>
          </select>
        </label>
        <button
          type="button"
          class="icon-button lg:hidden"
          aria-label="Open account settings"
          aria-haspopup="dialog"
          @click="accountSettings?.open()"
        >
          <img
            v-if="user.avatar"
            :src="user.avatar"
            alt=""
            referrerpolicy="no-referrer"
            class="h-8 w-8 rounded-full object-cover"
          />
          <span
            v-else
            class="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-400 text-sm font-bold text-white"
            >{{ user.username?.charAt(0).toUpperCase() }}</span
          >
        </button>
        <button
          type="button"
          class="icon-button"
          :disabled="loggingOut"
          aria-label="Log out"
          title="Log out"
          @click="handleLogout"
        >
          <ChatIcon name="logout" />
        </button>
      </div>
    </header>
    <p
      v-if="logoutError || roomsError"
      class="shrink-0 border-b border-[var(--line)] px-4 py-2 text-sm text-[var(--danger)]"
      role="alert"
    >
      {{ logoutError || roomsError }}
    </p>

    <div class="shrink-0 border-b border-[var(--line)] lg:hidden">
      <nav
        aria-label="Conversation categories"
        class="chat-category-tabs flex items-center px-3"
      >
        <button
          v-for="tab in [
            { type: 'general', label: 'Rooms' },
            { type: 'dm', label: 'DMs' },
          ]"
          :key="tab.type"
          type="button"
          :aria-pressed="mobileSection === tab.type"
          class="min-h-12 flex-1 border-b-2 px-4 font-semibold"
          :class="
            mobileSection === tab.type
              ? 'border-[var(--accent)] text-[var(--accent)]'
              : 'border-transparent text-[var(--muted)]'
          "
          @click="showSection(tab.type)"
        >
          {{ tab.label }}
        </button>
        <button
          type="button"
          class="icon-button relative ml-3"
          :aria-label="`DM requests: ${requestCount} pending`"
          aria-haspopup="dialog"
          @click="dmInvitations?.open()"
        >
          <ChatIcon name="inbox" /><span
            v-if="requestCount"
            class="absolute right-0 top-0 rounded-full bg-amber-300 px-1.5 text-[10px] font-bold text-zinc-950"
            >{{ requestCount }}</span
          >
        </button>
      </nav>
      <div class="chat-mobile-picker flex min-w-0 items-center gap-2 px-3 py-3">
        <template v-if="mobileSection === 'general'">
          <label class="sr-only" for="mobile-conversation"
            >Select general room</label
          >
          <select
            id="mobile-conversation"
            :value="
              selectedRoom?.type === 'general'
                ? String(selectedRoom.room_id)
                : ''
            "
            class="chat-field min-w-0 flex-1"
            @change="selectMobileRoom"
          >
            <option v-if="!generalRooms.length" value="">
              {{ roomsLoading ? "Loading rooms…" : "No rooms available" }}
            </option>
            <option
              v-for="room in generalRooms"
              :key="room.room_id"
              :value="String(room.room_id)"
            >
              # {{ room.name }}
            </option>
          </select>
        </template>

        <template v-else>
          <button
            v-if="!mobileDmListOpen"
            type="button"
            class="icon-button shrink-0"
            aria-label="Back to direct messages"
            @click="mobileDmListOpen = true"
          >
            <ChatIcon name="chevron" class="rotate-90" />
          </button>
          <h2 class="min-w-0 flex-1 truncate text-sm font-semibold">
            {{
              mobileDmListOpen
                ? "Direct messages"
                : selectedRoom?.name || "Direct message"
            }}
          </h2>
          <button
            type="button"
            class="icon-button shrink-0"
            aria-label="Find a user"
            aria-haspopup="dialog"
            @click="searchDialog?.showModal()"
          >
            <ChatIcon name="search" />
          </button>
        </template>
      </div>
    </div>

    <div
      class="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[11rem_minmax(0,1fr)_13rem] xl:grid-cols-[14rem_minmax(0,1fr)_16rem]"
    >
      <MobileDmList
        v-if="mobileSection === 'dm' && mobileDmListOpen"
        class="lg:hidden"
        :rooms="directMessages"
        :loading="roomsLoading"
        :selected-room-id="selectedRoom?.room_id"
        @select="selectRoom"
        @find-user="searchDialog?.showModal()"
      />
      <aside
        class="hidden min-h-0 flex-col border-r border-[var(--line)] lg:flex"
      >
        <h2 class="px-4 pb-4 pt-5 text-sm font-semibold">General rooms</h2>
        <nav
          aria-label="General rooms"
          class="chat-scroll min-h-0 flex-1 space-y-1 overflow-y-auto px-3"
        >
          <button
            v-for="room in generalRooms"
            :key="room.room_id"
            type="button"
            class="flex min-h-11 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-[var(--hover)]"
            :class="
              selectedRoom?.room_id === room.room_id
                ? 'bg-[var(--selected)] text-[var(--ink)]'
                : 'text-[var(--muted)]'
            "
            :aria-pressed="selectedRoom?.room_id === room.room_id"
            @click="selectRoom(room)"
          >
            <ChatIcon name="hash" class="shrink-0" /><span
              class="min-w-0 break-words"
              >{{ room.name }}</span
            >
          </button>
        </nav>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label="Open your account settings"
          class="m-3 flex min-w-0 items-center gap-3 rounded-md border border-[var(--line)] bg-[var(--panel)] p-3 text-left hover:bg-[var(--hover)]"
          @click="accountSettings?.open()"
        >
          <img
            v-if="user.avatar"
            :src="user.avatar"
            alt=""
            referrerpolicy="no-referrer"
            class="h-9 w-9 shrink-0 rounded-full object-cover"
          />
          <span
            v-else
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-400 font-semibold text-white"
            >{{ user.username?.charAt(0).toUpperCase() }}</span
          >
          <span class="min-w-0 flex-1 break-words text-sm font-semibold">{{
            user.username
          }}</span>
          <ChatIcon name="settings" class="shrink-0 text-[var(--muted)]" />
        </button>
      </aside>

      <main
        class="min-h-0 min-w-0 flex-col"
        :class="
          mobileSection === 'dm' && mobileDmListOpen ? 'hidden lg:flex' : 'flex'
        "
      >
        <RoomConversation
          v-if="selectedRoom"
          :key="`${selectedRoom.room_id}:${user.username}:${conversationVisit}`"
          :room-id="String(selectedRoom.room_id)"
          :room-type="selectedRoom.type"
          :title="selectedRoom.name || 'Direct message'"
          :current-username="user.username"
          :dm-usernames="dmUsernames"
          @dm-request="startDm"
          @forward-request="openForwardDialog"
        />
        <div
          v-else
          class="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center text-[var(--muted)]"
        >
          <ChatIcon name="chat" class="!h-10 !w-10" />
          <p>
            {{
              roomsLoading
                ? "Loading conversations…"
                : "Choose a conversation to get started."
            }}
          </p>
          <button
            v-if="!roomsLoading"
            type="button"
            class="chat-button"
            @click="searchDialog?.showModal()"
          >
            Find a user
          </button>
        </div>
      </main>

      <aside
        class="hidden min-h-0 flex-col border-l border-[var(--line)] lg:flex"
      >
        <header class="flex items-center justify-between gap-2 px-4 pt-3">
          <h2 class="text-sm font-semibold">Direct messages</h2>
          <button
            type="button"
            class="icon-button relative"
            :aria-label="`DM requests: ${requestCount} pending`"
            aria-haspopup="dialog"
            @click="dmInvitations?.open()"
          >
            <ChatIcon name="inbox" /><span
              v-if="requestCount"
              class="absolute right-0 top-0 rounded-full bg-amber-300 px-1.5 text-[10px] font-bold text-zinc-950"
              >{{ requestCount }}</span
            >
          </button>
        </header>
        <button
          type="button"
          class="chat-button mx-3 mb-4 mt-2 justify-start text-[var(--muted)]"
          aria-haspopup="dialog"
          @click="searchDialog?.showModal()"
        >
          <ChatIcon name="search" />Find a user
        </button>
        <nav
          aria-label="Direct messages"
          class="chat-scroll min-h-0 flex-1 overflow-y-auto px-3"
        >
          <button
            v-for="room in directMessages"
            :key="room.room_id"
            type="button"
            class="flex min-h-14 w-full items-center gap-3 border-b border-[var(--line)] px-2 py-3 text-left text-sm hover:bg-[var(--hover)]"
            :class="{
              'bg-[var(--selected)]': selectedRoom?.room_id === room.room_id,
            }"
            :aria-pressed="selectedRoom?.room_id === room.room_id"
            @click="selectRoom(room)"
          >
            <img
              v-if="room.avatar"
              :src="room.avatar"
              alt=""
              referrerpolicy="no-referrer"
              class="h-8 w-8 shrink-0 rounded-full object-cover"
            /><span
              v-else
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-400/30 font-bold text-[var(--accent)]"
              >{{ room.name?.charAt(0).toUpperCase() || "?" }}</span
            ><span class="min-w-0 break-words">{{
              room.name || "Direct message"
            }}</span>
          </button>
          <p
            v-if="!roomsLoading && !directMessages.length"
            class="p-3 text-sm text-[var(--muted)]"
          >
            No direct messages yet.
          </p>
        </nav>
      </aside>
    </div>

    <DmInvitations
      ref="dmInvitations"
      @count="requestCount = $event"
      @accepted="handleInvitationAccepted"
    />
    <dialog
      ref="searchDialog"
      class="keyboard-dialog chat-dialog"
      aria-labelledby="user-search-title"
    >
      <header class="mb-4 flex items-center justify-between">
        <h2 id="user-search-title" class="font-semibold">Find a user</h2>
        <button
          type="button"
          class="icon-button"
          aria-label="Close user search"
          @click="searchDialog.close()"
        >
          <ChatIcon name="close" />
        </button>
      </header>
      <UserSearch @select="chooseDmUser" />
    </dialog>
    <dialog
      :open="findingDmUser || Boolean(dmActionError)"
      class="keyboard-dialog fixed bottom-4 left-4 right-4 top-auto z-20 m-auto max-w-md rounded-md border border-[var(--line)] bg-[var(--panel)] p-3 text-sm text-[var(--ink)]"
      aria-label="DM status"
    >
      <p :role="dmActionError ? 'alert' : 'status'">
        {{ dmActionError || "Finding user…" }}
      </p>
      <button
        v-if="dmActionError"
        type="button"
        class="mt-2 text-[var(--accent)]"
        @click="dmActionError = ''"
      >
        Dismiss
      </button>
    </dialog>
    <AccountSettings
      ref="accountSettings"
      :user="user"
      @renamed="handleUsernameRenamed"
      @deleted="handleAccountDeleted"
    />
    <dialog
      ref="dmDialog"
      class="keyboard-dialog m-auto max-h-[85vh] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-md bg-[var(--surface)] p-6 text-[var(--ink)] shadow-xl backdrop:bg-black/60"
      aria-labelledby="dm-dialog-title"
      @close="selectedDmUser = null"
    >
      <header class="mb-4 flex items-center justify-between gap-3">
        <h2 id="dm-dialog-title" class="min-w-0 break-words font-bold">
          Invite {{ selectedDmUser?.username }} to a DM
        </h2>

        <button
          type="button"
          class="shrink-0 rounded px-2 py-1 hover:bg-[var(--hover)]"
          aria-label="Close DM invitation"
          @click="closeDmDialog"
        >
          ✕
        </button>
      </header>

      <DmInvitationForm
        v-if="selectedDmUser"
        :key="selectedDmUser.user_id"
        :person="selectedDmUser"
        @close="closeDmDialog"
      />
    </dialog>
    <dialog
      ref="forwardDialog"
      class="keyboard-dialog m-auto max-h-[85vh] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-md bg-[var(--surface)] p-6 text-[var(--ink)] shadow-xl backdrop:bg-black/60"
      aria-labelledby="forward-dialog-title"
      @close="
        forwardSource = null;
        forwardDestinationIds = [];
      "
      @cancel="forwarding && $event.preventDefault()"
    >
      <header class="mb-4 flex items-center justify-between gap-3">
        <h2 id="forward-dialog-title" class="font-bold">Forward message</h2>

        <button
          type="button"
          class="rounded px-2 py-1 hover:bg-[var(--hover)]"
          aria-label="Close forwarding"
          :disabled="forwarding"
          @click="closeForwardDialog"
        >
          ✕
        </button>
      </header>

      <template v-if="forwardSource">
        <div
          class="mb-4 max-h-48 overflow-y-auto rounded-md bg-[var(--panel)] p-3"
        >
          <p
            v-if="forwardSource.content"
            class="whitespace-pre-wrap break-words"
          >
            {{ forwardSource.content }}
          </p>

          <img
            v-if="forwardSource.attachment"
            :src="forwardSource.attachment.url"
            alt="GIF to forward"
            width="160"
            height="120"
            class="mt-2 h-[120px] w-40 max-w-full rounded object-contain"
          />
        </div>

        <p class="mb-3 text-sm">Choose destinations:</p>

        <ul class="max-h-60 space-y-2 overflow-y-auto">
          <li v-for="room in forwardDestinations" :key="room.room_id">
            <label
              class="flex cursor-pointer items-center gap-3 rounded-md p-2 hover:bg-[var(--panel)]"
            >
              <input
                v-model="forwardDestinationIds"
                type="checkbox"
                :value="String(room.room_id)"
                class="h-4 w-4 accent-indigo-500"
                :disabled="forwarding"
              />

              <span class="min-w-0 break-words">
                {{ room.type === "general" ? "#" : "DM:" }}
                {{ room.name || "Direct message" }}
              </span>
            </label>
          </li>
        </ul>

        <p v-if="!forwardDestinations.length" class="text-sm">
          No available destinations.
        </p>

        <p class="mt-4 text-sm">Selected: {{ forwardDestinationIds.length }}</p>

        <p v-if="forwardError" class="mt-3 text-sm text-red-400" role="alert">
          {{ forwardError }}
        </p>

        <div class="mt-4 flex justify-end">
          <button
            type="button"
            class="rounded-md bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="forwarding || forwardDestinationIds.length === 0"
            @click="forwardMessage"
          >
            {{ forwarding ? "Forwarding…" : "Forward" }}
          </button>
        </div>
      </template>
    </dialog>
  </div>
  <p v-else class="p-6">
    You’re signed out.
    <RouterLink to="/" class="text-[var(--accent)] underline"
      >Go to sign in</RouterLink
    >
  </p>
</template>

<script setup>
import { computed, nextTick, ref, watch } from "vue";
import { io } from "socket.io-client";
import { useRouter } from "vue-router";
import { useAuth } from "../composables/useAuth";
import RoomConversation from "../components/RoomConversation.vue";
import ChooseUsername from "../components/ChooseUsername.vue";
import UserSearch from "../components/UserSearch.vue";
import DmInvitationForm from "../components/DmInvitationForm.vue";
import DmInvitations from "../components/DmInvitations.vue";
import AccountSettings from "../components/AccountSettings.vue";
import MobileDmList from "../components/MobileDmList.vue";
import ChatIcon from "../components/ChatIcon.vue";
import { useTheme } from "../composables/useTheme";

const { theme, setTheme } = useTheme();
const mobileSection = ref("general");
const requestCount = ref(0);
const searchDialog = ref(null);
const { user, loading, error, logout } = useAuth();
const router = useRouter();
const loggingOut = ref(false);
const logoutError = ref("");
const dmInvitations = ref(null);
const forwardDialog = ref(null);
const forwardSource = ref(null);
const forwardDestinationIds = ref([]);
const forwarding = ref(false);
const forwardError = ref("");
const accountSettings = ref(null);
const mobileDmListOpen = ref(false);
const conversationVisit = ref(0);

function toggleTheme() {
  const currentlyDark = document.documentElement.dataset.theme === "dark";

  setTheme(currentlyDark ? "light" : "dark");
}

async function handleLogout() {
  if (loggingOut.value) return;

  loggingOut.value = true;
  logoutError.value = "";

  try {
    await logout();
    await router.replace("/");

    window.alert(
      "You are signed out of the chat app. If you are using a shared computer, also sign out of GitHub or Google to prevent someone else from signing back in as you.",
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
const roomsError = ref("");

const selectedDmUser = ref(null);
const dmActionError = ref("");
const findingDmUser = ref(false);
const dmDialog = ref(null);

const generalRooms = computed(() =>
  rooms.value.filter((room) => room.type === "general"),
);

const directMessages = computed(() =>
  rooms.value.filter((room) => room.type === "dm"),
);

const dmUsernames = computed(() =>
  directMessages.value.map((room) => room.name),
);

const forwardDestinations = computed(() =>
  rooms.value.filter(
    (room) =>
      room.type === "dm" ||
      (forwardSource.value?.roomType === "general" && room.type === "general"),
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

  return username ? `chat:last-room:${username.toLowerCase()}` : null;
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
  roomsError.value = "";

  try {
    const response = await fetch("/api/rooms", {
      credentials: "include",
    });

    if (!response.ok) {
      throw new Error(`Room request failed (${response.status})`);
    }

    rooms.value = await response.json();

    const preferredRoomId = selectedRoom.value?.room_id ?? readSavedRoomId();

    selectedRoom.value =
      rooms.value.find(
        (room) => String(room.room_id) === String(preferredRoomId),
      ) ??
      generalRooms.value[0] ??
      rooms.value[0] ??
      null;
  } catch (err) {
    console.error("Could not load rooms:", err);
    roomsError.value = "Could not load your rooms. Try refreshing.";
  } finally {
    roomsLoading.value = false;
  }
}

async function handleInvitationAccepted(roomId) {
  await loadRooms();

  const acceptedRoom = rooms.value.find(
    (room) => String(room.room_id) === String(roomId),
  );

  if (acceptedRoom) selectRoom(acceptedRoom);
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

  dmActionError.value = "";

  const existingRoom = directMessages.value.find(
    (room) => room.name?.toLowerCase() === normalized,
  );

  if (existingRoom) {
    closeDmDialog();
    selectRoom(existingRoom);
    return;
  }

  findingDmUser.value = true;

  try {
    const response = await fetch(
      `/api/dms/user?username=${encodeURIComponent(username)}`,
      { credentials: "include" },
    );

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Could not find that user.");
    }

    await openDmDialog(await response.json());
  } catch (err) {
    dmActionError.value = err.message;
  } finally {
    findingDmUser.value = false;
  }
}

async function openForwardDialog(message) {
  if (
    message.deleted_at ||
    message.author_deleted !== false ||
    !selectedRoom.value
  )
    return;

  forwardSource.value = {
    roomId: String(selectedRoom.value.room_id),
    roomType: selectedRoom.value.type,
    messageId: String(message.message_id),
    content: message.content,
    attachment: message.attachment,
  };

  forwardDestinationIds.value = [];
  forwardError.value = "";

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
  forwardError.value = "";

  try {
    const response = await fetch(
      `/api/rooms/${source.roomId}/messages/${source.messageId}/forward`,
      {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          destination_room_ids: destinationIds,
        }),
      },
    );

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));

      forwardError.value = data.error || "Could not forward the message.";
      return;
    }

    forwardDialog.value?.close();
  } catch {
    forwardError.value =
      "Could not confirm forwarding. Check the destination rooms before retrying.";
  } finally {
    forwarding.value = false;
  }
}

function selectRoom(room) {
  if (mobileDmListOpen.value && room.type === "dm") {
    conversationVisit.value++;
  }
  selectedRoom.value = room;
  mobileSection.value = room.type;
  mobileDmListOpen.value = false;
}

function showSection(type) {
  mobileSection.value = type;

  if (type === "dm") {
    mobileDmListOpen.value = true;
    return;
  }

  mobileDmListOpen.value = false;
  if (selectedRoom.value?.type !== "general") {
    selectedRoom.value = generalRooms.value[0] ?? null;
  }
}

function selectMobileRoom(event) {
  const room = generalRooms.value.find(
    (room) => String(room.room_id) === event.target.value,
  );
  if (room) selectRoom(room);
}

function chooseDmUser(person) {
  searchDialog.value?.close();
  startDm(person.username);
}
watch(
  () => selectedRoom.value?.type,
  (type) => {
    if (type) mobileSection.value = type;
  },
);

watch(
  () => selectedRoom.value?.room_id,
  (roomId) => {
    if (roomId == null) return;

    try {
      const key = roomStorageKey();

      if (key) {
        localStorage.setItem(key, String(roomId));
      }
    } catch {}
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

    notificationSocket.on("user:ready", loadRooms);
    notificationSocket.on("account:deleted", handleAccountDeleted);
    notificationSocket.on("rooms:changed", loadRooms);

    notificationSocket.on("user:ready", refreshInvitations);
    notificationSocket.on("invitations:changed", refreshInvitations);

    notificationSocket.on("connect_error", (err) => {
      console.error("Notification socket could not connect:", err.message);
    });

    onCleanup(() => {
      notificationSocket.disconnect();
    });

    notificationSocket.connect();
  },
  { immediate: true },
);
</script>
