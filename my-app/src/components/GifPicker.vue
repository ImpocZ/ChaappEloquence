<script setup>
import { onMounted, ref } from 'vue';

const emit = defineEmits(['select']);

const items = ref([]);
const loading = ref(false);
const error = ref('');
const query = ref('');

async function loadGifs() {
    if (loading.value) return;

    loading.value = true;
    error.value = '';

    try {
        const parameters = new URLSearchParams({
            q: query.value.trim(),
        });

        const response = await fetch(`/api/gifs?${parameters.toString()}`, {
            credentials: 'include',
        });

        if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            throw new Error(data.error || 'Could not load GIFs.');
        }

        const data = await response.json();
        items.value = data.items;
    } catch (err) {
        error.value = err.message;
    } finally {
        loading.value = false;
    }
}

onMounted(loadGifs);
</script>

<template>
    <section aria-label="GIF picker">
        <form class="mb-3 flex gap-2" @submit.prevent="loadGifs">
            <label for="gif-search" class="sr-only">
                Search GIFs
            </label>

            <input id="gif-search" v-model="query" type="search" maxlength="200" placeholder="Search GIFs…"
                autocomplete="off"
                class="min-w-0 flex-1 rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-white placeholder:text-slate-400">

            <button type="submit" :disabled="loading"
                class="rounded-lg bg-sky-700 px-3 py-2 text-white hover:bg-sky-800 disabled:opacity-50">
                Search
            </button>
        </form>
        <p v-if="loading" class="p-3 text-sm" role="status">
            Loading GIFs…
        </p>

        <div v-else-if="error" class="p-3">
            <p class="text-sm text-red-400" role="alert">
                {{ error }}
            </p>

            <button type="button" class="mt-2 rounded bg-slate-700 px-3 py-2 hover:bg-slate-600" @click="loadGifs">
                Retry
            </button>
        </div>

        <div v-else class="grid max-h-80 grid-cols-2 gap-2 overflow-y-auto p-1 sm:grid-cols-3">
            <button v-for="gif in items" :key="gif.slug" type="button"
                class="overflow-hidden rounded-lg hover:ring-2 hover:ring-sky-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
                :aria-label="`Select ${gif.title}`" @click="emit('select', gif)">
                <img :src="gif.preview_url" :alt="gif.title" :width="gif.width" :height="gif.height"
                    class="h-24 w-full object-cover" loading="lazy">
            </button>

            <p v-if="!items.length" class="col-span-full p-3 text-sm">
                No GIFs found.
            </p>
        </div>

        <a href="https://klipy.com" target="_blank" rel="noopener noreferrer"
            class="mt-3 block text-center text-xs text-slate-400 hover:underline">
            Powered by KLIPY
        </a>
    </section>
</template>