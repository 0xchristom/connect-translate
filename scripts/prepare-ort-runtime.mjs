import { mkdir, readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
const dir = new URL("../public/runtime/", import.meta.url);
const source = new URL("../node_modules/onnxruntime-web/dist/", import.meta.url);
await mkdir(dir, { recursive: true });
await writeFile(new URL("ort-webgpu.mjs", dir), await readFile(new URL("ort-wasm-simd-threaded.asyncify.mjs", source)));
await writeFile(new URL("ort-webgpu.wasm.gz", dir), gzipSync(await readFile(new URL("ort-wasm-simd-threaded.asyncify.wasm", source)), { level: 9 }));
