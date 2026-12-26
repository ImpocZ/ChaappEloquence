<script setup>
defineProps({ avatar: String, name: String });
</script>

<template>
  <span
    aria-hidden="true"
    class="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-indigo-400/25 font-semibold text-[var(--accent)] lg:h-8 lg:w-8"
  >
    <img
      v-if="avatar"
      :src="avatar"
      alt=""
      referrerpolicy="no-referrer"
      class="h-full w-full object-cover"
    />
    <template v-else>{{ name?.charAt(0).toUpperCase() || "?" }}</template>
  </span>
</template>
