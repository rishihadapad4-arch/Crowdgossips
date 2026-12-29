/* READ traffic only: simultaneous requests from one machine, not real visitors. BASE_URL=http://localhost:3000 node scripts/load-test.mjs 10000 */
import http from "node:http";

const base = process.env.BASE_URL ?? "http://localhost:3000";
if (!/\/\/(localhost|127\.0\.0\.1)/.test(base) && !process.env.ALLOW_REMOTE) {
  throw new Error("Set ALLOW_REMOTE=1 to load a remote server. Do not point this at production.");
}
const concurrency = Number(process.argv[2] ?? 100);
const agent = new http.Agent({ keepAlive: false });

function hit(path) {
  const started = performance.now();
  return new Promise((done) => {
    const req = http.get(new URL(path, base), { agent, timeout: 30_000 }, (res) => {
      res.resume();
      res.on("end", () => done({ ok: res.statusCode === 200, ms: performance.now() - started }));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", () => done({ ok: false, ms: performance.now() - started }));
  });
}

for (const path of ["/", "/read", "/api/confessions"]) {
  const started = performance.now();
  const all = await Promise.all(Array.from({ length: concurrency }, () => hit(path)));
  const seconds = (performance.now() - started) / 1000;
  const ms = all.map((r) => r.ms).sort((a, b) => a - b);
  const p = (q) => Math.round(ms[Math.floor((ms.length - 1) * q)]);
  console.log(`READ ${path} concurrency=${concurrency} errors=${all.filter((r) => !r.ok).length} rps=${Math.round(concurrency / seconds)} p50=${p(0.5)}ms p95=${p(0.95)}ms p99=${p(0.99)}ms`);
  if (concurrency <= 100 && all.some((r) => !r.ok)) process.exitCode = 1;
}
