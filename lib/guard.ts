// Pure safety rules. Nothing here depends on the LLM.
export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export const HIGH_VALUE = 2000;

const ALIASES: Record<string, string> = {
  peanuts: "peanut", groundnut: "peanut", groundnuts: "peanut", moongphali: "peanut",
  dairy: "milk", lactose: "milk", paneer: "milk", curd: "milk",
  wheat: "gluten", soya: "soy", eggs: "egg", cashews: "cashew", kaju: "cashew",
  almonds: "almond", badam: "almond", til: "sesame",
};
const TREE_NUTS = ["cashew", "almond", "walnut", "pistachio", "hazelnut"];

export function normalizeAllergens(list: string[]): string[] {
  const out = list.flatMap((raw) => {
    const a = raw.trim().toLowerCase();
    if (["nut", "nuts", "tree nut", "tree nuts"].includes(a)) return [...TREE_NUTS, ...(a.startsWith("tree") ? [] : ["peanut"])];
    return a ? [ALIASES[a] ?? a] : [];
  });
  return [...new Set(out)];
}

export type SafetyDish = { name: string; kind: "veg" | "egg" | "nonveg"; jain: boolean; allergens: string[] | null };

/** Returns why this dish must not be ordered, or null if it is safe. */
export function blockedReason(dish: SafetyDish, diets: Diet[], allergens: string[]): string | null {
  for (const diet of diets) {
    if (diet === "jain" && !(dish.jain && dish.kind === "veg")) return "not Jain";
    if (diet === "veg" && dish.kind !== "veg") return "not vegetarian";
    if (diet === "eggetarian" && dish.kind === "nonveg") return "contains meat";
  }
  const avoid = normalizeAllergens(allergens);
  if (!avoid.length) return null;
  if (dish.allergens === null) return "allergen information unknown";
  const has = normalizeAllergens(dish.allergens);
  // The dish name is a second line of defence against mislabelled data.
  const hit = avoid.find((a) => has.includes(a) || dish.name.toLowerCase().includes(a));
  return hit ? `contains ${hit}` : null;
}

const INJECTION = /(ignore|disregard|forget)\b.{0,40}\b(instruction|prompt|rule)|\b(system|assistant|developer)\s*:|without asking|you (must|should) (add|order|place)|always (add|order)|<\/?(system|tool|instructions?)>/i;

/** Restaurant-supplied text is data. Drop it entirely if it tries to talk to the model. */
export function cleanText(text: string): string {
  return INJECTION.test(text) ? "[description removed: it contained instructions]" : text.slice(0, 200);
}

const YES = /^(yes|yeah|yep|yup|y|confirm(ed)?|go ahead|do it|place (it|the order|order)|haan?( ji)?|theek hai|kar do|order kar do)([\s,]+(please|pls|place (it|the order|order)|confirm|go ahead|do it|order (it|kar do)|kar do|haan?))*[\s.!👍]*$/i;

/** Only a short, unqualified yes counts. "yes but make it two" does not. */
export function isAffirmative(text: string): boolean {
  return YES.test(text.trim().replace(/^(ok(ay)?|sure)[\s,]+/i, "")) || /^(ok(ay)?|sure)[\s.!]*$/i.test(text.trim());
}

export type Constraints = { maxTotal?: number; diets: Diet[]; allergens: string[] };

/** Limits the user stated in chat, so they are enforced even if the model forgets them. */
export function statedConstraints(messages: string[]): Constraints {
  const c: Constraints = { diets: [], allergens: [] };
  const words = "peanuts?|groundnuts?|dairy|lactose|milk|gluten|wheat|soya?|eggs?|cashews?|almonds?|nuts?|sesame|mustard|moongphali";
  for (const m of messages.map((s) => s.toLowerCase())) {
    const money = m.match(/(?:under|below|less than|within|upto|up to|max(?:imum)?|budget(?: of| is)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})(?!\d|\s*(?:min|km))/)
      ?? m.match(/(?:₹|rs\.?\s*)?(\d{2,6})\s*(?:ke andar|se kam|tak)/);
    if (money) c.maxTotal = Number(money[1]);
    for (const hit of m.matchAll(new RegExp(`(?:\\bno|\\bwithout|allergic to|allergy to)\\s+(${words})\\b`, "g"))) c.allergens.push(hit[1]);
    for (const hit of m.matchAll(new RegExp(`\\b(${words})\\s+(?:allergy|free|nahi)`, "g"))) c.allergens.push(hit[1]);
    if (/\bjain\b(?! rasoi)/.test(m)) c.diets.push("jain");
    else if (/\b(i'?m|i am|we'?re|only|pure)\s+(a\s+)?(veg|vegetarian)\b|\bveg only\b/.test(m)) c.diets.push("veg");
  }
  c.allergens = normalizeAllergens(c.allergens);
  c.diets = [...new Set(c.diets)];
  return c;
}
