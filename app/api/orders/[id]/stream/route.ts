// Server-sent events: pushes order status changes until the order is finished.
import { userFromRequest } from "@/lib/auth";
import { CommerceError, trackOrder } from "@/lib/commerce";
import { error } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await userFromRequest(req);
  if (!user) return error(401, "Not logged in");
  const { id } = await params;
  try {
    await trackOrder(user, id);
  } catch (e) {
    if (e instanceof CommerceError) return error(404, e.message);
    throw e;
  }
  const stream = new ReadableStream({
    async start(controller) {
      let last = "";
      // Close before the function timeout; EventSource reconnects by itself.
      for (let i = 0; i < 25 && !req.signal.aborted; i++) {
        const { status } = await trackOrder(user, id);
        if (status !== last) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ order_id: id, status: (last = status) })}\n\n`));
        if (status === "DELIVERED" || status === "CANCELLED") break;
        await new Promise((r) => setTimeout(r, 2000));
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
}
