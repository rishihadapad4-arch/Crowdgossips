/** Most ids the API checks in one request. */
export const BATCH_SIZE = 500;

/**
 * Asks the server, in batches, which of these notes are still approved.
 * `gone` holds ids a successful reply left out; `approved` holds ids it listed.
 * Ids in a failed batch are in neither, so the caller leaves them as they are.
 */
export async function checkApproved(ids, fetcher = fetch) {
  const approved = new Set();
  const gone = new Set();
  let failed = 0;
  const batches = [];
  for (let i = 0; i < ids.length; i += BATCH_SIZE) batches.push(ids.slice(i, i + BATCH_SIZE));

  await Promise.all(
    batches.map(async (batch) => {
      try {
        const res = await fetcher(`/api/confessions?ids=${batch.join(",")}`, { cache: "no-store" });
        const body = res.ok ? await res.json() : null;
        if (!Array.isArray(body?.approved)) throw new Error("No answer");
        const listed = new Set(body.approved);
        for (const id of batch) (listed.has(id) ? approved : gone).add(id);
      } catch {
        failed += 1;
      }
    })
  );
  return { approved, gone, failed };
}
