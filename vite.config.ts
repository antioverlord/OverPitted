import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { cardAssets } from "./plugins/card-assets.mjs";
import { themeStartup } from "./plugins/theme-startup.mjs";
import { f1Dev } from "./plugins/f1-dev.mjs";
import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// dev / preview 下由 plugins/f1-dev.mjs 提供 /f1/* 接口：站点探测与实时抓取。
export default defineConfig(({ mode }) => ({
  define: { __OVP_DESKTOP__: JSON.stringify(mode === "desktop"), __OVP_VERSION__: JSON.stringify(version) },
  plugins: [cardAssets(), themeStartup(), vue(), f1Dev(), {
    name: "verify-player-desktop-bundle",
    generateBundle(_options, bundle) {
      if (mode !== "desktop") return;
      const inputs = new Set<string>();
      for (const output of Object.values(bundle)) {
        if (output.type !== "chunk") continue;
        for (const [id, module] of Object.entries(output.modules)) {
          if (module.renderedLength && id.includes("node_modules/") && !id.startsWith("\0")) inputs.add(id.split("?")[0]);
        }
        if (Object.keys(output.modules).some(id => /\/src\/pages\/Admin[^/]*\.vue(?:\?|$)/i.test(id.replace(/\\/g, "/")))
          || /Admin(?:Page|Users|RedeemCodes|Cards|ImageInput)/.test(output.fileName)
          || /\/admin\/(?:rounds|users|redeem-codes|cards|media)|RACE CONTROL · ADMIN|后台管理/.test(output.code)) {
          this.error(`Player desktop output contains administration code: ${output.fileName}`);
        }
      }
      // 仅供玩家包汇总实际随包代码的许可，隐藏目录由发行白名单排除。
      this.emitFile({ type:"asset", fileName:".vite/desktop-inputs.json", source:JSON.stringify([...inputs]) });
    },
  }],
  clearScreen: false,
  server: {
    port: 5184,
    strictPort: false,
    // Pic 里的图片只影响 import.meta.glob 的结果，加图后重启 dev 即可；
    // 不监听它，免得 Windows 上复制大图时 EBUSY 把 watcher 弄崩。
    // 跳过构建产物、发布目录、docs/ 和临时目录，避免打包复制 DLL 时触发 EBUSY。
    watch: {
      ignored: ["**/Pic/**", "**/.cache/**", "**/docs/**", "**/dist/**", "**/dist-desktop/**", "**/dist-server/**", "**/release/**", "**/.*.tmpdir/**"],
      awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 50 },
    },
  },
  preview: { port: 5184, strictPort: false },
  build: {
    copyPublicDir: mode !== "server" && mode !== "desktop",
    target: "es2022",
    chunkSizeWarningLimit: 2000,
    outDir: mode === "desktop" ? "dist-desktop" : mode === "server" ? "dist-server" : "dist",
  },
}));
