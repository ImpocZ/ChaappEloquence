import { ref, onMounted } from "vue";

export function useAuth() {
  const user = ref(null);
  const loading = ref(true);
  const error = ref(null);

  onMounted(async () => {
    try {
      const res = await fetch("/api/me", {
        credentials: "include",
      });

      if (res.status === 401) {
        return;
      }

      if (!res.ok) {
        throw new Error(`Session check failed (${res.status})`);
      }

      user.value = await res.json();
    } catch (err) {
      console.error("Could not check the session:", err);
      error.value = "Could not check your sign-in status.";
    } finally {
      loading.value = false;
    }
  });

  async function logout() {
    const response = await fetch("/api/logout", {
      method: "POST",
      credentials: "include",
    });

    if (!response.ok) {
      throw new Error("Could not log out. Please try again.");
    }

    user.value = null;
    error.value = null;
  }

  return { user, loading, error, logout };
}
