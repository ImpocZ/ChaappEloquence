import { ref } from "vue";
const preference = ref("dark");
let initialized = false;
const media =
  typeof window !== "undefined"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;
function applyTheme() {
  if (typeof document === "undefined") return;
  const dark =
    preference.value === "dark" ||
    (preference.value === "system" && media?.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.classList.toggle("dark", Boolean(dark));
}
export function useTheme() {
  if (!initialized) {
    try {
      const saved = localStorage.getItem("eloquence:theme");
      if (["dark", "light", "system"].includes(saved)) preference.value = saved;
    } catch {
      /* Storage is optional. */
    }
    media?.addEventListener("change", applyTheme);
    initialized = true;
    applyTheme();
  }
  function setTheme(value) {
    if (!["dark", "light", "system"].includes(value)) return;
    preference.value = value;
    try {
      localStorage.setItem("eloquence:theme", value);
    } catch {
      /* Storage is optional. */
    }
    applyTheme();
  }
  return { theme: preference, setTheme };
}
