export async function githubProfile({
  clientId,
  clientSecret,
  redirectUri,
  code,
}) {
  const tokenResponse = await fetch(
    "https://github.com/login/oauth/access_token",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!tokenResponse.ok) throw new Error("GitHub token exchange failed.");
  const tokens = await tokenResponse.json();
  if (typeof tokens.access_token !== "string" || !tokens.access_token) {
    throw new Error("GitHub did not return an access token.");
  }
  const response = await fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${tokens.access_token}`,
      Accept: "application/vnd.github+json",
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("GitHub profile request failed.");
  const user = await response.json();
  if (user?.id == null || !/^[1-9]\d*$/.test(String(user.id))) {
    throw new Error("GitHub returned an invalid profile.");
  }
  return user;
}
