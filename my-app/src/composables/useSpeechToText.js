import { computed, onBeforeUnmount, onMounted, ref } from "vue";

const errors = {
  "not-allowed": "Allow microphone access in your browser to dictate.",
  "service-not-allowed": "Speech recognition is unavailable in this browser.",
  "audio-capture": "Check that your microphone is connected and available.",
  "no-speech": "No speech detected. Try again.",
  "language-not-supported": "Your browser cannot dictate in this language.",
  network: "Speech recognition could not connect. Try again.",
};

export function useSpeechToText(draft, limit, getForm) {
  const Recognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;
  const speechSupported = ref(
    window.isSecureContext && typeof Recognition === "function",
  );
  const speechStatus = ref("");
  const speechError = ref("");
  const dictating = computed(() => Boolean(speechStatus.value));
  let current = null;
  let timeout;

  function reset() {
    clearTimeout(timeout);
    document.removeEventListener("pointerdown", onOutside, true);
    document.removeEventListener("focusin", onOutside, true);
    current = null;
    speechStatus.value = "";
  }

  function onOutside(event) {
    // Mobile navigation can hide the room without unmounting it.
    if (!getForm()?.contains(event.target)) cancelSpeech();
  }

  function cancelSpeech() {
    const previous = current;
    reset();
    // Discard late results, including those from a previous conversation.
    previous?.abort();
  }

  function toggleSpeech() {
    if (!speechSupported.value) return;
    if (current) {
      // A second click asks the browser to finish the current phrase.
      if (speechStatus.value === "Finishing…") return cancelSpeech();
      speechStatus.value = "Finishing…";
      clearTimeout(timeout);
      timeout = setTimeout(cancelSpeech, 5000);
      current.stop();
      return;
    }

    speechError.value = "";
    if (draft.value.length >= limit) {
      speechError.value = "Make room in your message before dictating.";
      return;
    }

    try {
      const recognition = new Recognition();
      current = recognition;
      recognition.lang = navigator.language || "en-US";
      recognition.continuous = false;
      recognition.interimResults = false;
      speechStatus.value = "Starting microphone…";
      timeout = setTimeout(cancelSpeech, 60000);

      recognition.onstart = () => {
        if (current === recognition && speechStatus.value !== "Finishing…") {
          speechStatus.value = "Listening…";
        }
      };

      let received = false;
      recognition.onresult = (event) => {
        if (current !== recognition || received) return;
        const text = event.results[0]?.[0]?.transcript?.trim();
        if (!text || !event.results[0].isFinal) return;
        received = true;
        const separator = draft.value && !/\s$/.test(draft.value) ? " " : "";
        const combined = draft.value + separator + text;
        if (combined.length > limit) {
          speechError.value = "Dictation was too long. Try a shorter phrase.";
          return;
        }
        draft.value = combined;
      };

      recognition.onerror = (event) => {
        if (current !== recognition) return;
        reset();
        if (event.error === "aborted") return;
        speechError.value =
          errors[event.error] || "Could not recognize speech. Try again.";
        if (
          ["service-not-allowed", "language-not-supported"].includes(
            event.error,
          )
        ) {
          speechSupported.value = false;
        }
      };
      recognition.onend = () => {
        if (current !== recognition) return;
        reset();
        if (!received) speechError.value = errors["no-speech"];
      };

      document.addEventListener("pointerdown", onOutside, true);
      document.addEventListener("focusin", onOutside, true);
      recognition.start();
    } catch (error) {
      reset();
      if (error.name === "NotSupportedError") speechSupported.value = false;
      speechError.value =
        error.name === "NotAllowedError"
          ? errors["not-allowed"]
          : "Could not start speech recognition.";
    }
  }

  function onVisibilityChange() {
    if (document.hidden) cancelSpeech();
  }

  onMounted(() =>
    document.addEventListener("visibilitychange", onVisibilityChange),
  );
  onBeforeUnmount(() => {
    document.removeEventListener("visibilitychange", onVisibilityChange);
    cancelSpeech();
  });

  return {
    speechSupported,
    dictating,
    speechStatus,
    speechError,
    toggleSpeech,
    cancelSpeech,
  };
}
