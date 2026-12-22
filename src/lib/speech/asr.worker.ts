/// <reference lib="webworker" />
/**
 * Whisper uruchamiany w całości na urządzeniu (transformers.js + ONNX Runtime Web).
 * Model pobiera się raz do OPFS (jak NLLB) — Cache Storage w Chrome nie radzi sobie
 * z dużymi plikami. Potem działa offline, nagrania nigdy nie opuszczają telefonu.
 */
import ortMjs from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import ortWasm from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import { opfsCache, persistenceError, resetPersistenceError } from "../translate/opfs-cache";
import {
  MODELS,
  asrThreadCount,
  modelMatchesLanguage,
  type AsrRequest,
  type AsrResponse,
} from "./asr-protocol";

type Transcriber = (
  audio: Float32Array,
  options: Record<string, unknown>,
) => Promise<{ text: string } | { text: string }[]>;

let transcriber: Transcriber | null = null;
let loading: Promise<Transcriber> | null = null;
let loadedModel = "";
let queue: Promise<void> = Promise.resolve();
const threads = asrThreadCount(
  self.crossOriginIsolated,
  typeof SharedArrayBuffer !== "undefined",
  navigator.hardwareConcurrency,
);

function post(message: AsrResponse) {
  self.postMessage(message);
}

async function load(model: string, allowDownload = false) {
  if (transcriber && loadedModel === model) return transcriber;
  if (loading && loadedModel === model) return loading;
  if (transcriber) {
    await (transcriber as Transcriber & { dispose?: () => Promise<void> }).dispose?.();
    transcriber = null;
  }
  loadedModel = model;
  loading = (async () => {
    resetPersistenceError();
    const { pipeline, env } = await import("@huggingface/transformers");
    env.allowLocalModels = false;
    // Wyłączamy Cache Storage — Chrome odmawia dużych plików. OPFS jest stabilniejszy.
    env.useBrowserCache = false;
    env.useCustomCache = true;
    env.customCache = opfsCache;
    // Hugging Face odpowiada 404 bez CORS na każde zapytanie z Refererem *.workers.dev,
    // więc na wdrożonej aplikacji żaden model się nie pobierał. Bez Referera przechodzi.
    env.fetch = (input, init) => {
      if (!allowDownload)
        throw new Error("Pliki modelu usunięto z pamięci. Pobierz model ponownie.");
      // Enforce the pin for auxiliary config/tokenizer requests as well as weights.
      const revision = MODELS.find((item) => item.id === model)!.revision;
      const url = new URL(String(input));
      if (url.hostname === "huggingface.co" && url.pathname.startsWith(`/${model}/resolve/`)) {
        url.pathname = url.pathname.replace(
          `/${model}/resolve/main/`,
          `/${model}/resolve/${revision}/`,
        );
      }
      return fetch(url.href, { ...init, referrerPolicy: "no-referrer" });
    };
    // Środowisko ONNX z własnego serwera, nie z CDN: ta sama wersja co biblioteka, działa
    // offline i nic nie wychodzi do obcych domen.
    if (env.backends.onnx.wasm) env.backends.onnx.wasm.wasmPaths = { mjs: ortMjs, wasm: ortWasm };
    post({ type: "stage", stage: "download" });

    // Heartbeat: jeśli progress_callback milczy (duże pliki, wolne CDN, albo blokada na sesji ONNX),
    // główny wątek nie myśli, że pobieranie stoi.
    const heartbeat = setInterval(() => {
      post({ type: "progress", loaded: 0, total: 0 }); // zerowy progress = żywy, ale bez danych
    }, 4000);

    try {
      // `progress_total` zna rozmiary wszystkich plików z góry, więc pasek nie cofa się, gdy
      // zaczyna się kolejny plik. Pojedyncze `progress` zostają na wypadek, gdyby go zabrakło.
      const files = new Map<string, { loaded: number; total: number }>();
      let hasTotal = false;
      let lastPost = 0;
      let initPosted = false;
      const report = (loaded: number, total: number) => {
        const now = performance.now();
        const finished = total > 0 && loaded >= total;
        // Tysiące zdarzeń na plik — wystarczy kilka na sekundę.
        if (!finished && now - lastPost < 150) return;
        lastPost = now;
        post({ type: "progress", loaded, total });
        if (finished && !initPosted) {
          initPosted = true;
          post({ type: "stage", stage: "init" });
        }
      };

      // Q8 WASM SIMD; dwa wątki tylko przy izolacji i co najmniej ośmiu rdzeniach.
      const device = "wasm";
      const dtype = "q8";
      if (env.backends.onnx.wasm) env.backends.onnx.wasm.numThreads = threads;
      const asr = await pipeline("automatic-speech-recognition", model, {
        revision: MODELS.find((item) => item.id === model)!.revision,
        device,
        dtype,
        progress_callback: (info: {
          status: string;
          file?: string;
          loaded?: number;
          total?: number;
        }) => {
          if (info.status === "progress_total") {
            hasTotal = true;
            report(info.loaded ?? 0, info.total ?? 0);
            return;
          }
          if (hasTotal || info.status !== "progress" || !info.file) return;
          files.set(info.file, { loaded: info.loaded ?? 0, total: info.total ?? 0 });
          let loaded = 0;
          let total = 0;
          for (const item of files.values()) {
            loaded += item.loaded;
            total += item.total;
          }
          report(loaded, total);
        },
      });
      if (!initPosted) post({ type: "stage", stage: "init" });
      transcriber = asr as unknown as Transcriber;
      return transcriber;
    } finally {
      clearInterval(heartbeat);
    }
  })();
  try {
    return await loading;
  } catch (error) {
    loading = null;
    transcriber = null;
    loadedModel = "";
    throw error;
  }
}

async function handle(message: AsrRequest) {
  try {
    if (!MODELS.some((model) => model.id === message.model))
      throw new Error("Nieznany model mowy.");
    if (message.type === "transcribe" && !modelMatchesLanguage(message.model, message.language))
      throw new Error("Model nie odpowiada językowi nagrania.");
    if (message.type === "transcribe" && (message.audio.length > 128000 || !message.audio.length))
      throw new Error("Limit nagrania: 8 sekund.");
    if (message.type === "load") {
      await load(message.model, message.allowDownload);
      post({
        type: "ready",
        backend: "wasm",
        threads,
        persistenceError: persistenceError ?? undefined,
      });
      return;
    }
    const asr = await load(message.model, message.allowDownload);
    const started = performance.now();
    const output = await asr(message.audio, {
      language: message.language,
      task: "transcribe",
      // Krótkie wypowiedzi: chunkowanie niepotrzebne, a mniej tokenów = szybciej.
      max_new_tokens: 48,
    });
    const text = (
      Array.isArray(output) ? output.map((item) => item.text).join(" ") : output.text
    ).trim();
    post({
      type: "result",
      id: message.id,
      text,
      backend: "wasm",
      threads,
      ms: Math.round(performance.now() - started),
    });
  } catch (error) {
    post({
      type: "error",
      id: message.type === "transcribe" ? message.id : undefined,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

// Serial requests keep a single heavy model alive and prevent overlapping inference.
self.onmessage = (event: MessageEvent<AsrRequest>) => {
  queue = queue.then(() => handle(event.data));
};
