import { userFromRequest, type User } from "./auth";

export const sessionCookie = (token: string) =>
  `twiggy=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;

export const error = (status: number, message: string) => Response.json({ error: message }, { status });

export function withUser(handler: (req: Request, user: User) => Promise<Response>) {
  return async (req: Request) => {
    const user = await userFromRequest(req);
    return user ? handler(req, user) : error(401, "Not logged in");
  };
}
