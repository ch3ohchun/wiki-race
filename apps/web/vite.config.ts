import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/**
 * The npm package directory a bundled module comes from (pnpm keeps real paths
 * like node_modules/.pnpm/…/node_modules/<name>/…), or null for our own code.
 */
function packageDirOf(moduleId: string): string | null {
  const path = moduleId.replace(/^\0/, "").split("?")[0] ?? "";
  const marker = "/node_modules/";
  const at = path.lastIndexOf(marker);
  if (at === -1) return null;
  const [first = "", second = ""] = path.slice(at + marker.length).split("/");
  const name = first.startsWith("@") ? `${first}/${second}` : first;
  const dir = path.slice(0, at + marker.length) + name;
  return existsSync(join(dir, "package.json")) ? dir : null;
}

/**
 * Ships third-party-licenses.txt with the site: the license of every npm package
 * bundled into the browser code, since MIT/BSD/ISC require their notices to
 * travel with copies. Linked from the home page.
 */
function thirdPartyLicenses(): Plugin {
  return {
    name: "wikirace-third-party-licenses",
    apply: "build",
    generateBundle(_options, bundle) {
      const notices = new Map<string, string>();
      for (const output of Object.values(bundle)) {
        if (output.type !== "chunk") continue;
        for (const id of output.moduleIds) {
          const dir = packageDirOf(id);
          if (dir === null || notices.has(dir)) continue;
          const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
            name?: string;
            version?: string;
            license?: unknown;
          };
          const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f));
          const text =
            file === undefined ? "(the package ships no license file)" : readFileSync(join(dir, file), "utf8").trim();
          const license = typeof pkg.license === "string" ? pkg.license : "see below";
          notices.set(dir, `${pkg.name ?? dir} ${pkg.version ?? ""} (${license})\n\n${text}`);
        }
      }
      const body = [...notices.values()].sort((a, b) => a.localeCompare(b)).join(`\n\n${"=".repeat(72)}\n\n`);
      this.emitFile({
        type: "asset",
        fileName: "third-party-licenses.txt",
        source: `Open-source software in the WikiRace web app\n\n${body}\n`,
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), thirdPartyLicenses()],
  test: {
    environment: "jsdom",
    globals: false,
    setupFiles: ["./src/test/setup.ts"],
  },
});
