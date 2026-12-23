<script setup>
import { onUnmounted, ref, watch } from "vue";
import ChatIcon from "./ChatIcon.vue";

const emit = defineEmits(["select"]);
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
  if (query.length < 2 || query.length > 30) return;
  searching.value = true;
  timer = setTimeout(() => searchUsers(query, version), 300);
});

async function searchUsers(query, version) {
  const requestController = new AbortController();
  controller = requestController;
  try {
    const response = await fetch(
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
  if (searching.value || query.length < 2 || query.length > 30) return;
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
</script>

<template>
  <section
    aria-label="Find someone to message"
    class="min-w-0 text-[var(--ink)]"
  >
    <label for="dm-user-search" class="mb-2 block text-sm font-medium"
      >Username</label
    >
    <div class="relative">
      <ChatIcon
        name="search"
        class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]"
      /><input
        id="dm-user-search"
        v-model="search"
        type="search"
        maxlength="30"
        autocomplete="off"
        placeholder="Search usernames…"
        aria-describedby="dm-search-status"
        class="chat-field w-full !pl-10 text-base placeholder:text-[var(--muted)] sm:text-sm"
      />
    </div>

    <div
      id="dm-search-status"
      class="min-h-12 py-3 text-xs text-[var(--muted)]"
    >
      <p v-if="search.trim().length < 2">
        Enter at least two characters to find someone.
      </p>
      <p v-else-if="searching" role="status">Searching…</p>
      <div v-else-if="error">
        <p role="alert" class="text-[var(--danger)]">{{ error }}</p>
        <button
          type="button"
          class="mt-2 rounded text-[var(--accent)] hover:underline"
          @click="retrySearch"
        >
          Try again
        </button>
      </div>
      <p v-else-if="searched && !results.length">
        No matching users. Try a different username.
      </p>
      <p v-else-if="searched" role="status">
        {{ results.length }}
        {{ results.length === 1 ? "person found" : "people found" }}
      </p>
    </div>

    <ul
      v-if="results.length"
      aria-label="Matching users"
      class="chat-scroll max-h-[45dvh] space-y-1 overflow-y-auto overscroll-contain rounded-md border border-[var(--line)] bg-[var(--panel)] p-1"
    >
      <li v-for="person in results" :key="person.user_id">
        <button
          type="button"
          class="group flex min-h-16 w-full items-center gap-3 rounded-md px-3 py-3 text-left hover:bg-[var(--hover)]"
          :aria-label="`Message ${person.username}`"
          @click="emit('select', person)"
        >
          <img
            v-if="person.avatar"
            :src="person.avatar"
            alt=""
            width="40"
            height="40"
            referrerpolicy="no-referrer"
            class="h-10 w-10 shrink-0 rounded-full object-cover"
          />
          <span
            v-else
            aria-hidden="true"
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-400/25 font-semibold text-[var(--accent)]"
            >{{ person.username?.charAt(0).toUpperCase() || "?" }}</span
          >
          <span class="min-w-0 flex-1"
            ><span class="block break-words text-sm font-semibold">{{
              person.username
            }}</span
            ><span class="mt-0.5 block text-[11px] text-[var(--muted)]"
              >Open a DM or send an invitation</span
            ></span
          >
          <ChatIcon
            name="chat"
            class="text-[var(--muted)] group-hover:text-[var(--accent)]"
          />
        </button>
      </li>
    </ul>
  </section>
</template>
