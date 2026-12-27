import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { q } from "./db";
import { DIETS, normalizeAllergens, type Diet } from "./guard";
import { CITIES } from "./seed";

export type User = { id: string; email: string; address: string; city: string; lat: number; lng: number; diet: Diet; allergens: string[]; budget: number };

export const profileSchema = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.string().max(30)).max(20).default([]),
  city: z.string().transform((v, ctx) => {
    const name = /^bangalore$/i.test(v.trim()) ? "Bengaluru" : Object.keys(CITIES).find((c) => c.toLowerCase() === v.trim().toLowerCase());
    if (!name) ctx.addIssue({ code: "custom", message: `city must be one of ${Object.keys(CITIES).join(", ")}` });
    return name ?? v;
  }),
  budget: z.number().int().positive().max(100000),
  address: z.string().max(200).default(""),
});

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const COLUMNS = "u.id, u.email, u.address, u.city, u.lat, u.lng, u.diet, u.allergens, u.budget";

export async function createUser(email: string, password: string, profile: z.infer<typeof profileSchema>) {
  const id = randomUUID();
  const [lat, lng] = CITIES[profile.city];
  const rows = await q(
    `INSERT INTO users VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (email) DO NOTHING RETURNING id`,
    [id, email.toLowerCase(), await bcrypt.hash(password, 10), profile.address, profile.city, lat, lng, profile.diet,
      JSON.stringify(normalizeAllergens(profile.allergens)), profile.budget],
  );
  return rows.length ? id : null;
}

export async function updateProfile(userId: string, p: z.infer<typeof profileSchema>) {
  const [lat, lng] = CITIES[p.city];
  await q(`UPDATE users SET address=$2, city=$3, lat=$4, lng=$5, diet=$6, allergens=$7, budget=$8 WHERE id=$1`,
    [userId, p.address, p.city, lat, lng, p.diet, JSON.stringify(normalizeAllergens(p.allergens)), p.budget]);
  // A cart built for the old profile (or city) may no longer be safe.
  await q(`DELETE FROM cart_items WHERE user_id=$1`, [userId]);
}

export async function issueToken(userId: string) {
  const token = "twg_" + randomBytes(32).toString("base64url");
  await q(`INSERT INTO tokens VALUES ($1,$2, now() + interval '30 days')`, [hash(token), userId]);
  return token;
}

export async function login(email: string, password: string) {
  const [u] = await q(`SELECT id, password_hash FROM users WHERE email=$1`, [email.toLowerCase()]);
  return u && (await bcrypt.compare(password, u.password_hash)) ? issueToken(u.id) : null;
}

export async function userFromRequest(req: Request): Promise<User | null> {
  const bearer = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const cookie = req.headers.get("cookie")?.match(/(?:^|;\s*)twiggy=([^;]+)/)?.[1];
  const token = bearer ?? cookie;
  if (!token) return null;
  const [u] = await q<User>(`SELECT ${COLUMNS} FROM tokens t JOIN users u ON u.id=t.user_id WHERE t.hash=$1 AND t.expires_at > now()`, [hash(token)]);
  return u ?? null;
}
