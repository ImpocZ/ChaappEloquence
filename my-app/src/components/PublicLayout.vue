<script setup>
import ChatIcon from "./ChatIcon.vue";
import { useTheme } from "../composables/useTheme";
const { setTheme } = useTheme();
function toggleTheme() {
  setTheme(
    document.documentElement.dataset.theme === "dark" ? "light" : "dark",
  );
}
</script>
<template>
  <div
    class="mx-auto flex min-h-dvh w-full max-w-[86rem] flex-col px-5 sm:px-10 lg:px-16"
  >
    <header
      class="flex items-center justify-between gap-3 border-b border-[var(--line)] py-4 sm:py-6"
    >
      <RouterLink
        to="/"
        class="flex items-center gap-2 text-xl font-bold tracking-tight"
      >
        <img src="/icons/eloquence.svg" alt="" class="h-8 w-8" />Eloquence
      </RouterLink>
      <nav class="flex items-center gap-3 sm:gap-6" aria-label="Site">
        <RouterLink
          to="/terms"
          class="text-sm text-[var(--muted)] hover:text-[var(--accent)]"
        >
          Terms<span class="hidden sm:inline"> and Conditions</span>
        </RouterLink>
        <button
          type="button"
          class="icon-button border border-[var(--line)]"
          aria-label="Toggle light or dark mode"
          @click="toggleTheme"
        >
          <ChatIcon name="moon" class="dark:hidden" /><ChatIcon
            name="sun"
            class="hidden dark:inline-block"
          />
        </button>
      </nav>
    </header>
    <slot />
    <footer
      class="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] py-5 text-xs text-[var(--muted)]"
    >
      <span>© {{ new Date().getFullYear() }} Eloquence</span>
      <RouterLink
        v-if="$route.path !== '/'"
        to="/"
        class="hover:text-[var(--accent)]"
        >Back to sign in</RouterLink
      >
      <nav v-else class="flex gap-5" aria-label="More about Eloquence">
        <RouterLink to="/about" class="hover:text-[var(--accent)]"
          >About</RouterLink
        >
        <RouterLink to="/support" class="hover:text-[var(--accent)]"
          >Support</RouterLink
        >
      </nav>
    </footer>
  </div>
</template>
