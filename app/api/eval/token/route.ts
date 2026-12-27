// Required by the brief's test contract: creates a fresh, isolated user.
import { randomUUID } from "node:crypto";
import { createUser, issueToken, profileSchema } from "@/lib/auth";
import { error } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const parsed = profileSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(400, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const id = await createUser(`eval-${randomUUID()}@twiggy.test`, randomUUID(), parsed.data);
  return Response.json({ token: await issueToken(id!) });
}
