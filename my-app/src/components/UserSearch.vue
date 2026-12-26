<script setup>
import { apiFetch } from "../composables/tabLogin";
import { computed, onUnmounted, ref, watch } from "vue";
import DmAvatar from "./DmAvatar.vue";

const props = defineProps({
  rooms: { type: Array, required: true },
  selectedRoomId: [String, Number],
  loading: Boolean,
});

const emit = defineEmits(["select", "invite"]);
const search = ref("");
const results = ref([]);
const searching = ref(false);
const error = ref("");
const searched = ref(false);
let timer;
let controller;
let requestVersion = 0;

watch(search, (value) => {
  clearTimeout(timer);
  controller?.abort();
  const version = ++requestVersion;
  const query = value.trim();
  results.value = [];
  error.value = "";
  searched.value = false;
  searching.value = false;
  if (query.length < 1 || query.length > 30) return;
  searching.value = true;
  timer = setTimeout(() => searchUsers(query, version), 300);
});

async function searchUsers(query, version) {
  const requestController = new AbortController();
  controller = requestController;
  try {
    const response = await apiFetch(
      `/api/dms/users?search=${encodeURIComponent(query)}`,
      {
        credentials: "include",
        signal: requestController.signal,
      },
    );
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Could not search for users.");
    }
    const users = await response.json();
    if (version !== requestVersion) return;
    results.value = users;
    searched.value = true;
  } catch (err) {
    if (err.name !== "AbortError" && version === requestVersion)
      error.value = err.message;
  } finally {
    if (version === requestVersion) searching.value = false;
  }
}

function retrySearch() {
  const query = search.value.trim();
  if (searching.value || query.length < 1 || query.length > 30) return;
  clearTimeout(timer);
  controller?.abort();
  const version = ++requestVersion;
  error.value = "";
  searched.value = false;
  searching.value = true;
  searchUsers(query, version);
}

onUnmounted(() => {
  clearTimeout(timer);
  controller?.abort();
  requestVersion++;
});

const rows = computed(() => {
  const query = search.value.trim().toLowerCase();
  const matches = props.rooms.filter(
    (room) => !query || room.name?.toLowerCase().includes(query),
  );
  const rows = matches.map((room) => ({
    room,
    name: room.name,
    avatar: room.avatar,
    key: `room-${room.room_id}`,
  }));
  if (!query) return rows;
  const connected = new Set(
    props.rooms.map((room) => String(room.peer_user_id)),
  );
  for (const person of results.value) {
    if (!connected.has(String(person.user_id))) {
      rows.push({
        person,
        name: person.username,
        avatar: person.avatar,
        key: `user-${person.user_id}`,
      });
    }
  }
  return rows;
});

function choose(row) {
  search.value = "";
  if (row.room) emit("select", row.room);
  else emit("invite", row.person);
}
</script>

<template>
  <nav
    aria-label="Direct messages"
    class="flex min-h-0 flex-1 flex-col gap-2 p-3 text-[var(--ink)]"
  >
    <input
      v-model="search"
      type="search"
      maxlength="30"
      autocomplete="off"
      placeholder="Search usernames…"
      aria-label="Search usernames"
      class="chat-field w-full shrink-0 text-base placeholder:text-[var(--muted)] lg:text-sm"
      @keydown.esc="search = ''"
    />

    <div class="chat-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <ul class="space-y-1">
        <li v-for="row in rows" :key="row.key">
          <button
            type="button"
            class="flex min-h-16 w-full items-center gap-2 rounded-md border-b border-[var(--line)] px-2 py-2 text-left hover:bg-[var(--hover)] lg:min-h-12 lg:border-0"
            :class="{
              'bg-[var(--selected)]':
                row.room && row.room.room_id === selectedRoomId,
            }"
            :aria-current="
              row.room && row.room.room_id === selectedRoomId
                ? 'true'
                : undefined
            "
            @click="choose(row)"
          >
            <DmAvatar :avatar="row.avatar" :name="row.name" />
            <span class="min-w-0 break-words text-sm font-semibold">{{
              row.name || "Direct message"
            }}</span>
            <span
              v-if="row.room?.has_unread"
              class="ml-auto inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-red-600 text-xs font-black text-white"
              title="Unread messages"
              >!<span class="sr-only">Unread messages</span></span
            >
            <span
              v-if="row.room?.archived"
              class="ml-auto text-xs text-[var(--muted)]"
              >Archived</span
            >
            <span
              v-else-if="row.room"
              class="h-2.5 w-2.5 shrink-0 rounded-full"
              :class="row.room.online ? 'bg-emerald-500' : 'bg-zinc-400'"
              :title="row.room.online ? 'Online' : 'Offline'"
            >
              <span class="sr-only">{{
                row.room.online ? "Online" : "Offline"
              }}</span>
            </span>
            <span v-else class="ml-auto text-xs text-[var(--accent)]"
              >Invite</span
            >
          </button>
        </li>
      </ul>
      <div class="px-2 py-3 text-xs text-[var(--muted)]" role="status">
        <p v-if="searching">Searching…</p>
        <div v-else-if="error">
          <p role="alert" class="text-[var(--danger)]">{{ error }}</p>
          <button
            type="button"
            class="mt-2 text-[var(--accent)] hover:underline"
            @click="retrySearch"
          >
            Try again
          </button>
        </div>
        <p v-else-if="!rows.length && searched">No matching users.</p>
        <p v-else-if="!rows.length && !search.trim()">
          {{
            loading
              ? "Loading direct messages…"
              : "Search for a username to start a conversation."
          }}
        </p>
      </div>
    </div>
  </nav>
</template>
