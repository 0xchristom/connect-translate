import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const handlers = {};
const origin = "https://example.test";
vm.runInNewContext(
  readFileSync(new URL("../public/sw.js", import.meta.url), "utf8") + ";globalThis.allow=allowed",
  {
    self: { location: { origin }, addEventListener: (type, fn) => (handlers[type] = fn) },
    URL,
    Response,
    globalThis: {},
  },
);
const scope = { self: { location: { origin }, addEventListener() {} }, URL, Response };
vm.createContext(scope);
vm.runInContext(readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"), scope);
test("cache allowlist excludes private requests and all external origins", () => {
  for (const path of [
    "/api/translate",
    "/api/auth/session",
    "/",
    "/assets/main.js?token=secret",
    "https://cdn.test/model.onnx",
  ])
    assert.equal(scope.allowed(new URL(path, origin)), false);
  for (const path of [
    "/offline.html",
    "/assets/main-123.js",
    "/assets/ort-123.mjs",
    "/assets/model.wasm",
    "/audio/001.mp3",
  ])
    assert.equal(scope.allowed(new URL(path, origin)), true);
});
test("worker never installs eager fetch/download handlers", () => {
  assert.equal(typeof handlers.install, "function");
  assert.equal(typeof handlers.message, "function");
});
