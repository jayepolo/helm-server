import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { getDb } from "@/db/client";
import { authenticate, unauthorized } from "@/lib/auth";
import { buildMcpServer } from "@/mcp/server";

export const dynamic = "force-dynamic";

// The MCP endpoint (streamable HTTP, stateless, JSON responses). Any Claude
// Code session adds it with:
//   claude mcp add --transport http helm https://helm-api.pololabs.io/mcp \
//     --header "Authorization: Bearer <token>"
// Bearer tokens for now; OAuth for the claude.ai connector comes in AUTH-01.
async function handle(req: Request): Promise<Response> {
  const caller = authenticate(req);
  if (!caller) return unauthorized();

  const server = buildMcpServer(getDb(), caller.name);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    // JSON mode has produced the whole response by now.
    await server.close();
  }
}

export const POST = handle;

// Stateless: there is no server-to-client stream to open and no session to end.
export function GET() {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}

export const DELETE = GET;
