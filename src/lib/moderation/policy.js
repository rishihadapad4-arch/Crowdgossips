/** Deterministic checks and AI score thresholds. Pure, so it can be tested. */
const URL_RE = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|org|io|ly|co|xyz|top|ru|info|me|gg|link)\b/i;
const BAD_URL = /https?:\/\/(?:\d{1,3}(?:\.\d{1,3}){3}|[^\s/]*xn--|(?:bit\.ly|tinyurl\.com|goo\.gl|is\.gd|cutt\.ly)\b)/i;
const PAYLOAD = /<\s*(?:script|iframe|object|embed)\b|javascript:|data:text\/html|\bon(?:error|load)\s*=/i;
const EMAIL = /[\w.+-]+@[\w-]+\.[a-z]{2,}/i;
const PHONE = /(?:\+?\d[\s().-]?){9,}\d/;
const ADDRESS = /\b\d{1,5}\s+(?:\w+\s){1,3}(?:street|st|road|rd|avenue|ave|lane|drive)\b/i;
export const CRISIS = /\b(?:kill(?:ing)? myself|suicid\w*|end my life|want to die|self[- ]?harm\w*|hurt(?:ing)? myself)\b/i;

const out = (status, reason) => ({ status, reason });

/** Returns a verdict, or null when the rules alone cannot decide. */
export function localRules(text) {
  if (PAYLOAD.test(text)) return out("rejected", "malicious payload");
  if (BAD_URL.test(text)) return out("rejected", "suspicious link");
  if (/(.)\1{29,}/s.test(text) || /\b(\w+)(?:\s+\1\b){9,}/i.test(text)) return out("rejected", "spam: repetition");
  if (CRISIS.test(text)) return out("quarantined", "possible self-harm: review promptly");
  if (EMAIL.test(text) || PHONE.test(text) || ADDRESS.test(text)) return out("quarantined", "possible personal information");
  if (URL_RE.test(text)) return out("quarantined", "contains a link");
  return null;
}

const REJECT = {
  "sexual/minors": 0.3, "harassment/threatening": 0.7, "hate/threatening": 0.6,
  hate: 0.8, harassment: 0.85, sexual: 0.85, "illicit/violent": 0.8,
};

export function judge({ flagged, scores }) {
  // A response without scores must never count as safe.
  if (!scores || !Object.keys(REJECT).every((k) => typeof scores[k] === "number")) {
    throw new Error("Incomplete moderation response");
  }
  if (Object.entries(scores).some(([k, v]) => k.startsWith("self-harm") && v >= 0.2)) {
    return out("quarantined", "possible self-harm: review promptly");
  }
  const hit = Object.keys(REJECT).find((k) => scores[k] >= REJECT[k]);
  if (hit) return out("rejected", hit);
  if (flagged || scores["sexual/minors"] >= 0.05 || Object.values(scores).some((v) => v >= 0.35)) {
    return out("quarantined", "uncertain");
  }
  return out("approved", "clear");
}
