/**
 * The five feelings a confession can be pinned under.
 * Colours are deliberately desaturated — on the wall they only ever appear as a
 * hairline along the top edge of a note and a 5px dot beside the signature.
 */
export const MOODS = [
  { id: "confession", label: "✦ Confession", color: "#D7FF00" },
  { id: "tea", label: "☕ Spill the tea", color: "#D7FF00" },
  { id: "thought", label: "☁ Random thought", color: "#D7FF00" },
  { id: "opinion", label: "! Unpopular opinion", color: "#D7FF00" },
  { id: "unsent", label: "✉ Never sent", color: "#D7FF00" },
  { id: "story", label: "▤ Little story", color: "#D7FF00" },
];

export const DEFAULT_MOOD = "unspoken";

const BY_ID = new Map(MOODS.map((mood) => [mood.id, mood]));

export function moodOf(id) {
  return BY_ID.get(id) ?? { id: DEFAULT_MOOD, label: "▫ Note", color: "#BDBDBD" };
}

export function isMood(id) {
  return id === DEFAULT_MOOD || BY_ID.has(id);
}
