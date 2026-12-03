// Connects as the app role (from ./.env) and proves what it can and cannot do.
import pg from "pg";
import "dotenv/config";
for (const key of ["DATABASE_URL", "DATABASE_URL_SESSION"]) {
  if (!process.env[key]) continue;
  const c = new pg.Client({ connectionString: process.env[key], ssl: { rejectUnauthorized: false } });
  await c.connect();
  const who = (await c.query("select current_user, current_setting('search_path') sp")).rows[0];
  console.log(key, "->", who.current_user, "search_path:", who.sp, "| extract.request_logs rows:", (await c.query("select count(*) from extract.request_logs")).rows[0].count);
  const denied = [
    "select count(*) from rag.request_logs",
    "select count(*) from auth.users",
    "create table public.x(i int)",
    "create table extract.x(i int)",
    "update extract.request_logs set status = status where false",
    "delete from extract.request_logs where false",
  ];
  for (const sql of denied) {
    try { await c.query(sql); console.log("  UNEXPECTED success:", sql); }
    catch (e) { console.log("  denied as expected:", sql.slice(0, 48), "->", e.message.slice(0, 60)); }
  }
  await c.end();
}
