import { chromium } from "playwright";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext();
const page = await context.newPage();
await page.goto("http://localhost:8766/offline.html");
await page.getByRole("button", { name: "Zakupy", exact: true }).waitFor();
await page.evaluate(async () => {
  await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
});
await page.reload();
await page.evaluate(async () => {
  const reg = await navigator.serviceWorker.ready;
  const ch = new MessageChannel();
  await new Promise((resolve, reject) => {
    ch.port1.onmessage = ({ data }) => {
      if (data.done) resolve();
      if (data.error) reject(Error(data.error));
    };
    reg.active.postMessage({ type: "PREPARE" }, [ch.port2]);
  });
});
await context.setOffline(true);
await page.goto("http://localhost:8766/");
await page.getByRole("button", { name: "Zakupy", exact: true }).waitFor();
await page.getByRole("button", { name: "Zakupy", exact: true }).click();
await page.locator(".travel-phrase").first().click();
await page.locator(".travel-say").waitFor();
if (!(await page.locator(".travel-say").innerText()).trim()) throw Error("No Polish pronunciation");
console.log("PASS cold-start offline root and Polish pronunciation");
await browser.close();
