import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import ts from "typescript";
async function dataModule(name) {
  const source = readFileSync(new URL("../src/data/" + name + ".ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));
}
const { categories, renderPhrase, polish } = await dataModule("phrases");
const { sayLine } = await dataModule("words");
const { audioMap } = await dataModule("audio-map");
const entries = categories.flatMap((category) => category.phrases);
test("all 165 phrase entries render Thai and Polish pronunciation for both speakers", () => {
  assert.equal(entries.length, 165);
  for (const phrase of entries) {
    for (const speaker of ["m", "f"]) {
      const tag = phrase.id + ":" + speaker;
      const thai = renderPhrase(phrase, speaker).thai;
      assert.ok(/[\u0e00-\u0e7f]/u.test(thai), tag + " missing Thai");
      assert.ok(polish(phrase, speaker).trim(), tag + " missing meaning");
      assert.ok(sayLine(phrase, speaker).trim(), tag + " missing Polish pronunciation");
      assert.doesNotMatch(thai, /\{[^}]*\}/, tag + " unresolved Thai marker");
      assert.doesNotMatch(
        sayLine(phrase, speaker),
        /\{[^}]*\}/,
        tag + " unresolved pronunciation marker",
      );
    }
  }
});
test("every full phrase in both speaker forms has a recording present on disk", () => {
  const missing = [];
  for (const phrase of entries)
    for (const speaker of ["m", "f"]) {
      const thai = renderPhrase(phrase, speaker).thai;
      const file = audioMap[thai];
      if (!file || !existsSync(new URL("../public/audio/" + file, import.meta.url)))
        missing.push({ id: phrase.id, speaker, thai, file: file ?? null });
    }
  assert.deepEqual(missing, [], "Missing full-line recordings: " + JSON.stringify(missing));
});
test("all audio map references resolve to nonempty files", () => {
  for (const [thai, file] of Object.entries(audioMap)) {
    assert.match(file, /^[\w.-]+\.mp3$/);
    const path = new URL("../public/audio/" + file, import.meta.url);
    assert.ok(existsSync(path), thai + ": " + file);
    assert.ok(readFileSync(path).length > 0, file + " empty");
  }
  console.log(
    `Audited ${entries.length} entries, ${entries.length * 2} speaker forms and ${Object.keys(audioMap).length} audio map references.`,
  );
});
