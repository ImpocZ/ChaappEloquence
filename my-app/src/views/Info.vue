<script setup>
import PublicLayout from "../components/PublicLayout.vue";
const documentationUrl = "/eloquence-dokumentace.pdf";
const questions = [
  [
    "How do I get back to my chats?",
    "Sign in with the GitHub or Google account you used before. If you see “Create your account” and already have one, go back and choose your original provider. Link your second provider in Account settings.",
  ],
  [
    "Why can’t I send a DM?",
    "New contacts need to accept your invitation first. If the conversation is archived, its history is still available, but you can no longer send messages to it.",
  ],
  [
    "How do I find an older message?",
    "Open a conversation and select the magnifying glass. Enter part of the message and select a result to jump to it. You can also scroll to the top to load earlier messages.",
  ],
  [
    "How do I change my username?",
    "Select your avatar or username in the chat header, then choose Change username. On larger screens you can also open your profile below the general rooms.",
  ],
  [
    "Why is the microphone missing?",
    "Dictation needs a supported browser and a secure connection. If you can see the icon but recording fails, check your browser’s microphone permission for this site.",
  ],
];
</script>
<template>
  <PublicLayout>
    <main class="mx-auto w-full max-w-2xl flex-1 py-12 sm:py-20">
      <template v-if="$route.path === '/about'">
        <h1 class="text-4xl font-bold tracking-tight">About Eloquence</h1>
        <p class="mt-6 text-lg leading-relaxed">
          Eloquence is a student-built chat app for small communities. Start in
          a shared room, find someone by username and send an invitation to chat
          one-on-one.
        </p>
        <p class="mt-4 leading-relaxed text-[var(--muted)]">
          The project uses Vue, Node.js, Socket.IO and PostgreSQL. You can sign
          in with GitHub or Google and use the same account on your phone and
          computer.
        </p>
        <RouterLink class="chat-button mt-8" to="/support">Get help</RouterLink>
        <section class="mt-10">
          <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-xl font-semibold">Project documentation</h2>
            <a
              :href="documentationUrl"
              target="_blank"
              rel="noopener"
              class="text-sm text-[var(--accent)] hover:underline"
            >Open PDF in new tab</a>
          </div>
          <iframe
            :src="`${documentationUrl}#navpanes=0&view=FitH`"
            title="Eloquence project documentation (PDF, Czech)"
            class="mx-auto block h-[75dvh] max-h-[60rem] w-full rounded-md border border-[var(--line)]"
          ></iframe>
        </section>
      </template>
      <template v-else>
        <h1 class="mb-8 text-4xl font-bold tracking-tight">Support</h1>
        <details
          v-for="[q, a] in questions"
          :key="q"
          class="border-t border-[var(--line)] py-5"
        >
          <summary
            class="cursor-pointer font-semibold hover:text-[var(--accent)]"
          >
            {{ q }}
          </summary>
          <p class="mt-3 leading-relaxed text-[var(--muted)]">{{ a }}</p>
        </details>
      </template>
    </main>
  </PublicLayout>
</template>
