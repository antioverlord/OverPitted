// 免安装打包：把 electron 运行时 + 打好的前端装进 release/OverPitted，重命名成 OverPitted.exe。
// 不依赖 electron-builder 的在线工具链，跑完就能双击。
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { brandExecutable } from "./set-app-icon.mjs";

const root = resolve(".");
const out = join(root, "release", "OverPitted");
const app = join(out, "resources", "app");
const electronDist = join(root, "node_modules", "electron", "dist");
const iconPath = join(root, "public", "branding", "overpitted-icon.ico");
const metadata = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const log = (m) => console.log(`[pack] ${m}`);

if (!existsSync(join(root, "dist", "index.html"))) {
  log("先 pnpm build，dist/ 里没有 index.html");
  process.exit(1);
}
if (!existsSync(join(electronDist, "electron.exe"))) {
  log("找不到 node_modules/electron/dist，先跑 pnpm install 并确保 electron 二进制已下载");
  process.exit(1);
}
if (!existsSync(iconPath) || !existsSync(join(root, "dist", "branding", "overpitted-icon.png"))) {
  log("缺少 OverPitted 品牌图标，请生成 public/branding 图标并重新 build 后再打包");
  process.exit(1);
}

// 1) 主进程打成单文件（cheerio 等依赖一起塞进去，免得带 node_modules）
rmSync(out, { recursive: true, force: true });
mkdirSync(app, { recursive: true });
await build({
  entryPoints: [join(root, "electron", "main.mjs")],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  outfile: join(app, "main.cjs"),
  legalComments: "none",
});
log("主进程已打包");
cpSync(join(root, "electron", "preload.cjs"), join(app, "preload.cjs"));

// 2) 前端产物
cpSync(join(root, "dist"), join(app, "dist"), { recursive: true });
writeFileSync(
  join(app, "package.json"),
  JSON.stringify({ name: metadata.name, productName: "OverPitted", version: metadata.version, main: "main.cjs" }, null, 2),
);
log("前端产物已复制");

// 3) electron 运行时
cpSync(electronDist, out, { recursive: true });
rmSync(join(out, "resources", "default_app.asar"), { force: true });
renameSync(join(out, "electron.exe"), join(out, "OverPitted.exe"));
const branding = brandExecutable({
  sourceExecutable: join(electronDist, "electron.exe"),
  targetExecutable: join(out, "OverPitted.exe"),
  iconPath,
  version: metadata.version,
});
log(`程序图标与版本已验证：${branding.iconSizes.join(" / ")} px · ${branding.version}`);
log("运行时已就位");

// 4) 只留中英语言包，顺手去掉 Chromium 的许可证大文件
const locales = join(out, "locales");
if (existsSync(locales)) {
  for (const f of readdirSync(locales)) {
    if (!["zh-CN.pak", "en-US.pak"].includes(f)) rmSync(join(locales, f), { force: true });
  }
}
rmSync(join(out, "LICENSES.chromium.html"), { force: true });
log("已精简语言包");

log(`完成：${join(out, "OverPitted.exe")}`);
