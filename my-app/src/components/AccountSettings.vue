<script setup>
import { apiFetch, loginMarker } from "../composables/tabLogin";
import { computed, ref, nextTick, onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useTheme } from "../composables/useTheme";

const props = defineProps({
  user: {
    type: Object,
    required: true,
  },
});

const emit = defineEmits(["renamed", "deleted"]);

const editingUsername = ref(false);
const usernameDraft = ref("");
const usernameInput = ref(null);
const savingUsername = ref(false);
const usernameError = ref("");
const usernameNotice = ref("");
const confirmingDeletion = ref(false);
const verifiedForDeletion = ref(false);
const route = useRoute();
const router = useRouter();
const deletionConfirmation = ref("");
const deletionInput = ref(null);
const deleteButton = ref(null);
const deletingAccount = ref(false);
const deletionError = ref("");
const { theme, setTheme } = useTheme();

const busy = computed(() => savingUsername.value || deletingAccount.value);

const expectedConfirmation = computed(() => `DELETE ${props.user.username}`);

const canDelete = computed(
  () =>
    !busy.value && deletionConfirmation.value === expectedConfirmation.value,
);

async function startDeletion(verified = false) {
  if (busy.value) return;

  editingUsername.value = false;
  confirmingDeletion.value = true;
  verifiedForDeletion.value = verified;
  deletionConfirmation.value = "";
  deletionError.value = "";

  await nextTick();
  deletionInput.value?.focus();
}

async function cancelDeletion() {
  if (busy.value) return;

  confirmingDeletion.value = false;
  deletionConfirmation.value = "";
  deletionError.value = "";

  await nextTick();
  deleteButton.value?.focus();
}

async function deleteAccount() {
  if (!canDelete.value) return;

  deletingAccount.value = true;
  deletionError.value = "";

  try {
    const response = await apiFetch("/api/me", {
      method: "DELETE",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        confirmation: deletionConfirmation.value,
      }),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));

      if (data.code === "REAUTH_REQUIRED") {
        verifiedForDeletion.value = false;
        deletionConfirmation.value = "";
      }
      throw new Error(
        data.error || "Could not delete your account. Please try again.",
      );
    }

    emit("deleted");
  } catch (error) {
    deletionError.value = error.message;
  } finally {
    deletingAccount.value = false;
  }
}

async function startUsernameChange() {
  usernameDraft.value = props.user.username;
  usernameError.value = "";
  usernameNotice.value = "";
  editingUsername.value = true;

  await nextTick();
  usernameInput.value?.focus();
  usernameInput.value?.select();
}

function cancelUsernameChange() {
  if (savingUsername.value) return;

  editingUsername.value = false;
  usernameError.value = "";
}

async function saveUsername() {
  if (savingUsername.value) return;

  const username = usernameDraft.value.trim();

  if (!username || username.length > 30) {
    usernameError.value = "Choose a username between 1 and 30 characters.";
    return;
  }

  savingUsername.value = true;
  usernameError.value = "";
  usernameNotice.value = "";

  try {
    const response = await apiFetch("/api/me/username", {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username }),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Could not change your username.");
    }

    emit("renamed", data.username);
    editingUsername.value = false;
    usernameNotice.value = "Username updated.";
  } catch (error) {
    usernameError.value = error.message;
  } finally {
    savingUsername.value = false;
  }
}

const dialog = ref(null);

const providers = [
  {
    id: "github",
    name: "GitHub",
    logo: `${import.meta.env.BASE_URL}icons/github.svg`,
  },
  {
    id: "google",
    name: "Google",
    logo: `${import.meta.env.BASE_URL}icons/google.svg`,
  },
];

function isLinked(provider) {
  return props.user.linkedProviders?.includes(provider) ?? false;
}

function open() {
  if (!dialog.value || dialog.value.open) return;

  editingUsername.value = false;
  confirmingDeletion.value = false;
  deletionConfirmation.value = "";
  deletionError.value = "";
  usernameError.value = "";
  usernameNotice.value = "";

  dialog.value.showModal();
}

function close() {
  if (!busy.value) {
    dialog.value?.close();
  }
}

const linkedProviders = computed(() => providers.filter(provider => isLinked(provider.id)));

onMounted(() => {
  if (route.query.confirm !== "delete") return;
  router.replace({ path: route.path, query: { ...route.query, confirm: undefined } });
  open();
  startDeletion(props.user.deletionVerified === true);
});

defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="account-settings-title"
    class="keyboard-dialog m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-xl overflow-y-auto rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-200 dark:bg-[#18181b] p-0 text-zinc-900 dark:text-zinc-100 shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-sm"
    @cancel="busy && $event.preventDefault()"
  >
    <div class="flex min-h-80 flex-col p-5 sm:p-6">
      <header class="flex items-center justify-between gap-4">
        <h2 id="account-settings-title" class="text-lg font-semibold">
          {{ confirmingDeletion ? "Delete account" : "Account settings" }}
        </h2>

        <button
          type="button"
          autofocus
          aria-label="Close account settings"
          :disabled="busy"
          class="rounded px-3 py-1 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-300 dark:hover:bg-zinc-700 hover:text-zinc-950 dark:hover:text-white disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
          @click="close"
        >
          ✕
        </button>
      </header>

      <template v-if="!confirmingDeletion">
        <section aria-label="Your profile" class="my-8 space-y-5">
          <div
            class="grid min-w-0 grid-cols-[3.5rem_minmax(0,1fr)_3.5rem] items-center gap-4 py-4"
          >
            <img
              v-if="props.user.avatar"
              :src="props.user.avatar"
              alt=""
              referrerpolicy="no-referrer"
              class="h-14 w-14 shrink-0 rounded-full object-cover"
            />

            <span
              v-else
              aria-hidden="true"
              class="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-zinc-700 text-white text-xl font-semibold"
            >
              {{ props.user.username?.charAt(0).toUpperCase() || "?" }}
            </span>

            <div class="min-w-0 text-center">
              <p class="mb-1 text-sm text-zinc-600 dark:text-zinc-400">
                Username
              </p>
              <p class="break-words font-semibold">
                {{ props.user.username }}
              </p>
            </div>

            <span aria-hidden="true"></span>
          </div>

          <div v-if="!editingUsername" class="flex justify-center">
            <button
              type="button"
              class="rounded border border-zinc-400 dark:border-zinc-600 px-4 py-2 text-sm hover:bg-zinc-300 dark:hover:bg-zinc-700"
              @click="startUsernameChange"
            >
              Change username
            </button>
          </div>

          <form
            v-else
            class="mx-auto w-full max-w-sm space-y-3"
            :aria-busy="savingUsername"
            @submit.prevent="saveUsername"
          >
            <label
              for="account-username"
              class="block text-sm text-zinc-600 dark:text-zinc-400"
            >
              New username
            </label>

            <input
              id="account-username"
              ref="usernameInput"
              v-model="usernameDraft"
              type="text"
              required
              maxlength="30"
              autocomplete="off"
              :disabled="savingUsername"
              :aria-invalid="Boolean(usernameError)"
              aria-describedby="account-username-error"
              class="w-full rounded border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-800 px-3 py-2 text-zinc-900 dark:text-zinc-100 focus:border-sky-400 focus:outline-none disabled:opacity-50"
            />

            <div class="flex justify-center gap-2">
              <button
                type="submit"
                :disabled="savingUsername || !usernameDraft.trim()"
                class="rounded bg-sky-700 px-4 py-2 text-sm hover:bg-sky-600 disabled:opacity-50"
              >
                {{ savingUsername ? "Saving…" : "Save" }}
              </button>

              <button
                type="button"
                :disabled="savingUsername"
                class="rounded px-4 py-2 text-sm text-zinc-700 dark:text-zinc-300 hover:bg-zinc-300 dark:hover:bg-zinc-700 disabled:opacity-50"
                @click="cancelUsernameChange"
              >
                Cancel
              </button>
            </div>
          </form>

          <p
            id="account-username-error"
            v-show="usernameError"
            role="alert"
            class="text-center text-sm text-red-800 dark:text-red-400"
          >
            {{ usernameError }}
          </p>

          <p
            v-if="usernameNotice"
            role="status"
            class="text-center text-sm text-emerald-800 dark:text-emerald-400"
          >
            {{ usernameNotice }}
          </p>
        </section>

        <section
          aria-labelledby="account-appearance-title"
          class="mb-6 rounded-md border border-[var(--line)] bg-white dark:bg-[var(--panel)] p-4 text-[var(--ink)] lg:hidden"
        >
          <h3 id="account-appearance-title" class="mb-3 text-sm font-semibold">
            Appearance
          </h3>

          <label
            for="account-theme"
            class="mb-2 block text-xs text-[var(--muted)]"
          >
            Colour theme
          </label>

          <select
            id="account-theme"
            :value="theme"
            class="chat-field text-base"
            @change="setTheme($event.target.value)"
          >
            <option value="dark">Dark</option>
            <option value="light">Light</option>
            <option value="system">System</option>
          </select>
        </section>

        <footer
          class="mt-auto grid gap-6 border-t border-zinc-300 dark:border-zinc-700 pt-5 sm:block"
        >
          <section aria-labelledby="connected-accounts-title" class="min-w-0">
            <h3
              id="connected-accounts-title"
              class="mb-3 text-sm font-medium text-zinc-600 dark:text-zinc-400 sm:text-center"
            >
              Connected accounts
            </h3>

            <p v-if="linkedProviders.length < providers.length" class="mb-3 text-center text-sm">
              To link a new account, first verify your current sign-in.
            </p>
            <ul class="flex flex-col gap-3">
              <li
                v-for="provider in providers"
                :key="provider.id"
                class="grid grid-cols-[2.5rem_minmax(0,1fr)_7rem] items-center gap-3 sm:grid-cols-3"
              >
                <div
                  class="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 sm:justify-self-start"
                >
                  <img
                    v-if="provider.logo"
                    :src="provider.logo"
                    :alt="`${provider.name} logo`"
                    class="h-8 w-8 rounded bg-white object-contain p-1"
                  />

                  <span
                    v-else
                    aria-hidden="true"
                    class="text-xs text-zinc-600 dark:text-zinc-400"
                  >
                    Logo
                  </span>
                </div>

                <div class="min-w-0 text-center">
                  <p class="text-sm font-medium">{{ provider.name }}</p>

                  <p
                    class="text-xs"
                    :class="
                      isLinked(provider.id)
                        ? 'text-emerald-800 dark:text-emerald-400'
                        : 'text-zinc-600 dark:text-zinc-400'
                    "
                  >
                    {{ isLinked(provider.id) ? "Linked" : "Not linked" }}
                  </p>
                </div>

                <form
                  v-if="!isLinked(provider.id)"
                  :action="`/auth/${provider.id}/link`"
                  method="post"
                  class="col-start-3 row-start-1 justify-self-end"
                >
                  <input
                    type="hidden"
                    name="loginMarker"
                    :value="loginMarker"
                  />
                  <button
                    type="submit"
                    :disabled="busy"
                    class="rounded border border-zinc-400 dark:border-zinc-600 px-3 py-2 text-sm hover:bg-zinc-300 dark:hover:bg-zinc-700 disabled:opacity-50"
                  >
                    Link {{ provider.name }}
                  </button>
                </form>
              </li>
            </ul>
          </section>

          <div
            class="contents sm:mt-6 sm:flex sm:justify-end sm:border-t sm:border-zinc-300 sm:dark:border-zinc-700 sm:pt-5"
          >
            <button
              ref="deleteButton"
              type="button"
              :disabled="busy"
              class="w-full rounded border border-red-800 px-4 py-2 text-sm text-red-800 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950 disabled:opacity-50 sm:w-auto"
              @click="startDeletion()"
            >
              Delete account
            </button>
          </div>
        </footer>
      </template>

      <section v-else-if="!verifiedForDeletion" class="mt-6 space-y-5">
        <p class="text-sm leading-relaxed">
          Verify a linked account first. You’ll have five minutes to confirm
          deletion when you return.
        </p>
        <p v-if="deletionError" role="alert" class="text-sm text-red-800 dark:text-red-400">
          {{ deletionError }}
        </p>
        <form
          v-for="provider in linkedProviders"
          :key="provider.id"
          :action="`/auth/${provider.id}/verify-delete`"
          method="post"
        >
          <input type="hidden" name="loginMarker" :value="loginMarker" />
          <button
            type="submit"
            class="w-full rounded border border-zinc-400 px-4 py-2 text-sm hover:bg-zinc-300 dark:border-zinc-600 dark:hover:bg-zinc-700"
          >
            Verify with {{ provider.name }}
          </button>
        </form>
        <button type="button" class="rounded px-4 py-2 text-sm underline" @click="cancelDeletion">
          Cancel
        </button>
      </section>

      <form
        v-else
        class="mt-6 space-y-5"
        :aria-busy="deletingAccount"
        @submit.prevent="deleteAccount"
      >
        <p class="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
          This permanently removes your linked sign-in accounts and profile
          details. Existing messages remain under an anonymous username. This
          cannot be undone.
        </p>

        <div>
          <label for="delete-account-confirmation" class="block text-sm">
            To confirm, type:
            <strong
              class="mt-2 block break-words text-red-800 dark:text-red-400"
            >
              {{ expectedConfirmation }}
            </strong>
          </label>

          <input
            id="delete-account-confirmation"
            ref="deletionInput"
            v-model="deletionConfirmation"
            type="text"
            required
            autocomplete="off"
            :spellcheck="false"
            :disabled="deletingAccount"
            :aria-invalid="Boolean(deletionError)"
            aria-describedby="delete-account-error"
            class="mt-3 w-full rounded border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-800 px-3 py-2 text-zinc-900 dark:text-zinc-100 focus:border-red-400 focus:outline-none disabled:opacity-50"
          />
        </div>

        <p
          id="delete-account-error"
          v-show="deletionError"
          role="alert"
          class="text-sm text-red-800 dark:text-red-400"
        >
          {{ deletionError }}
        </p>

        <div class="flex flex-col gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            :disabled="deletingAccount"
            class="rounded border border-zinc-400 dark:border-zinc-600 px-4 py-2 text-sm hover:bg-zinc-300 dark:hover:bg-zinc-700 disabled:opacity-50"
            @click="cancelDeletion"
          >
            Cancel
          </button>

          <button
            type="submit"
            :disabled="!canDelete"
            class="rounded bg-red-800 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {{ deletingAccount ? "Deleting…" : "Permanently delete account" }}
          </button>
        </div>
      </form>
    </div>
  </dialog>
</template>
