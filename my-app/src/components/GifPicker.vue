<script setup>
import { apiFetch } from "../composables/tabLogin";
import { onMounted, onUnmounted, ref } from "vue";
import ChatIcon from "./ChatIcon.vue";

const emit = defineEmits(["select"]);
const items = ref([]);
const loading = ref(false);
const error = ref("");
const query = ref("");
const loadedQuery = ref("");
let controller;

async function loadGifs() {
  if (loading.value) return;
  const submittedQuery = query.value.trim();
  loading.value = true;
  error.value = "";
  controller = new AbortController();

  try {
    const parameters = new URLSearchParams({ q: submittedQuery });
    const response = await apiFetch(`/api/gifs?${parameters.toString()}`, {
      credentials: "include",
      signal: controller.signal,
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Could not load GIFs.");
    }

    const data = await response.json();
    if (!Array.isArray(data.items)) throw new Error("Could not load GIFs.");
    items.value = data.items;
    loadedQuery.value = submittedQuery;
  } catch (err) {
    if (err.name !== "AbortError") error.value = err.message;
  } finally {
    loading.value = false;
  }
}

function showTrending() {
  if (loading.value) return;
  query.value = "";
  loadGifs();
}

onMounted(loadGifs);
onUnmounted(() => controller?.abort());
</script>

<template>
  <section aria-label="GIF picker" class="min-w-0 text-[var(--ink)]">
    <form
      class="flex min-w-0 items-center gap-2"
      role="search"
      @submit.prevent="loadGifs"
    >
      <label for="gif-search" class="sr-only">Search GIFs</label>
      <input
        id="gif-search"
        v-model="query"
        type="search"
        autofocus
        maxlength="200"
        placeholder="Search GIFs…"
        autocomplete="off"
        class="chat-field min-w-0 flex-1 text-base placeholder:text-[var(--muted)] sm:text-sm"
      />
      <button
        type="submit"
        :disabled="loading"
        class="chat-button shrink-0 border-transparent bg-indigo-600 text-white hover:!bg-indigo-500"
        aria-label="Search GIFs"
      >
        <ChatIcon name="search" /><span class="hidden sm:inline">Search</span>
      </button>
    </form>

    <div class="my-2 flex min-w-0 sm:my-4 items-center justify-between gap-3">
      <h3 class="min-w-0 break-words text-sm font-medium">
        {{ loadedQuery ? `Results for “${loadedQuery}”` : "Trending GIFs" }}
      </h3>
      <button
        v-if="query.trim() || loadedQuery"
        type="button"
        class="shrink-0 rounded px-2 py-1 text-xs text-[var(--accent)] hover:bg-[var(--hover)] disabled:opacity-40"
        :disabled="loading"
        @click="showTrending"
      >
        Trending
      </button>
    </div>

    <div v-if="loading" :aria-busy="true">
      <p role="status" class="sr-only">Loading GIFs…</p>
      <div aria-hidden="true" class="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div
          v-for="slot in 6"
          :key="slot"
          class="aspect-[4/3] animate-pulse rounded-md bg-[var(--panel)] motion-reduce:animate-none"
        ></div>
      </div>
    </div>

    <div
      v-else-if="error"
      class="rounded-md border border-[var(--line)] bg-[var(--panel)] px-4 py-8 text-center"
    >
      <p class="text-sm text-[var(--danger)]" role="alert">{{ error }}</p>
      <button type="button" class="chat-button mt-4" @click="loadGifs">
        Try again
      </button>
    </div>

    <div
      v-else-if="!items.length"
      class="rounded-md border border-dashed border-[var(--line)] px-4 py-10 text-center"
    >
      <p class="text-sm font-medium">No GIFs found</p>
      <p class="mt-1 text-xs text-[var(--muted)]">
        Try another search or browse trending GIFs.
      </p>
    </div>

    <div
      v-else
      class="chat-scroll grid max-h-[45dvh] grid-cols-2 gap-2 overflow-y-auto overscroll-contain p-1 sm:grid-cols-3"
      aria-label="GIF results"
    >
      <button
        v-for="gif in items"
        :key="gif.slug"
        type="button"
        class="group relative aspect-[4/3] min-w-0 overflow-hidden rounded-md border border-[var(--line)] bg-[var(--panel)] transition-shadow hover:ring-2 hover:ring-[var(--accent)]"
        :aria-label="`Select ${gif.title || 'GIF'}`"
        :title="gif.title || 'GIF'"
        @click="emit('select', gif)"
      >
        <img
          :src="gif.preview_url || gif.url"
          alt=""
          :width="gif.width"
          :height="gif.height"
          class="h-full w-full object-cover"
          loading="lazy"
          decoding="async"
        />
        <span
          aria-hidden="true"
          class="absolute bottom-1 left-1 rounded bg-black/65 px-1 text-[9px] font-semibold tracking-wide text-white"
          >GIF</span
        >
      </button>
    </div>

    <footer
      class="mt-2 flex flex-wrap sm:mt-4 items-center justify-between gap-2 border-t border-[var(--line)] pt-3 text-[11px] text-[var(--muted)]"
    >
      <span class="hidden sm:inline">Choose a GIF to preview before sending</span>
      <a
        href="https://klipy.com"
        target="_blank"
        rel="noopener noreferrer"
        class="rounded font-medium hover:text-[var(--ink)] hover:underline"
        >Powered by KLIPY</a
      >
    </footer>
  </section>
</template>
