import { viewCart } from "@/lib/commerce";
import { withUser } from "@/lib/http";

export const GET = withUser(async (_req, user) => Response.json(await viewCart(user)));
