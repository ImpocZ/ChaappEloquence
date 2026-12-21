<script setup>
import { ref } from "vue";

const props = defineProps({
  user: {
    type: Object,
    required: true,
  },
});

const dialog = ref(null);

const providers = [
  { id: "github", name: "GitHub", logo: "" },
  { id: "google", name: "Google", logo: "" },
];

function isLinked(provider) {
  return props.user.linkedProviders?.includes(provider) ?? false;
}

function open() {
  if (dialog.value && !dialog.value.open) {
    dialog.value.showModal();
  }
}

function close() {
  dialog.value?.close();
}

defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="account-settings-title"
    class="m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-xl overflow-y-auto rounded-md border border-zinc-700 bg-[#18181b] p-0 text-zinc-100 shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-sm"
  >
    <div class="flex min-h-80 flex-col p-5 sm:p-6">
      <header class="flex items-center justify-between gap-4">
        <h2 id="account-settings-title" class="text-lg font-semibold">
          Account settings
        </h2>

        <button
          type="button"
          autofocus
          aria-label="Close account settings"
          class="rounded px-3 py-1 text-zinc-400 hover:bg-zinc-700 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
          @click="close"
        >
          ✕
        </button>
      </header>

      <section
        aria-label="Your profile"
        class="my-8 flex min-w-0 items-center gap-4"
      >
        <img
          v-if="props.user.avatar"
          :src="props.user.avatar"
          alt=""
          referrerpolicy="no-referrer"
          class="h-14 w-14 shrink-0 rounded-full object-cover"
        >

        <span
          v-else
          aria-hidden="true"
          class="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-zinc-700 text-xl font-semibold"
        >
          {{ props.user.username?.charAt(0).toUpperCase() || "?" }}
        </span>

        <div class="min-w-0">
          <p class="text-sm text-zinc-400">Username</p>
          <p class="break-words font-semibold">
            {{ props.user.username }}
          </p>
        </div>
      </section>

      <footer class="mt-auto border-t border-zinc-700 pt-5">
        <h3 class="mb-3 text-sm font-medium text-zinc-400">
          Connected accounts
        </h3>

        <ul class="flex flex-col gap-3">
          <li
            v-for="provider in providers"
            :key="provider.id"
            class="flex flex-wrap items-center gap-3"
          >
            <div
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-zinc-700 bg-zinc-800"
            >
              <img
                v-if="provider.logo"
                :src="provider.logo"
                :alt="`${provider.name} logo`"
                class="h-6 w-6 object-contain"
              >

              <span v-else aria-hidden="true" class="text-xs text-zinc-400">
                Logo
              </span>
            </div>

            <div class="min-w-0 flex-1">
              <p class="text-sm font-medium">{{ provider.name }}</p>

              <p
                class="text-xs"
                :class="
                  isLinked(provider.id)
                    ? 'text-emerald-400'
                    : 'text-zinc-400'
                "
              >
                {{ isLinked(provider.id) ? "Linked" : "Not linked" }}
              </p>
            </div>

            <form
              v-if="!isLinked(provider.id)"
              :action="`/auth/${provider.id}/link`"
              method="post"
            >
              <button
                type="submit"
                class="rounded border border-zinc-600 px-3 py-2 text-sm hover:bg-zinc-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
              >
                Link {{ provider.name }}
              </button>
            </form>
          </li>
        </ul>
      </footer>
    </div>
  </dialog>
</template>