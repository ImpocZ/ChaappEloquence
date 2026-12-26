<script setup>
// A static illustration. Nothing in this sample comes from a user's chat.
const lines = [
  ["Mira", "Night hike, anyone?", "#ffc5a2", "#502d44", "#9d64fa"],
  ["Theo", "I’m in! I’ll bring the snacks.", "#b77855", "#28263e", "#70bca4"],
  ["Nika", "Meet at the trailhead at nine?", "#efb29d", "#672e25", "#f49568"],
];
const trees = Array.from({ length: 62 }, (_, i) => {
  const x = i * 10 - 5;
  const edge = Math.abs(x - 307) / 307;
  return {
    x,
    y: 536 - edge * edge * 106,
    scale: (0.32 + ((i * 17) % 19) / 25) * (0.35 + edge),
  };
});
</script>

<template>
  <div
    aria-hidden="true"
    class="scene relative isolate flex min-h-[25rem] items-center justify-center overflow-hidden rounded-2xl md:min-h-[30rem] lg:min-h-[35rem]"
  >
    <svg
      viewBox="0 0 600 600"
      preserveAspectRatio="xMidYMid slice"
      class="absolute inset-0 -z-10 h-full w-full"
    >
      <defs>
        <linearGradient id="twilight" x1="0" x2="0.14" y2="1">
          <stop stop-color="#181a42" />
          <stop offset=".47" stop-color="#6156ad" />
          <stop offset=".74" stop-color="#ce8fb1" />
          <stop offset=".85" stop-color="#f8b891" />
          <stop offset="1" stop-color="#7465ab" />
        </linearGradient>
        <radialGradient id="glow">
          <stop stop-color="#faf0ff" stop-opacity=".48" />
          <stop offset="1" stop-color="#d5cdff" stop-opacity="0" />
        </radialGradient>
        <path
          id="pine"
          d="M0 0 -3 26 -18 25 -9 17 -16 18 -6 8 -12 9 -4 -1 -9 1 -3 -12 -6 -11 0 -32 6 -11 3 -12 9 1 4 -1 12 9 6 8 16 18 9 17 18 25 3 26Z"
        />
        <path id="star" d="M0-9Q1-1 7 0Q1 1 0 9Q-1 1-7 0Q-1-1 0-9" />
      </defs>
      <rect width="600" height="600" fill="url(#twilight)" />
      <circle cx="428" cy="111" r="141" fill="url(#glow)" />
      <circle cx="428" cy="111" r="39" fill="#fff3db" />
      <g fill="#fff9ee">
        <circle
          v-for="n in 120"
          :key="n"
          :cx="(n * 439) % 601"
          :cy="(n * n * 47) % 352"
          :r="0.4 + (n % 4) * 0.28"
          :opacity="0.2 + (n % 6) * 0.14"
        />
        <use href="#star" x="125" y="130" />
        <use href="#star" x="301" y="61" />
        <use href="#star" x="536" y="216" />
        <path d="M175 93 258 55 177 95Z" opacity=".8" />
      </g>
      <path
        fill="#7764a2"
        d="M0 455 88 364 106 380 147 356 264 453 304 437 349 450 472 352 489 361 547 312 600 372V540H0Z"
      />
      <path
        fill="#514986"
        d="M0 371 60 399 79 390 100 421 123 412 172 451 194 444 323 504 450 432 481 438 600 359V550H0Z"
      />
      <path
        fill="#333467"
        d="m0 399 147 69 168 48 110-26 72-46 103-31v130H0Z"
      />
      <path fill="#a896d1" d="M0 510H600V600H0Z" />
      <path
        fill="#f3c5b8"
        d="M240 516h123l-63 2zm24 8h131l-85 2zm-57 14h119l-56 2zm59 16h156l-72 2z"
      />
      <path
        fill="#171c3a"
        d="M0 418Q163 508 269 524L167 532 218 550 307 557 0 600ZM600 422Q465 487 352 524L449 530 404 542 600 572Z"
      />
      <g fill="#171c3a">
        <use
          v-for="t in trees.filter((t) => Math.abs(t.x - 307) > 70)"
          :key="t.x"
          href="#pine"
          :transform="`translate(${t.x} ${t.y - 20 * t.scale}) scale(${t.scale})`"
        />
      </g>
      <path
        fill="#101426"
        d="M0 529 85 557 170 570 262 580 429 563 600 518V600H0Z"
      />
      <g fill="#101426">
        <use
          v-for="n in 12"
          :key="n"
          href="#pine"
          :transform="`translate(${n % 2 ? n * 12 : 600 - n * 13} ${450 + 10 * n}) scale(${3.5 - n / 5})`"
        />
      </g>
    </svg>
    <div class="w-[84%] max-w-[22rem] space-y-3 pt-5">
      <div
        v-for="([name, text, skin, hair, shirt], i) in lines"
        :key="name"
        class="flex items-center gap-3 rounded-xl border border-white/15 bg-[#1a1b31]/95 p-3 text-white shadow-xl sm:p-4"
        :class="i === 1 ? 'ml-[9%]' : 'mr-[9%]'"
      >
        <svg class="h-9 w-9 shrink-0 rounded-full" viewBox="0 0 40 40">
          <rect width="40" height="40" :fill="shirt" />
          <path :fill="hair" d="M6 39V19Q6 3 20 3T34 19V39Z" />
          <path fill="#ede9ff" d="M3 42Q6 29 20 29T37 42Z" />
          <ellipse cx="20" cy="20" rx="11" ry="12" :fill="skin" />
          <path
            :fill="hair"
            :d="
              [
                'M7 22Q9 2 21 5T32 22L24 12Q18 19 7 22',
                'M8 16Q4 10 10 9Q8 3 18 5Q25 0 27 7Q36 8 31 16Z',
                'M7 23Q5 3 20 4T33 25Q29 19 19 11Q16 18 7 23',
              ][i]
            "
          />
          <path
            fill="none"
            stroke="#291729"
            stroke-linecap="round"
            stroke-width="1.5"
            d="M16 21v1m8-1v1m-6 4q2 2 4 0"
          />
        </svg>
        <div>
          <p class="text-xs font-semibold text-[#c2bbff]">{{ name }}</p>
          <p class="mt-0.5 text-[13px] leading-snug sm:text-sm">{{ text }}</p>
        </div>
      </div>
    </div>
  </div>
</template>
