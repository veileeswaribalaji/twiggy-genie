import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { userFromRequest } from "@/lib/auth";
import { createMcpServer } from "@/lib/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(req: Request) {
  // Cookies are deliberately ignored here: MCP accepts only bearer tokens.
  const headers = new Headers(req.headers);
  headers.delete("cookie");
  const user = await userFromRequest(new Request(req.url, { headers }));
  if (!user) return Response.json({ error: "Missing or invalid bearer token" }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });

  // Stateless: a fresh server per request works on serverless.
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await createMcpServer(user).connect(transport);
  return transport.handleRequest(req);
}

export { handle as GET, handle as POST, handle as DELETE };
