// 生成 src/data/f1.json：pnpm sync / node scripts/sync.mjs [--out path] [--no-cache]
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fetchF1 } from "../plugins/f1-fetch.mjs";

const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
const out = resolve(outIdx >= 0 ? args[outIdx + 1] : "src/data/f1.json");
const cache = !args.includes("--no-cache");

const data = await fetchF1({ log: (m) => console.log(`[f1] ${m}`), cache, force: true });
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(data, null, 1)}\n`, "utf8");
console.log(`[f1] 写入 ${out}（${(JSON.stringify(data).length / 1024).toFixed(0)} KB）`);
