import { profileSchema, updateProfile } from "@/lib/auth";
import { error, withUser } from "@/lib/http";

export const GET = withUser(async (_req, user) => Response.json(user));

export const PUT = withUser(async (req, user) => {
  const parsed = profileSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(400, parsed.error.issues.map((i) => i.message).join("; "));
  await updateProfile(user.id, parsed.data);
  return Response.json({ ok: true });
});
