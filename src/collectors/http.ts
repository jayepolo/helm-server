// Outside services each get a short timeout, so one slow source can't hold a
// collector run open. The User-Agent names the app only (NWS asks for one).
export const USER_AGENT = "helm-server/1.0 (+https://helm-api.pololabs.io)";

export async function getJson<T>(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "user-agent": USER_AGENT, accept: "application/json", ...init.headers },
    signal: AbortSignal.timeout(init.timeoutMs ?? 10_000),
  });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return (await res.json()) as T;
}
