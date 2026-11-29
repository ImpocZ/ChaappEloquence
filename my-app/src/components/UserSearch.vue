<script setup>
import { onUnmounted, ref, watch } from 'vue';

const emit = defineEmits(['select']);

const search = ref('');
const results = ref([]);
const searching = ref(false);
const error = ref('');
const searched = ref(false);

let timer;
let controller;
let requestVersion = 0;

watch(search, value => {
  clearTimeout(timer);
  controller?.abort();

  const version = ++requestVersion;
  const query = value.trim();

  results.value = [];
  error.value = '';
  searched.value = false;
  searching.value = false;

  if (query.length < 2 || query.length > 30) return;

  searching.value = true;

  timer = setTimeout(() => {
    searchUsers(query, version);
  }, 300);
});

async function searchUsers(query, version) {
  const requestController = new AbortController();
  controller = requestController;

  try {
    const response = await fetch(
      `/api/dms/users?search=${encodeURIComponent(query)}`,
      {
        credentials: 'include',
        signal: requestController.signal,
      },
    );

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Could not search for users.');
    }

    const users = await response.json();

    if (version !== requestVersion) return;

    results.value = users;
    searched.value = true;
  } catch (err) {
    if (
      err.name !== 'AbortError' &&
      version === requestVersion
    ) {
      error.value = err.message;
    }
  } finally {
    if (version === requestVersion) {
      searching.value = false;
    }
  }
}

onUnmounted(() => {
  clearTimeout(timer);
  controller?.abort();
  requestVersion++;
});
</script>

<template>
  <section aria-label="Find someone to message">
    <h2>Find a user</h2>

    <label for="dm-user-search">Username</label>
    <input
      id="dm-user-search"
      v-model="search"
      type="search"
      maxlength="30"
      autocomplete="off"
      placeholder="Search usernames"
    />

    <p v-if="search.trim().length < 2">
      Enter at least two characters.
    </p>
    <p v-else-if="searching" role="status">Searching…</p>
    <p v-else-if="error" role="alert">{{ error }}</p>
    <p v-else-if="searched && results.length === 0">
      No matching users.
    </p>

    <ul v-if="results.length">
      <li v-for="person in results" :key="person.user_id">
        <button type="button" @click="emit('select', person)">
          <img
            v-if="person.avatar"
            :src="person.avatar"
            alt=""
            width="32"
            height="32"
            referrerpolicy="no-referrer"
          />
          <span>{{ person.username }}</span>
        </button>
      </li>
    </ul>
  </section>
</template>