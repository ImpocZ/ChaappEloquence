import { ref, onMounted, onUnmounted, watch } from "vue";
import { apiFetch, loginMarker } from "./tabLogin";

export function useAuth() {
  const user = ref(null);
  const loading = ref(true);
  const error = ref(null);
  const ended = ref(false);
  const controller = new AbortController();
  // Ask other tabs to recheck their own profile, without sharing credentials.
  let channel;
  try {
    channel = new BroadcastChannel("eloquence-login");
  } catch {
    // Socket events, focus, and request checks also cover restricted browsers.
  }

  watch(loginMarker, (current, previous) => {
    if (previous && !current) {
      user.value = null;
      ended.value = true;
    }
  });

  async function checkLogin(initial = false, force = false) {
    const marker = loginMarker.value;
    if (!initial && (!marker || (!force && document.hidden))) return;
    try {
      const res = await fetch("/api/me", {
        credentials: "include",
        cache: "no-store",
        signal: controller.signal,
      });
      if (res.status === 401) {
        if (loginMarker.value === marker) loginMarker.value = "";
        return;
      }
      if (!res.ok) throw new Error(`Session check failed (${res.status})`);
      const profile = await res.json();
      if (controller.signal.aborted || loginMarker.value !== marker) return;
      if (!initial) {
        if (profile.loginMarker !== marker) loginMarker.value = "";
        return;
      }
      if (!profile.loginMarker) throw new Error("Missing session marker.");
      loginMarker.value = profile.loginMarker;
      user.value = profile;
      channel?.postMessage("check-login");
    } catch (err) {
      if (initial && !controller.signal.aborted) {
        error.value = "Could not check your sign-in status.";
      }
    } finally {
      if (initial) loading.value = false;
    }
  }

  const recheck = () => checkLogin();
  if (channel) channel.onmessage = () => checkLogin(false, true);
  onMounted(() => {
    checkLogin(true);
    window.addEventListener("focus", recheck);
    window.addEventListener("pageshow", recheck);
    document.addEventListener("visibilitychange", recheck);
  });
  onUnmounted(() => {
    controller.abort();
    channel?.close();
    window.removeEventListener("focus", recheck);
    window.removeEventListener("pageshow", recheck);
    document.removeEventListener("visibilitychange", recheck);
    loginMarker.value = "";
  });

  async function logout() {
    const response = await apiFetch("/api/logout", { method: "POST" });
    if (!response.ok) throw new Error("Could not log out. Please try again.");
    channel?.postMessage("check-login");
    loginMarker.value = "";
    user.value = null;
  }

  return { user, loading, error, logout, ended };
}
