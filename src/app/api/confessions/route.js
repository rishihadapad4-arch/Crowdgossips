import { NextResponse } from "next/server";
import { approvedIds, getConfession, listConfessions } from "@/lib/confessions";

/**
 * A small public read API for the wall. Writing goes through the server action
 * in src/lib/actions.js, not through here.
 *
 * GET /api/confessions?limit=24&offset=0&search=regret
 * GET /api/confessions?ids=1,2,3   which of these are still approved
 */
export const dynamic = "force-dynamic";

/* Never cached: an unpublished or deleted note must stop being served at once. */
const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

export async function GET(request) {
  const params = request.nextUrl.searchParams;

  try {
    if (params.has("ids")) {
      return reply({ approved: await approvedIds(params.get("ids").split(",")) });
    }
    if (params.has("id")) {
      const note = await getConfession(params.get("id"));
      return note ? reply(note) : reply({ error: "Not found." }, 404);
    }
    const result = await listConfessions({
      limit: params.get("limit"),
      offset: params.get("offset"),
      search: params.get("search") ?? "",
    });

    return reply(result);
  } catch (error) {
    console.error("GET /api/confessions failed:", error);
    return reply({ error: "The wall is unreachable." }, 503);
  }
}
