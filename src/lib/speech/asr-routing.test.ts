import assert from "node:assert/strict";
import { test } from "node:test";
import { MODELS, modelForLanguage, asrThreadCount, modelMatchesLanguage } from "./asr-protocol.ts";

test("languages route to their dedicated model without Tiny", () => {
  assert.equal(modelForLanguage("th").id, "phagehunter/whisper-th-small-onnx");
  assert.equal(modelForLanguage("pl").id, "onnx-community/whisper-base");
  assert.equal(MODELS.length, 2);
  assert.ok(MODELS.every((model) => !model.id.includes("tiny")));
});

test("threads require isolation, shared memory and eight cores", () => {
  assert.equal(asrThreadCount(true, true, 8), 2);
  assert.equal(asrThreadCount(true, true, 16), 2);
  assert.equal(asrThreadCount(false, true, 8), 1);
  assert.equal(asrThreadCount(true, false, 8), 1);
  assert.equal(asrThreadCount(true, true, 7), 1);
  assert.equal(asrThreadCount(true, true, NaN), 1);
});
test("worker permits dedicated model languages and blocks mismatches", () => {
  const thai = modelForLanguage("th").id;
  const polish = modelForLanguage("pl").id;
  assert.ok(modelMatchesLanguage(thai, "thai"));
  assert.ok(modelMatchesLanguage(polish, "polish"));
  assert.equal(modelMatchesLanguage(thai, "polish"), false);
  assert.equal(modelMatchesLanguage(polish, "thai"), false);
  assert.equal(modelMatchesLanguage(thai, "th"), false);
  assert.equal(modelMatchesLanguage("unknown", "thai"), false);
});
