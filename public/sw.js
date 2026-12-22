const CACHE = "powiedz-travel-v1";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
function allowed(url) {
  return (
    url.origin === self.location.origin &&
    !url.search &&
    (/^\/assets\/[\w./-]+\.(m?js|css|wasm)$/.test(url.pathname) ||
      /^\/audio\/[\w.-]+$/.test(url.pathname) ||
      /^\/runtime\/[\w.-]+\.(mjs|wasm\.gz)$/.test(url.pathname) ||
      url.pathname === "/offline.html")
  );
}
self.addEventListener("message", (event) => {
  const port = event.ports[0];
  if (!port) return;
  event.waitUntil(
    (async () => {
      try {
        if (event.data.type === "REMOVE") {
          await caches.delete(CACHE);
          port.postMessage({ done: true });
          return;
        }
        if (event.data.type === "STATUS") {
          const c = await caches.open(CACHE);
          port.postMessage({
            ready: !!(await c.match("/offline.html")),
            count: (await c.keys()).length,
          });
          return;
        }
        if (event.data.type !== "PREPARE") return;
        const manifest = await fetch("/travel-manifest.json", { cache: "no-store" }).then((r) => {
          if (!r.ok) throw Error("Brak manifestu wersji produkcyjnej.");
          return r.json();
        });
        const urls = [
          ...manifest.assets.filter((p) => p !== "/offline.html"),
          ...manifest.audio,
          "/offline.html",
        ];
        const cache = await caches.open(CACHE);
        let count = 0;
        for (const path of urls) {
          const url = new URL(path, self.location.origin);
          if (!allowed(url)) throw Error("Niedozwolony zasób pakietu");
          const response = await fetch(url, { credentials: "omit", cache: "reload" });
          if (!response.ok) throw Error("Nie udało się pobrać " + path);
          await cache.put(url, response);
          port.postMessage({ progress: ++count, total: urls.length });
        }
        port.postMessage({ done: true });
      } catch (error) {
        port.postMessage({ error: String(error) });
      }
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const req = event.request,
    url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (req.mode === "navigate" && url.pathname === "/" && !url.search) {
    event.respondWith(
      fetch(req).catch(async () => (await caches.match("/offline.html")) || Response.error()),
    );
    return;
  }
  if (allowed(url)) event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
});
