<script setup>
import { ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import PublicLayout from "../components/PublicLayout.vue";
import Authentication from "../composables/Authentication.vue";
import ChatIcon from "../components/ChatIcon.vue";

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
  <div class="landing">
    <PublicLayout>
      <div
        v-if="notice"
        role="status"
        class="mt-4 flex items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-4 py-2 text-sm text-[var(--ink)]"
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
        class="grid flex-1 items-center gap-12 pb-10 pt-44 md:grid-cols-[3fr_2fr] md:gap-4 md:py-10"
      >
        <section class="w-full max-w-sm justify-self-center md:max-w-none">
          <h1
            class="text-[clamp(2rem,10vw,3.2rem)] font-bold leading-[1.06] tracking-[-0.06em] md:text-[min(4.85vw,4.4rem)]"
          >
            Grand company.<br /><span class="text-[var(--accent)]"
              >Eloquent chat.</span
            >
          </h1>
          <p
            class="mt-5 text-base leading-relaxed text-[var(--muted)] sm:text-lg md:max-w-[min(25rem,44vw)]"
          >
            Join a room, catch up with friends or take a conversation to DMs.
          </p>
          <div class="mt-8"><Authentication /></div>
          <p class="mt-4 max-w-sm text-xs leading-relaxed text-[var(--muted)]">
            New here? Choose a provider to create your account.
          </p>
        </section>
        <img
          src="/stock-image.png"
          alt="An Eloquence direct conversation with text messages and a GIF"
          width="605"
          height="746"
          class="w-full max-w-sm justify-self-center rounded-2xl shadow-2xl shadow-black/50 ring-1 ring-white/20 md:max-w-[min(32vw,54dvh,28rem)] md:justify-self-end"
        />
      </main>
    </PublicLayout>
  </div>
</template>

<style scoped>
.landing {
  --muted: #d3daf5;
  --accent: #b7b6ff;
  --line: #c2caff38;
  --veil:
    linear-gradient(90deg, #04092270, transparent 53%),
    linear-gradient(transparent 89%, #04091eb3);
  color: #f7f8ff;
  background: var(--veil), #04091e url("/midnight.svg") 52% 25% / cover no-repeat;
}

:global(:root[data-theme="light"] .landing) {
  --muted: #393957;
  --accent: #4a3aa9;
  --line: #342d722e;
  --veil:
    radial-gradient(ellipse 66% 78% at left 55%, #f1f3ff 24%, #eef1ffe8 53%, transparent),
    linear-gradient(#edf0ff 4rem, #d9e0ff40 24%, #d9e0ff40 72%, #edf0ff 98%);
  color: #161633;
}

@media (width < 48rem) {
  .landing {
    --veil: linear-gradient(transparent 11rem, #04091e87 17rem, #04091e88 29rem, #04091e 40rem);
    background-size: 100% 100%, auto 40rem;
    background-position: center, 52% top;
  }

  :global(:root[data-theme="light"] .landing) {
    --veil: linear-gradient(#edf0ff 3rem, transparent 7rem, transparent 11rem, #edf0ffed 17rem, #edf0ff 40rem);
    background-color: #edf0ff;
  }
}
</style>
