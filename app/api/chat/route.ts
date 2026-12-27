import { z } from "zod";
import { runAgent, type AgentEvent } from "@/lib/agent";
import { q } from "@/lib/db";
import { error, withUser } from "@/lib/http";

export const maxDuration = 60;

/** Streams one JSON event per line. */
export const POST = withUser(async (req, user) => {
  const body = z.object({ message: z.string().trim().min(1).max(1000) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return error(400, "message is required");
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (e: AgentEvent) => controller.enqueue(new TextEncoder().encode(JSON.stringify(e) + "\n"));
      try {
        await runAgent(user, body.data.message, emit);
      } catch (e) {
        console.error(e);
        emit({ type: "error", message: (e as Error).message });
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-cache" } });
});

/** Start a new conversation. */
export const DELETE = withUser(async (_req, user) => {
  await q(`DELETE FROM chats WHERE user_id=$1`, [user.id]);
  return Response.json({ ok: true });
});
