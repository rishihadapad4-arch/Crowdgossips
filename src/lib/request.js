import { createHash } from "node:crypto";
import { headers } from "next/headers";

export const sha256 = (value) => createHash("sha256").update(value).digest("hex");

/** Salted one-way hash of the client IP. Vercel sets these headers itself. */
export async function clientHash() {
  const head = await headers();
  const ip = head.get("x-real-ip") || head.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  return sha256(`${process.env.IP_SALT ?? "tins"}:${ip}`);
}
