import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";

/**
 * Restore the saved palette before startup markup can paint in dev and built clients.
 * @returns {import("vite").Plugin}
 */
export function themeStartup() {
  return {
    name: "restore-theme-before-paint",
    transformIndexHtml: {
      order: "pre",
      handler() {
        const result = buildSync({
          entryPoints: [fileURLToPath(new URL("../src/styles/theme-bootstrap.ts", import.meta.url))],
          bundle: true,
          write: false,
          format: "iife",
          minify: true,
          target: "es2022",
        });
        return [{
          tag: "script",
          attrs: { "data-theme-bootstrap": "" },
          children: result.outputFiles[0].text,
          injectTo: "head-prepend",
        }];
      },
    },
  };
}
