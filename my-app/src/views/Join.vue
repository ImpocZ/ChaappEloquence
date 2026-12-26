<script setup>
import { ref, onMounted } from "vue";
import PublicLayout from "../components/PublicLayout.vue";
const registration = ref(null);
const accepted = ref(false);
const busy = ref(false);
const error = ref("");
onMounted(async () => {
  try {
    const response = await fetch("/auth/registration", { cache: "no-store" });
    if (!response.ok) throw new Error();
    registration.value = await response.json();
  } catch {
    error.value = "Your sign-up has expired. Sign in again to continue.";
  }
});
async function createAccount() {
  if (!accepted.value || busy.value || !registration.value) return;
  busy.value = true;
  error.value = "";
  try {
    const response = await fetch("/auth/registration", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-Registration": registration.value.challenge,
      },
      body: JSON.stringify({
        accepted: accepted.value,
        version: registration.value.version,
      }),
    });
    if (response.status !== 204) {
      const body = await response.json().catch(() => ({}));
      error.value =
        body.error || "Could not finish sign-up. Please sign in again.";
      busy.value = false;
      return;
    }
    window.location.replace("/chat");
  } catch {
    error.value =
      "Could not confirm sign-up. Sign in again to check your account.";
    busy.value = false;
  }
}
</script>
<template>
  <PublicLayout>
    <main class="grid flex-1 place-items-center py-10">
      <section
        class="w-full max-w-md rounded-xl border border-[var(--line)] bg-[var(--surface)] p-6 sm:p-8"
      >
        <h1 class="text-2xl font-semibold tracking-tight">
          Create your account
        </h1>
        <form v-if="registration" class="mt-4" @submit.prevent="createAccount">
          <p class="text-sm leading-relaxed text-[var(--muted)]">
            You’ve signed in with
            {{ registration.provider === "github" ? "GitHub" : "Google" }}.
            Choose a username after you accept the terms.
          </p>
          <div
            class="my-6 flex items-start gap-3 border-y border-[var(--line)] py-5 text-sm leading-relaxed"
          >
            <input
              id="accept-terms"
              v-model="accepted"
              required
              type="checkbox"
              class="mt-1 h-4 w-4 shrink-0 accent-indigo-500"
              :disabled="busy"
              aria-labelledby="agreement"
            />
            <span id="agreement"
              ><label for="accept-terms">I have read and accept the </label>
              <RouterLink
                to="/terms"
                target="_blank"
                rel="noopener"
                class="text-[var(--accent)] underline underline-offset-2"
                >Terms and Conditions</RouterLink
              >.
            </span>
          </div>
          <button
            type="submit"
            class="min-h-12 w-full rounded-lg bg-indigo-600 px-4 font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
            :disabled="!accepted || busy"
          >
            {{ busy ? "Creating account…" : "Create account" }}
          </button>
        </form>
        <p v-else-if="!error" role="status" class="mt-4 text-sm">
          Checking your sign-in…
        </p>
        <p v-if="error" role="alert" class="mt-4 text-sm text-[var(--danger)]">
          {{ error }}
        </p>
        <RouterLink
          v-if="!busy"
          class="mt-5 block text-center text-sm text-[var(--muted)] hover:underline"
          to="/"
          >Return to sign in</RouterLink
        >
      </section>
    </main>
  </PublicLayout>
</template>
