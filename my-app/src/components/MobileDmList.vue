<script setup>
import ChatIcon from "./ChatIcon.vue";

const props = defineProps({
  rooms: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
  selectedRoomId: { type: [String, Number], default: null },
});

const emit = defineEmits(["select", "find-user"]);
</script>

<template>
  <nav
    aria-label="Direct messages"
    class="chat-scroll min-h-0 overflow-y-auto p-3"
  >
    <h2 class="sr-only">Direct messages</h2>

    <button
      type="button"
      class="chat-button mb-3 w-full justify-start text-[var(--muted)]"
      aria-haspopup="dialog"
      @click="emit('find-user')"
    >
      <ChatIcon name="search" />
      Find a user
    </button>

    <p
      v-if="props.loading && !props.rooms.length"
      role="status"
      class="p-3 text-sm text-[var(--muted)]"
    >
      Loading direct messages…
    </p>

    <ul class="space-y-1">
      <li v-for="room in props.rooms" :key="room.room_id">
        <button
          type="button"
          class="flex min-h-16 w-full items-center gap-3 rounded-md border-b border-[var(--line)] px-3 py-3 text-left hover:bg-[var(--hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
          :class="{
            'bg-[var(--selected)]':
              String(props.selectedRoomId) === String(room.room_id),
          }"
          :aria-label="`Open direct message with ${room.name || 'user'}`"
          @click="emit('select', room)"
        >
          <span class="relative shrink-0">
            <img
              v-if="room.avatar"
              :src="room.avatar"
              alt=""
              referrerpolicy="no-referrer"
              class="h-10 w-10 rounded-full object-cover"
            />
            <span
              v-else
              aria-hidden="true"
              class="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-400/30 font-bold text-[var(--accent)]"
            >
              {{ room.name?.charAt(0).toUpperCase() || "?" }}
            </span>
          </span>

          <span class="min-w-0 flex-1 break-words text-sm font-semibold">
            {{ room.name || "Direct message" }}
          </span>

          <ChatIcon name="chevron" class="-rotate-90 text-[var(--muted)]" />
        </button>
      </li>
    </ul>

    <p
      v-if="!props.loading && !props.rooms.length"
      class="p-3 text-sm text-[var(--muted)]"
    >
      No direct messages yet. Find a user to start a conversation.
    </p>
  </nav>
</template>
