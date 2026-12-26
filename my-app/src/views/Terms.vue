<script setup>
import PublicLayout from "../components/PublicLayout.vue";
const sections = [
  [
    "Your account",
    "Eloquence is a student chat project. Use a GitHub or Google account you control. You can link another sign-in provider in your account settings. Keep your accounts secure and sign out on shared devices. Signing out of Eloquence leaves your provider’s own session open.",
  ],
  [
    "Participation",
    "You can express your views and disagree with others. You are responsible for what you share. Respect other people’s privacy and rights. Do not threaten or harass others, impersonate someone, post unlawful material, send spam or interfere with the service.",
  ],
  [
    "Rooms and direct messages",
    "Everyone who joins can read general rooms, including earlier messages. Direct messages are available to the two participants. Your DM contacts can see when you are online. The red exclamation mark tells you about unread messages. It does not tell the sender when you read them.",
  ],
  [
    "Sharing and forwarding",
    "Share only content you have permission to use. You keep your rights to your own content and allow Eloquence to store and display it to deliver the service. Participants can copy messages and forward them. A DM can be forwarded to another DM. A general room message can also be forwarded to other general rooms. A forwarded copy does not show the original author and can remain after the original is deleted.",
  ],
  [
    "Data and optional features",
    "Eloquence uses a sign-in cookie and stores your provider identifier, profile details, room memberships, messages, reading position and acceptance of these terms. GIF searches and a user identifier go to KLIPY. If you choose dictation, your browser may send audio to its speech recognition provider. Review the text before sending.",
  ],
  [
    "Deleting your account",
    "Delete individual messages before closing your account if you want to remove them from the chat. Account deletion removes sign-in links and the avatar, replaces your username with a generated name and ends your access. Message history can remain visible, including in archived DMs. Someone could still identify you from what you wrote.",
  ],
  [
    "Availability",
    "Features can change and the service may be interrupted or reset during testing. Keep your own copy of anything important. These terms do not limit rights that applicable law protects.",
  ],
];
</script>
<template>
  <PublicLayout>
    <main class="mx-auto w-full max-w-2xl flex-1 py-10 sm:py-16">
      <h1 class="text-3xl font-bold tracking-tight sm:text-5xl">
        Terms and Conditions
      </h1>
      <p class="mt-3 text-sm text-[var(--muted)]">
        Version dated 26 December 2026
      </p>
      <section
        v-for="([heading, body], i) in sections"
        :key="heading"
        class="mt-8 border-t border-[var(--line)] pt-6"
      >
        <h2 class="text-lg font-semibold">
          <span class="mr-3 text-[var(--accent)]">{{
            String(i + 1).padStart(2, "0")
          }}</span
          >{{ heading }}
        </h2>
        <p class="mt-3 leading-7 text-[var(--ink)]">{{ body }}</p>
      </section>
    </main>
  </PublicLayout>
</template>
