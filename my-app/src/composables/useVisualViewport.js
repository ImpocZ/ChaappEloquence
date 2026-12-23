import { onMounted, onUnmounted } from "vue";

// One instance in App.vue; shared by chat, native dialogs and input fields.
export function useVisualViewport() {
  let frame;
  let viewport;
  let baseline = 0;
  let lastWidth = 0;
  const root = document.documentElement;

  function update() {
    frame = undefined;
    if (viewport && Math.abs(viewport.scale - 1) > 0.01) return;
    const height = viewport?.height ?? window.innerHeight;
    const width = viewport?.width ?? window.innerWidth;
    const top = viewport?.offsetTop ?? 0;
    const editable = document.activeElement?.matches(
      "input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable=true]",
    );
    if (Math.abs(width - lastWidth) > 80) baseline = 0;
    lastWidth = width;
    baseline = Math.max(baseline, window.innerHeight, height);
    const keyboardOpen = Boolean(editable && baseline - height > 120);
    root.style.setProperty("--visible-height", `${height}px`);
    root.style.setProperty("--visible-top", `${top}px`);
    root.dataset.keyboardOpen = String(keyboardOpen);
    root.dataset.keyboardCompact = String(keyboardOpen && height < 360);
    // Scroll only the modal if its focused field was clipped by the keyboard.
    const modal = document.activeElement?.closest("dialog[open]");
    if (keyboardOpen && modal) {
      const field = document.activeElement.getBoundingClientRect();
      const bounds = modal.getBoundingClientRect();
      const bottom = Math.min(bounds.bottom, top + height) - 12;
      const upper = Math.max(bounds.top, top) + 12;
      if (field.bottom > bottom) modal.scrollTop += field.bottom - bottom;
      else if (field.top < upper) modal.scrollTop += field.top - upper;
    }
  }

  function schedule() {
    if (frame === undefined) frame = requestAnimationFrame(update);
  }

  onMounted(() => {
    viewport = window.visualViewport;
    update();
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
  });

  onUnmounted(() => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    viewport?.removeEventListener("resize", schedule);
    viewport?.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    document.removeEventListener("focusin", schedule);
    document.removeEventListener("focusout", schedule);
    root.style.removeProperty("--visible-height");
    root.style.removeProperty("--visible-top");
    delete root.dataset.keyboardOpen;
    delete root.dataset.keyboardCompact;
  });
}
