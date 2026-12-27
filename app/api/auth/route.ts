import { z } from "zod";
import { createUser, issueToken, login, profileSchema } from "@/lib/auth";
import { error, sessionCookie } from "@/lib/http";

const credentials = z.object({ email: z.string().email().max(200), password: z.string().min(8).max(72) });
const body = z.discriminatedUnion("action", [
  credentials.extend({ action: z.literal("login") }),
  credentials.extend({ action: z.literal("signup"), profile: profileSchema }),
]);

export async function POST(req: Request) {
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(400, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const data = parsed.data;
  let token: string | null;
  if (data.action === "signup") {
    const id = await createUser(data.email, data.password, data.profile);
    if (!id) return error(409, "That email is already registered");
    token = await issueToken(id);
  } else {
    token = await login(data.email, data.password);
    if (!token) return error(401, "Wrong email or password");
  }
  return Response.json({ token }, { headers: { "Set-Cookie": sessionCookie(token) } });
}

export async function DELETE() {
  return Response.json({ ok: true }, { headers: { "Set-Cookie": "twiggy=; Path=/; Max-Age=0" } });
}
