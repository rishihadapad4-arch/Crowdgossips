/** A provider is { name, classify(text) -> { flagged, scores } }. Swap it here. */
export function openaiProvider({ key, url = "https://api.openai.com/v1/moderations", timeoutMs = 8000 }) {
  return {
    name: "openai:omni-moderation-latest",
    async classify(text) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: "omni-moderation-latest", input: text }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const retryAfter = Number(res.headers.get("retry-after")) || null;
        throw Object.assign(new Error(`Moderation HTTP ${res.status}`), { status: res.status, retryAfter });
      }
      const result = (await res.json()).results?.[0];
      return { flagged: result?.flagged, scores: result?.category_scores };
    },
  };
}

/** null means "not configured": notes then stay unpublished. */
export function providerFromEnv(env = process.env) {
  return env.OPENAI_API_KEY ? openaiProvider({ key: env.OPENAI_API_KEY, url: env.OPENAI_BASE_URL || undefined }) : null;
}
