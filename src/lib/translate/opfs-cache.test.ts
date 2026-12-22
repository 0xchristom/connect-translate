import { test } from "node:test";
import assert from "node:assert/strict";
import { opfsCache, persistenceError, resetPersistenceError } from "./opfs-cache.ts";
test("OPFS failure remains visible even when caller swallows cache error", async () => {
  resetPersistenceError();
  const prior = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      storage: {
        getDirectory: async () => {
          throw new Error("quota");
        },
      },
    },
  });
  try {
    await opfsCache.put("https://huggingface.co/model/file", new Response("x")).catch(() => {});
    assert.match(persistenceError ?? "", /tylko w tej sesji/);
    resetPersistenceError();
    assert.equal(persistenceError, null);
  } finally {
    if (prior) Object.defineProperty(globalThis, "navigator", prior);
  }
});
