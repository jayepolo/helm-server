import { env } from "@/lib/env";
import { getJson } from "./http";

// MAIL-01: unread count and up to 10 unread inbox threads: sender, subject,
// date and thread id only, never the body. Uses taxbot's Google OAuth client
// and Jay's gmail.readonly refresh token, both from Infisical.

let cached: { token: string; expires: number } | undefined;

async function accessToken(): Promise<string> {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;
  const { GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN } = env();
  if (!GMAIL_CLIENT_ID || !GMAIL_CLIENT_SECRET || !GMAIL_REFRESH_TOKEN) throw new NotConfigured();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: GMAIL_CLIENT_ID,
      client_secret: GMAIL_CLIENT_SECRET,
      refresh_token: GMAIL_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    // Google's error code ("invalid_grant" and so on) is safe to show; the
    // request body, which holds the secrets, is never echoed.
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(`Google refused the Gmail token (${body.error ?? res.status})`);
  }
  const body = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: body.access_token, expires: Date.now() + body.expires_in * 1000 };
  return cached.token;
}

// A collector whose credentials aren't set: the panel says "not configured".
export class NotConfigured extends Error {
  constructor(message = "Gmail is not configured (GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN)") {
    super(message);
  }
}

type Header = { name: string; value: string };

export function senderName(from: string): string {
  const m = /^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/.exec(from);
  return (m?.[1] || from).trim();
}

export async function collectMail() {
  const token = await accessToken();
  const auth = { authorization: `Bearer ${token}` };
  const base = "https://gmail.googleapis.com/gmail/v1/users/me";
  const inbox = await getJson<{ threadsUnread?: number; messagesUnread?: number }>(`${base}/labels/INBOX`, { headers: auth });
  const list = await getJson<{ threads?: { id: string }[] }>(`${base}/threads?q=${encodeURIComponent("in:inbox is:unread")}&maxResults=10`, {
    headers: auth,
  });
  const threads = await Promise.all(
    (list.threads ?? []).map(async ({ id }) => {
      const t = await getJson<{ messages?: { internalDate?: string; payload?: { headers?: Header[] } }[] }>(
        `${base}/threads/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`,
        { headers: auth },
      );
      const last = t.messages?.at(-1);
      const h = (name: string) => last?.payload?.headers?.find((x) => x.name.toLowerCase() === name)?.value ?? "";
      return {
        id,
        from: senderName(h("from")).slice(0, 80),
        subject: (h("subject") || "(no subject)").slice(0, 140),
        at: last?.internalDate ? new Date(Number(last.internalDate)).toISOString() : null,
        count: t.messages?.length ?? 1,
      };
    }),
  );
  return { unread_threads: inbox.threadsUnread ?? 0, unread_messages: inbox.messagesUnread ?? 0, threads };
}
