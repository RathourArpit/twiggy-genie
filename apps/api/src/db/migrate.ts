import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { closeDb, pool } from "./client.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveSchemaPath(): string {
  const localPath = path.resolve(__dirname, "schema.sql");
  if (fs.existsSync(localPath)) return localPath;
  const srcFallback = path.resolve(__dirname, "../../src/db/schema.sql");
  if (fs.existsSync(srcFallback)) return srcFallback;
  throw new Error(`schema.sql not found at ${localPath} or ${srcFallback}`);
}

export async function runMigrations(): Promise<void> {
  const sql = fs.readFileSync(resolveSchemaPath(), "utf-8");
  await pool.query(sql);
  console.log("[db] schema migrations applied");
}

const isMain =
  Boolean(process.argv[1]) &&
  (process.platform === "win32"
    ? path.resolve(process.argv[1]).toLowerCase() === path.resolve(fileURLToPath(import.meta.url)).toLowerCase()
    : path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url)));
if (isMain) {
  runMigrations()
    .then(() => closeDb())
    .catch(async (err) => {
      console.error("[db] migration failed:", err);
      await closeDb();
      process.exit(1);
    });
}
