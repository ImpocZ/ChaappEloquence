<script setup>
import { apiFetch } from "../composables/tabLogin";
import { ref } from "vue";

const emit = defineEmits(["saved"]);
const username = ref("");
const saving = ref(false);
const error = ref("");

async function saveUsername() {
  saving.value = true;
  error.value = "";

  try {
    const response = await apiFetch("/api/me/username", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: username.value }),
    });

    const data = await response.json();

    if (!response.ok) {
      error.value = data.error || "Could not save your nickname.";
      return;
    }

    emit("saved", data.username);
  } catch {
    error.value = "Could not reach the server. Try again.";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section
    role="dialog"
    aria-labelledby="choose-username-title"
    class="username-entry flex min-h-[var(--visible-height,100dvh)] items-center justify-center overflow-y-auto p-4"
  >
    <div
      class="w-full max-w-sm rounded-md border border-[var(--line)] bg-[var(--surface)] p-5"
    >
      <h2 id="choose-username-title" class="mb-4 text-lg font-semibold">
        Choose your nickname
      </h2>

      <form class="flex flex-col gap-3" @submit.prevent="saveUsername">
        <label for="username">Nickname</label>
        <input
          class="chat-field !text-base"
          id="username"
          v-model.trim="username"
          required
          maxlength="30"
        />

        <p v-if="error" role="alert" class="text-sm text-[var(--danger)]">
          {{ error }}
        </p>

        <button class="chat-button" type="submit" :disabled="saving">
          {{ saving ? "Saving…" : "Continue to chat" }}
        </button>
      </form>
    </div>
  </section>
</template>
