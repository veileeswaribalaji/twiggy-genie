import { SEED_SQL, seed } from "./seed";

export type Query = <T = any>(sql: string, params?: unknown[]) => Promise<T[]>;

const g = globalThis as unknown as { twiggyDb?: Promise<Query> };

async function connect(): Promise<Query> {
  let query: Query;
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
    query = async (sql, params) => (await pool.query(sql, params as any[])).rows;
  } else {
    if (process.env.VERCEL) throw new Error("Set DATABASE_URL: serverless instances cannot share an in-memory database.");
    const { PGlite } = await import("@electric-sql/pglite");
    const lite = new PGlite();
    query = async (sql, params) => (await lite.query(sql, params as any[])).rows as any[];
  }
  for (const statement of SEED_SQL.split(";").map((s) => s.trim()).filter(Boolean)) await query(statement);
  await seed(query);
  return query;
}

export const q: Query = async (sql, params) => {
  g.twiggyDb ??= connect().catch((e) => {
    g.twiggyDb = undefined;
    throw e;
  });
  return (await g.twiggyDb)(sql, params);
};
