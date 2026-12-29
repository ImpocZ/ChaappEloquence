<script setup>
import { computed } from "vue";

const props = defineProps({
  name: { type: String, required: true },
});

const names = new Set([
  "chat", "hash", "inbox", "search", "send", "reply", "forward",
  "edit", "trash", "close", "chevron", "settings", "logout", "moon", "sun", "more",
  "microphone",
]);

const iconUrl = computed(() => {
  const name = names.has(props.name) ? props.name : "chat";
  return `${import.meta.env.BASE_URL}icons/${name}.svg`;
});
const iconStyle = computed(() => ({
  "--icon-url": `url("${iconUrl.value}")`,
}));
</script>

<template>
  <span
    aria-hidden="true"
    class="asset-icon inline-block h-5 w-5 shrink-0 align-middle"
    :style="iconStyle"
  ></span>
</template>

<style scoped>
.asset-icon {
  background-color: currentColor;
  -webkit-mask: var(--icon-url) center / contain no-repeat;
  mask: var(--icon-url) center / contain no-repeat;
}
</style>
