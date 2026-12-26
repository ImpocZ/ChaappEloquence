<script setup>
import { ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import PublicLayout from "../components/PublicLayout.vue";
import Authentication from "../composables/Authentication.vue";
import ChatIcon from "../components/ChatIcon.vue";
import NightChat from "../components/NightChat.vue";

const route = useRoute();
const router = useRouter();
const notice = ref(
  route.query.notice === "logout"
    ? "You’re signed out of Eloquence. On a shared computer, sign out of GitHub or Google too."
    : route.query.notice === "deleted"
      ? "Your Eloquence account has been deleted."
      : "",
);
if (notice.value) router.replace("/");
</script>

<template>
  <PublicLayout>
    <div
      v-if="notice"
      role="status"
      class="mt-4 flex items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-4 py-2 text-sm"
    >
      {{ notice }}
      <button
        class="icon-button"
        aria-label="Dismiss notification"
        @click="notice = ''"
      >
        <ChatIcon name="close" />
      </button>
    </div>
    <main
      class="grid flex-1 items-center gap-10 py-10 md:grid-cols-[1fr_1.04fr] md:gap-8 md:py-16 lg:gap-16"
    >
      <section>
        <h1
          class="text-[clamp(2.35rem,5.25vw,4.85rem)] font-bold leading-[1.06] tracking-[-0.06em]"
        >
          Good company.<br /><span class="text-[var(--accent)]"
            >Great chat.</span
          >
        </h1>
        <p
          class="mt-5 max-w-[25rem] text-base leading-relaxed text-[var(--muted)] sm:text-lg"
        >
          Join a room, catch up with friends or take a conversation to DMs.
        </p>
        <div class="mt-8"><Authentication /></div>
        <p class="mt-4 max-w-sm text-xs leading-relaxed text-[var(--muted)]">
          New here? Choose a provider to create your account.
        </p>
      </section>
      <NightChat />
    </main>
  </PublicLayout>
</template>
