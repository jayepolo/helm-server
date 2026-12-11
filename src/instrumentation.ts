// Next.js calls register() once per server start (Next 16 docs:
// file-conventions/instrumentation.md). The collectors run in the Node.js
// server only, and not during `next build`, tests or HELM_COLLECTORS=off.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.HELM_COLLECTORS === "off" || process.env.NODE_ENV === "test") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const [{ getDb }, { startCollectors }] = await Promise.all([import("@/db/client"), import("@/collectors/runner")]);
  startCollectors(getDb());
}
