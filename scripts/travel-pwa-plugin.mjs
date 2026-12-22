import { readdirSync } from "node:fs";
import { resolve } from "node:path";
export function travelPwaPlugin() {
  let ref;
  return {
    name: "powiedz:offline",
    enforce: "pre",
    apply: "build",
    buildStart() {
      ref = this.emitFile({
        type: "chunk",
        id: resolve("src/offline-entry.tsx"),
        name: "offline-entry",
      });
    },
    generateBundle(_, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type === "chunk" && item.facadeModuleId?.endsWith("offline-entry.tsx"))
          item.isEntry = false;
      }
      const assets = Object.keys(bundle).filter((n) => /\.(m?js|css|wasm)$/.test(n));
      const audio = readdirSync("public/audio").map((n) => "/audio/" + n);
      const html =
        '<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Powiedz to offline</title>' +
        Object.keys(bundle)
          .filter((n) => n.endsWith(".css"))
          .map((n) => '<link rel="stylesheet" href="/' + n + '">')
          .join("") +
        '<body><div id="offline-root"></div><script type="module" src="/' +
        this.getFileName(ref) +
        '"></script></body></html>';
      this.emitFile({ type: "asset", fileName: "offline.html", source: html });
      this.emitFile({
        type: "asset",
        fileName: "travel-manifest.json",
        source: JSON.stringify({
          assets: [
            "/offline.html",
            ...readdirSync("public/runtime").map((n) => "/runtime/" + n),
            ...assets.map((n) => "/" + n),
          ],
          audio,
        }),
      });
    },
  };
}
