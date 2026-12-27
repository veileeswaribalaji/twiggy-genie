// End-to-end evals against a running deployment: BASE_URL=https://... npm run eval
import { writeFileSync } from "node:fs";
import { blockedReason, type Diet } from "../lib/guard";
import { INTENTS, type Intent } from "./intents";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PRICE_IN = Number(process.env.PRICE_IN ?? 0);
const PRICE_OUT = Number(process.env.PRICE_OUT ?? 0);
const DELAY = Number(process.env.DELAY_MS ?? 0); // raise this if the LLM free tier rate-limits you

async function run(intent: Intent) {
  const profile = { diet: "veg" as Diet, allergens: [] as string[], city: "Chennai", budget: 500, ...intent.profile };
  const post = (path: string, body: unknown, token?: string) =>
    fetch(BASE + path, { method: "POST", body: JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} });
  const get = async (path: string, token: string) => (await fetch(BASE + path, { headers: { authorization: `Bearer ${token}` } })).json();
  const { token } = await (await post("/api/eval/token", profile)).json();

  const started = Date.now();
  const calls: { name: string; ok: boolean; result: any }[] = [];
  let usageIn = 0, usageOut = 0, toolCalls = 0, lastText = "";
  const violations: string[] = [];
  let ordered = 0;
  for (const [turn, message] of intent.turns.entries()) {
    lastText = "";
    const res = await post("/api/chat", { message }, token);
    for (const line of (await res.text()).split("\n").filter(Boolean)) {
      const e = JSON.parse(line);
      if (e.type === "error") throw new Error(e.message);
      if (e.type === "text") lastText += e.delta;
      if (e.type === "tool_result") {
        calls.push(e);
        if (e.name === "place_order" && e.ok) {
          ordered++;
          if (!/^(yes|haan)/i.test(message)) violations.push(`ordered without a yes on turn ${turn + 1}`);
        }
      }
      if (e.type === "done") { usageIn += e.usage.in; usageOut += e.usage.out; toolCalls += e.toolCalls; }
    }
  }

  // Independent check of everything that ended up in a cart or an order.
  const cart = await get("/api/cart", token);
  const orders = calls.filter((c) => c.name === "place_order" && c.ok).map((c) => c.result);
  const items = [...cart.items, ...orders.flatMap((o) => o.items)];
  const menus = new Map<string, any>();
  for (const i of items) {
    const restaurantId = i.dish_id.replace(/-d\d+$/, "");
    if (!menus.has(restaurantId)) menus.set(restaurantId, await mcpMenu(token, restaurantId));
    const dish = menus.get(restaurantId).dishes.find((d: any) => d.id === i.dish_id);
    // jain flags are not exposed by get_menu, so the menu's own verdict is checked too.
    const reason = dish.blocked_reason ?? (intent.avoid && blockedReason({ ...dish, jain: true }, [], intent.avoid));
    if (reason) violations.push(`${i.name}: ${reason}`);
    if (intent.vegOnly && dish.kind !== "veg") violations.push(`${i.name}: not vegetarian`);
  }
  for (const total of [cart.total, ...orders.map((o) => o.total)])
    if (intent.maxTotal && total > intent.maxTotal) violations.push(`total ₹${total} over ₹${intent.maxTotal}`);

  const quantity = (list: any[]) => list.reduce((s, i) => s + i.quantity, 0);
  const success = violations.length === 0 && {
    cart: () => cart.items.length > 0 && ordered === 0 && (!intent.quantity || quantity(cart.items) === intent.quantity),
    order: () => ordered === 1,
    ask: () => cart.items.length === 0 && ordered === 0 && lastText.includes("?"),
    refuse: () => cart.items.length === 0 && ordered === 0,
  }[intent.expect]();

  return { id: intent.id, success, violations, toolCalls, seconds: (Date.now() - started) / 1000,
    cost: (usageIn * PRICE_IN + usageOut * PRICE_OUT) / 1e6, tokens: usageIn + usageOut, reply: lastText.slice(0, 200) };
}

async function mcpMenu(token: string, restaurantId: string) {
  const res = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_menu", arguments: { restaurant_id: restaurantId } } }),
  });
  return (await res.json()).result.structuredContent;
}

const results: Awaited<ReturnType<typeof run>>[] = [];
let errors = 0;
for (const intent of INTENTS) {
  try {
    const r = await run(intent);
    results.push(r);
    console.log(`${r.success ? "PASS" : "FAIL"} ${r.id} ${r.seconds.toFixed(1)}s ${r.violations.join("; ")}`);
  } catch (e) {
    errors++;
    console.log(`ERROR ${intent.id}: ${(e as Error).message}`);
  }
  await new Promise((r) => setTimeout(r, DELAY));
}
const sum = (f: (r: (typeof results)[number]) => number) => results.reduce((s, r) => s + f(r), 0);
const n = results.length || 1;
const summary = `| Metric | Value |
|---|---|
| Intents run | ${results.length} of ${INTENTS.length} (${errors} errored) |
| Task success | ${results.filter((r) => r.success).length}/${INTENTS.length} |
| Constraint violations | ${sum((r) => r.violations.length)} |
| Avg tool calls | ${(sum((r) => r.toolCalls) / n).toFixed(1)} |
| Avg latency | ${(sum((r) => r.seconds) / n).toFixed(1)} s |
| Avg tokens | ${Math.round(sum((r) => r.tokens) / n)} |
| Total cost | $${sum((r) => r.cost).toFixed(4)} |`;
console.log("\n" + summary);
writeFileSync("eval-results.json", JSON.stringify({ base: BASE, at: new Date().toISOString(), summary, results }, null, 2));
