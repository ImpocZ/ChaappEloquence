export function securityHeaders(frontendOrigin) {
  const origin = new URL(frontendOrigin);
  const https = origin.protocol === "https:";
  const socket = (https ? "wss://" : "ws://") + origin.host;
  const policy = [
    "default-src 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    // Vue sets inline styles for icons, dialogs and the mobile viewport.
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: https:",
    "connect-src 'self' " + socket,
    // Provider linking starts with a local form POST followed by a redirect.
    "form-action 'self' https://github.com https://accounts.google.com",
  ].join("; ");

  return (req, res, next) => {
    const isDocumentation = req.path === "/eloquence-dokumentace.pdf";
    res.set({
      "Content-Security-Policy": `${policy}; frame-ancestors '${isDocumentation ? "self" : "none"}'`,
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": isDocumentation ? "SAMEORIGIN" : "DENY",
      // Keep Origin on the same-origin link form POST, omit external referrers.
      "Referrer-Policy": "same-origin",
      "Permissions-Policy": "camera=(), geolocation=(), microphone=(self)",
    });
    if (https && !["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)) {
      res.set("Strict-Transport-Security", "max-age=31536000");
    }
    next();
  };
}

const errors = new Map([
  [400, "Invalid request."],
  [403, "Access denied."],
  [404, "Not found."],
  [413, "Request body is too large."],
  [415, "Unsupported request format."],
  [500, "Could not complete the request."],
  [503, "Service temporarily unavailable. Please try again."],
]);

// Keep parser messages, provider responses, URLs and stack traces out of replies.
export function handleRequestError(error, req, res, next) {
  if (res.headersSent) return next(error);
  const status = errors.has(error.status) ? error.status : 500;
  if (status >= 500) console.error("Request failed with status", status);
  res.set("Cache-Control", "no-store");
  const message = errors.get(status);
  if (/^\/(?:api(?:\/|$)|auth\/registration\/?$)/i.test(req.path)) {
    return res.status(status).json({ error: message });
  }
  return res.status(status).type("text").send(message);
}
