import { ref } from "vue";

// Keep the marker in this page's memory. Never adopt a changed cookie mid-chat.
export const loginMarker = ref("");

export function bindLogin(socket) {
  const marker = loginMarker.value;
  const end = () => {
    if (loginMarker.value === marker) loginMarker.value = "";
  };
  socket.on("session:ended", end);
  socket.on("session:expired", end);
  socket.on("connect_error", (error) => {
    if (error.data?.code === "SESSION_CHANGED") end();
  });
}

export async function apiFetch(url, options = {}) {
  const marker = loginMarker.value;
  if (!marker) throw new Error("Please sign in again.");
  const headers = new Headers(options.headers);
  headers.set("X-Eloquence-Session", marker);
  const response = await fetch(url, {
    ...options,
    headers,
    credentials: "include",
  });
  // The logout socket event can arrive before its successful HTTP response.
  if (url === "/api/logout" && response.ok) return response;
  if (loginMarker.value !== marker) throw new Error("Your sign-in changed.");
  if (
    response.status === 401 ||
    (response.status === 409 &&
      (
        await response
          .clone()
          .json()
          .catch(() => null)
      )?.code === "SESSION_CHANGED")
  ) {
    loginMarker.value = "";
    throw new Error("Your session ended. Please sign in again.");
  }
  return response;
}
