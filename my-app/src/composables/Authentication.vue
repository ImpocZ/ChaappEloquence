<script setup>
const providers = ["GitHub", "Google"];
</script>
<template>
  <div class="grid max-w-sm gap-3">
    <a
      v-for="(provider, i) in providers"
      :key="provider"
      :href="`/auth/${provider.toLowerCase()}`"
      class="flex min-h-13 items-center justify-center gap-3 rounded-lg border px-4 py-3 text-[15px] font-semibold transition-colors"
      :class="
        i === 0
          ? 'border-transparent bg-[#aca6ff] text-[#17152d] hover:bg-[#c1bdff]'
          : 'border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--hover)]'
      "
    >
      <img
        :src="`/icons/${provider.toLowerCase()}.svg`"
        class="h-5 w-5"
        alt=""
      />
      Continue with {{ provider }}
    </a>
  </div>
</template>
