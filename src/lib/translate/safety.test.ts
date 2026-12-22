import { test } from "node:test";
import assert from "node:assert/strict";
import { routeTranslation, requiredStorage, tokenBudget } from "./safety.ts";
test("local mode fails closed without a model", () => {
  assert.throws(() => routeTranslation("local", false));
  assert.equal(routeTranslation("local", true), "offline");
});
test("online requires explicit mode regardless of downloaded model", () => {
  assert.equal(routeTranslation("online", false), "online");
  assert.equal(routeTranslation("auto", true), "offline");
});
test("mobile budgets bound output and account for model space", () => {
  assert.equal(tokenBudget("hi"), 24);
  assert.equal(tokenBudget("x".repeat(1000)), 128);
  assert.ok(requiredStorage("gemma") > requiredStorage("nllb"));
});
