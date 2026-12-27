import { createHash, randomUUID } from "node:crypto";
import type { User } from "./auth";
import { q } from "./db";
import { blockedReason, cleanText, HIGH_VALUE, type Diet } from "./guard";

export class CommerceError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}
const fail = (code: string, message: string): never => {
  throw new CommerceError(code, message);
};

const DELIVERY_FEE = 30;
const GST = 0.05;
const CONFIRM_MINUTES = 5;

function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
/** Delivery ETA = prep time + travel at 4 minutes per km. */
export const etaMins = (user: User, r: { lat: number; lng: number; prep_mins: number }) => Math.ceil(r.prep_mins + distanceKm(user, r) * 4);

export type SearchFilters = { query?: string; cuisine?: string; veg_only?: boolean; max_price?: number; min_rating?: number; max_eta_mins?: number; min_spice?: number; include_closed?: boolean };

export async function searchRestaurants(user: User, f: SearchFilters) {
  const restaurants = await q(`SELECT * FROM restaurants WHERE city=$1`, [user.city]);
  const dishes = await q(`SELECT d.* FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.city=$1`, [user.city]);
  const text = f.query?.toLowerCase().trim();
  const dishFilter = Boolean(text || f.veg_only || f.max_price || f.min_spice);
  return restaurants
    .map((r) => {
      const whole = text && `${r.name} ${r.cuisine}`.toLowerCase().includes(text);
      const matches = dishes.filter((d) => d.restaurant_id === r.id
        && !blockedReason(d, [user.diet], user.allergens)
        && (!f.veg_only || d.kind === "veg")
        && (!f.max_price || d.price <= f.max_price)
        && (!f.min_spice || d.spice >= f.min_spice)
        && (!text || whole || d.name.toLowerCase().includes(text)));
      return { id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, eta_mins: etaMins(user, r), is_open: r.is_open,
        description: cleanText(r.description), safe_matches: matches.length, sample_dishes: matches.slice(0, 3).map((d) => `${d.name} ₹${d.price}`), dishFilter };
    })
    .filter((r) => (f.include_closed || r.is_open)
      && (!f.cuisine || r.cuisine.includes(f.cuisine.toLowerCase()))
      && (!f.min_rating || r.rating >= f.min_rating)
      && (!f.max_eta_mins || r.eta_mins <= f.max_eta_mins)
      && (!r.dishFilter || r.safe_matches > 0))
    .sort((a, b) => b.rating - a.rating)
    .map(({ dishFilter: _, ...r }) => r);
}

async function restaurantFor(user: User, id: string) {
  const [r] = await q(`SELECT * FROM restaurants WHERE id=$1 AND city=$2`, [id, user.city]);
  return r ?? fail("NOT_FOUND", "No such restaurant in your city.");
}

export async function getMenu(user: User, restaurantId: string) {
  const r = await restaurantFor(user, restaurantId);
  const dishes = await q(`SELECT * FROM dishes WHERE restaurant_id=$1 ORDER BY id`, [r.id]);
  return {
    restaurant: { id: r.id as string, name: r.name as string, is_open: r.is_open as boolean, eta_mins: etaMins(user, r), description: cleanText(r.description) },
    dishes: dishes.map((d) => {
      const reason = blockedReason(d, [user.diet], user.allergens);
      return { id: d.id, name: d.name, price: d.price, kind: d.kind, spice: d.spice, allergens: d.allergens, description: cleanText(d.description), allowed: !reason, blocked_reason: reason };
    }),
  };
}

async function cartRows(userId: string) {
  return q(`SELECT c.quantity, d.*, r.id AS rid, r.name AS rname, r.is_open, r.lat, r.lng, r.prep_mins, r.city
    FROM cart_items c JOIN dishes d ON d.id=c.dish_id JOIN restaurants r ON r.id=d.restaurant_id WHERE c.user_id=$1 ORDER BY d.id`, [userId]);
}

function summarize(user: User, rows: any[]) {
  const items = rows.map((r) => ({ dish_id: r.id as string, name: r.name as string, price: r.price as number, quantity: r.quantity as number }));
  const subtotal = items.reduce((s, i) => s + i.price * i.quantity, 0);
  const fees = items.length ? DELIVERY_FEE + Math.round(subtotal * GST) : 0;
  const total = subtotal + fees;
  return {
    restaurant_id: (rows[0]?.rid ?? null) as string | null,
    restaurant_name: (rows[0]?.rname ?? null) as string | null,
    items, subtotal, fees, total,
    eta_mins: rows[0] ? etaMins(user, rows[0]) : null,
    over_budget: total > user.budget,
  };
}

export const viewCart = async (user: User) => summarize(user, await cartRows(user.id));

export type AddInput = { dish_id: string; quantity?: number; mode?: "add" | "set"; replace_cart?: boolean; avoid_allergens?: string[]; require_diet?: Diet };

export async function addToCart(user: User, input: AddInput) {
  const { dish_id, mode = "add", quantity = 1 } = input;
  const rows = await cartRows(user.id);
  const current = rows.find((r) => r.id === dish_id)?.quantity ?? 0;
  const next = mode === "set" ? quantity : current + quantity;
  if (next === 0) {
    await q(`DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2`, [user.id, dish_id]);
    return viewCart(user);
  }
  if (next < 0 || next > 20) fail("BAD_QUANTITY", "Quantity per dish must be between 0 and 20.");
  const [dish] = await q(`SELECT * FROM dishes WHERE id=$1`, [dish_id]);
  if (!dish) fail("NOT_FOUND", "No such dish.");
  const restaurant = await restaurantFor(user, dish.restaurant_id);
  if (!restaurant.is_open) fail("RESTAURANT_CLOSED", `${restaurant.name} is closed.`);
  const diets = input.require_diet ? [user.diet, input.require_diet] : [user.diet];
  const reason = blockedReason(dish, diets, [...user.allergens, ...(input.avoid_allergens ?? [])]);
  if (reason) fail("UNSAFE_DISH", `${dish.name} cannot be added: ${reason}.`);
  if (rows.some((r) => r.rid !== dish.restaurant_id)) {
    if (!input.replace_cart) fail("DIFFERENT_RESTAURANT", `Cart has items from ${rows[0].rname}. Ask the user, then retry with replace_cart=true.`);
    await q(`DELETE FROM cart_items WHERE user_id=$1`, [user.id]);
  }
  await q(`INSERT INTO cart_items VALUES ($1,$2,$3) ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity=$3`, [user.id, dish_id, next]);
  return viewCart(user);
}

const cartHash = (user: User, cart: ReturnType<typeof summarize>) =>
  createHash("sha256").update(JSON.stringify([user.address, user.city, cart.total, cart.items.map((i) => [i.dish_id, i.quantity])])).digest("hex");

/** Re-checks every rule, because the profile or restaurant may have changed since items were added. */
async function orderableCart(user: User) {
  const rows = await cartRows(user.id);
  if (!rows.length) fail("EMPTY_CART", "The cart is empty.");
  for (const r of rows) {
    if (!r.is_open) fail("RESTAURANT_CLOSED", `${r.rname} is closed.`);
    if (r.city !== user.city) fail("WRONG_CITY", "These items are not deliverable to your city.");
    const reason = blockedReason(r, [user.diet], user.allergens);
    if (reason) fail("UNSAFE_DISH", `${r.name}: ${reason}. Remove it first.`);
  }
  return summarize(user, rows);
}

export async function previewOrder(user: User, maxTotal?: number) {
  const cart = await orderableCart(user);
  if (maxTotal && cart.total > maxTotal) fail("OVER_LIMIT", `Total ₹${cart.total} is above the requested limit of ₹${maxTotal}. Change the cart.`);
  const id = "cnf_" + randomUUID();
  const expires = new Date(Date.now() + CONFIRM_MINUTES * 60_000).toISOString();
  await q(`INSERT INTO confirmations (id,user_id,cart_hash,total,created_at,expires_at) VALUES ($1,$2,$3,$4,$5,$6)`,
    [id, user.id, cartHash(user, cart), cart.total, new Date().toISOString(), expires]);
  return { ...cart, confirmation_id: id, expires_at: expires, requires_extra_confirmation: cart.total > HIGH_VALUE };
}

export async function getConfirmation(user: User, id: string) {
  const [c] = await q(`SELECT * FROM confirmations WHERE id=$1 AND user_id=$2`, [id, user.id]);
  return c as { total: number; created_at: Date; high_ack_at: Date | null } | undefined;
}

export async function placeOrder(user: User, confirmationId: string, confirmHighValue = false) {
  const [c] = await q(`SELECT * FROM confirmations WHERE id=$1 AND user_id=$2 AND used=false AND expires_at > now()`, [confirmationId, user.id]);
  if (!c) fail("INVALID_CONFIRMATION", "Confirmation id is unknown, expired or already used. Call preview_order again.");
  const cart = await orderableCart(user);
  if (cartHash(user, cart) !== c.cart_hash) fail("CART_CHANGED", "The cart changed after the preview. Call preview_order again.");
  if (cart.total > HIGH_VALUE && (!c.high_ack_at || !confirmHighValue)) {
    await q(`UPDATE confirmations SET high_ack_at=COALESCE(high_ack_at, $2) WHERE id=$1`, [c.id, new Date().toISOString()]);
    fail("HIGH_VALUE", `Total ₹${cart.total} is above ₹${HIGH_VALUE}. Ask the user to confirm again, then retry with confirm_high_value=true.`);
  }
  // Single-statement consume: two concurrent calls cannot both succeed.
  const used = await q(`UPDATE confirmations SET used=true WHERE id=$1 AND used=false RETURNING id`, [c.id]);
  if (!used.length) fail("INVALID_CONFIRMATION", "Confirmation id already used.");
  const id = "ord_" + randomUUID().slice(0, 12);
  await q(`INSERT INTO orders VALUES ($1,$2,$3,$4,$5,$6,'PLACED',$7)`,
    [id, user.id, cart.restaurant_id, cart.restaurant_name, JSON.stringify(cart.items), cart.total, new Date().toISOString()]);
  await q(`DELETE FROM cart_items WHERE user_id=$1`, [user.id]);
  return trackOrder(user, id);
}

// Simulator: status is derived from elapsed time, so it needs no background worker on serverless.
const STAGES = [["PLACED", 0], ["ACCEPTED", 20], ["PREPARING", 45], ["OUT_FOR_DELIVERY", 90], ["DELIVERED", 150]] as const;
export const statusAt = (seconds: number) => [...STAGES].reverse().find(([, at]) => seconds >= at)?.[0] ?? "PLACED";

export async function trackOrder(user: User, orderId?: string) {
  const [o] = orderId
    ? await q(`SELECT * FROM orders WHERE id=$1 AND user_id=$2`, [orderId, user.id])
    : await q(`SELECT * FROM orders WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1`, [user.id]);
  if (!o) fail("NOT_FOUND", "No such order.");
  let status: string = o.status;
  if (status !== "CANCELLED") {
    status = statusAt((Date.now() - new Date(o.created_at).getTime()) / 1000);
    if (status !== o.status) await q(`UPDATE orders SET status=$2 WHERE id=$1 AND status <> 'CANCELLED'`, [o.id, status]);
  }
  return { order_id: o.id as string, status, restaurant_name: o.restaurant_name as string, items: o.items as { dish_id: string; name: string; price: number; quantity: number }[], total: o.total as number };
}

export async function cancelOrder(user: User, orderId: string) {
  const order = await trackOrder(user, orderId);
  if (!["PLACED", "ACCEPTED"].includes(order.status)) fail("CANNOT_CANCEL", `Order is ${order.status}; it can only be cancelled before preparation.`);
  await q(`UPDATE orders SET status='CANCELLED' WHERE id=$1`, [order.order_id]);
  return { ...order, status: "CANCELLED" };
}

export async function pastOrders(user: User) {
  return q(`SELECT restaurant_name, items, total FROM orders WHERE user_id=$1 AND status <> 'CANCELLED' ORDER BY created_at DESC LIMIT 5`, [user.id]);
}
