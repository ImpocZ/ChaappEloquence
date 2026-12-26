import { readSecret } from "./secrets.js";

const key = readSecret("GIF_API_KEY");

export function registerGifRoutes(app) {
  app.get("/api/gifs", async (req, res) => {
    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).json({ error: "Not signed in." });
    }

    const query = typeof req.query.q === "string" ? req.query.q.trim() : "";

    if (query.length > 200) {
      return res.status(400).json({
        error: "Keep GIF searches within 200 characters.",
      });
    }

    if (!key) {
      return res.status(503).json({
        error: "GIF service is not configured.",
      });
    }

    try {
      const endpoint = query ? "search" : "trending";

      const url = new URL(
        `https://api.klipy.com/api/v1/${encodeURIComponent(key)}/gifs/${endpoint}`,
      );

      const parameters = new URLSearchParams({
        page: "1",
        per_page: "24",
        customer_id: String(userId),
        locale: "cz",
        format_filter: "gif",
        content_filter: "high",
      });

      if (query) {
        parameters.set("q", query);
      }

      url.search = parameters.toString();

      const response = await fetch(url, {
        signal: AbortSignal.timeout(10000),
      });

      if (!response.ok) {
        return res.status(response.status === 429 ? 429 : 502).json({
          error:
            response.status === 429
              ? "GIF request limit reached. Try again later."
              : "Could not load GIFs.",
        });
      }

      const result = await response.json();

      if (!result.result || !Array.isArray(result.data?.data)) {
        throw new Error("Unexpected GIF response.");
      }

      const items = result.data.data.flatMap((item) => {
        if (item.type !== "gif") return [];

        const image =
          item.file?.md?.gif ??
          item.file?.hd?.gif ??
          item.file?.sm?.gif ??
          item.file?.xs?.gif;

        const preview = item.file?.xs?.gif ?? image;

        if (!image?.url || !item.slug) return [];

        return [
          {
            slug: item.slug,
            title: item.title || "GIF",
            url: image.url,
            preview_url: preview.url,
            width: image.width,
            height: image.height,
          },
        ];
      });

      return res.json({
        items,
        has_next: result.data.has_next === true,
      });
    } catch (error) {
      console.error("Could not load GIFs:", error.name);

      return res.status(502).json({
        error: "Could not load GIFs. Try again.",
      });
    }
  });
}

export async function getGifBySlug(slug) {
  if (
    typeof slug !== "string" ||
    !slug.trim() ||
    slug.length > 300 ||
    slug.includes(",")
  ) {
    return null;
  }
  if (!key) {
    throw new Error("GIF service is not configured.");
  }

  const url = new URL(
    `https://api.klipy.com/api/v1/${encodeURIComponent(key)}/gifs/items`,
  );

  url.search = new URLSearchParams({
    slugs: slug,
  }).toString();

  const response = await fetch(url, {
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    throw new Error(
      response.status === 429
        ? "GIF request limit reached. Try again later."
        : "Could not verify the selected GIF.",
    );
  }

  const result = await response.json();

  if (!result.result || !Array.isArray(result.data?.data)) {
    throw new Error("Unexpected GIF response.");
  }

  if (result.data.data.length !== 1) return null;

  const item = result.data.data[0];

  if (
    item.type !== "gif" ||
    typeof item.slug !== "string" ||
    !item.slug.trim()
  ) {
    return null;
  }

  const image =
    item.file?.md?.gif ??
    item.file?.hd?.gif ??
    item.file?.sm?.gif ??
    item.file?.xs?.gif;

  if (!image?.url) return null;

  return {
    slug: item.slug,
    url: image.url,
  };
}
