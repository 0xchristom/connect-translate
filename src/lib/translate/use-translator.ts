import { routeTranslation, requiredStorage } from "./safety";
import { useCallback, useEffect, useRef, useState } from "react";
import { removeModel } from "./opfs-cache";
import {
  GEMMA_MODEL,
  OFFLINE_MODEL,
  type Engine,
  type Lang,
  type TranslateRequest,
  type TranslateResponse,
} from "./protocol";

export type Translation = { text: string; via: "online" | "offline" };
export type OfflineState = "none" | "loading" | "ready" | "error";

const READY_KEY: Record<Engine, string> = {
  nllb: "powiedz-mt-ready",
  gemma: "powiedz-mt-ready-gemma",
};
const ENGINE_KEY = "powiedz-mt-engine";
const OFFLINE_KEY = "powiedz-mt-offline";
const ONLINE_TIMEOUT_MS = 6000;
const MODEL_ID: Record<Engine, string> = { nllb: OFFLINE_MODEL.id, gemma: GEMMA_MODEL.id };

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* prywatny tryb — trudno */
  }
}

/**
 * Google Translate bez klucza (ten sam punkt, którego używa wtyczka przeglądarki). Szybki
 * i dobry, ale wysyła tekst do Google — dlatego jest też tryb „tylko na telefonie”.
 */
async function translateOnline(text: string, from: Lang, to: Lang) {
  const response = await fetch(
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${from}&tl=${to}&dt=t`,
    {
      method: "POST",
      body: new URLSearchParams({ q: text }),
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(ONLINE_TIMEOUT_MS),
    },
  );
  if (!response.ok) throw new Error("HTTP " + response.status);
  const data = (await response.json()) as [[string, string][]];
  return data[0]
    .map((part) => part[0])
    .join("")
    .trim();
}

type Pending = { resolve: (text: string) => void; reject: (error: Error) => void };

export function useTranslator() {
  const [engine, setEngineState] = useState<Engine>("nllb");
  /** Który model offline był już raz w całości pobrany — leży w pamięci przeglądarki. */
  const [downloadedBy, setDownloadedBy] = useState<Record<Engine, boolean>>({
    nllb: false,
    gemma: false,
  });
  const [partialBy, setPartialBy] = useState<Record<Engine, boolean>>({
    nllb: false,
    gemma: false,
  });
  const [webgpu, setWebgpu] = useState(false);
  const [offlineOnly, setOfflineOnlyState] = useState(true);
  const [mode, setModeState] = useState<"local" | "online" | "auto">("local");
  const [offline, setOffline] = useState<OfflineState>("none");
  const [progress, setProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [offlineError, setOfflineError] = useState<string | null>(null);

  const worker = useRef<Worker | null>(null);
  const ready = useRef<Promise<void> | null>(null);
  const abort = useRef<((message: string) => void) | null>(null);
  const pending = useRef(new Map<number, Pending>());
  const nextId = useRef(1);
  const generation = useRef(0);
  const releasing = useRef(false);
  const cache = useRef(new Map<string, Translation>());
  const settings = useRef({
    engine: "nllb" as Engine,
    downloaded: false,
    offlineOnly: true,
    mode: "local" as "local" | "online" | "auto",
  });

  useEffect(() => {
    const saved: Engine = read(ENGINE_KEY) === "gemma" ? "gemma" : "nllb";
    const by = { nllb: read(READY_KEY.nllb) === "1", gemma: read(READY_KEY.gemma) === "1" };
    const only = true;
    setPartialBy({
      nllb: read("powiedz-mt-partial-nllb") === "1",
      gemma: read("powiedz-mt-partial-gemma") === "1",
    });
    setEngineState(saved);
    setDownloadedBy(by);
    setOfflineOnlyState(only);
    setWebgpu("gpu" in navigator);
    settings.current = { engine: saved, downloaded: by[saved], offlineOnly: only, mode: "local" };
    if (!read(ENGINE_KEY) && !by.nllb) {
      void (async () => {
        const gpu = (
          navigator as Navigator & {
            gpu?: { requestAdapter: () => Promise<{ limits: { maxBufferSize: number } } | null> };
          }
        ).gpu;
        const [adapter, estimate] = await Promise.all([
          gpu?.requestAdapter(),
          navigator.storage?.estimate?.(),
        ]);
        if (read(ENGINE_KEY) || settings.current.engine !== "nllb") return;
        if (
          adapter &&
          adapter.limits.maxBufferSize >= 536870912 &&
          estimate?.quota &&
          estimate.quota - (estimate.usage ?? 0) >= requiredStorage("gemma")
        ) {
          settings.current.engine = "gemma";
          settings.current.downloaded = by.gemma;
          setEngineState("gemma");
        }
      })().catch(() => {});
    }
    return () => worker.current?.terminate();
  }, []);

  const loadOffline = useCallback((allowDownload = false) => {
    if (ready.current) return ready.current;
    releasing.current = true;
    window.dispatchEvent(new Event("powiedz-release-models"));
    releasing.current = false;
    // Prośba, żeby przeglądarka nie wyrzuciła modelu przy braku miejsca.
    void navigator.storage?.persist?.().catch(() => false);
    const current = settings.current.engine;
    if (allowDownload) {
      write("powiedz-mt-partial-" + current, "1");
      setPartialBy((by) => ({ ...by, [current]: true }));
    }
    setOffline("loading");
    setOfflineError(null);
    setProgress(null);
    const created = new Worker(new URL("./translate.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.current = created;
    ready.current = new Promise<void>((resolve, reject) => {
      let timeout: ReturnType<typeof setTimeout>;
      const fail = (message: string) => {
        clearTimeout(timeout);
        if (worker.current !== created) return;
        created.terminate();
        if (worker.current === created) worker.current = null;
        ready.current = null;
        abort.current = null;
        if (message.includes("Pliki modelu") || message.includes("OPFS")) {
          write(READY_KEY[current], null);
          settings.current.downloaded = false;
          setDownloadedBy((by) => ({ ...by, [current]: false }));
        }
        setOffline("error");
        setOfflineError(message);
        const error = new Error(message);
        for (const item of pending.current.values()) item.reject(error);
        pending.current.clear();
        reject(error);
      };
      abort.current = fail;
      created.onerror = () => fail("Tłumacz offline przestał działać (może zabrakło pamięci).");
      created.onmessage = (event: MessageEvent<TranslateResponse>) => {
        const message = event.data;
        if (message.type === "progress") {
          setProgress({ loaded: message.loaded, total: message.total });
        } else if (message.type === "ready") {
          if (!message.persistenceError) {
            write("powiedz-mt-partial-" + current, null);
            setPartialBy((by) => ({ ...by, [current]: false }));
          }
          write(READY_KEY[current], message.persistenceError ? null : "1");
          if (message.persistenceError) setOfflineError(message.persistenceError);
          settings.current.downloaded = !message.persistenceError;
          setDownloadedBy((by) => ({ ...by, [current]: !message.persistenceError }));
          setOffline("ready");
          resolve();
        } else if (message.type === "result") {
          pending.current.get(message.id)?.resolve(message.text);
          pending.current.delete(message.id);
        } else if (message.id !== undefined) {
          pending.current.get(message.id)?.reject(new Error(message.message));
          pending.current.delete(message.id);
        } else {
          fail("Nie udało się uruchomić tłumacza offline. (" + message.message + ")");
        }
      };
      const resetTimeout = () => {
        clearTimeout(timeout);
        timeout = setTimeout(() => fail("Brak postępu przez 5 minut. Spróbuj NLLB."), 300000);
      };
      resetTimeout();
      created.addEventListener("message", (event: MessageEvent<TranslateResponse>) => {
        if (event.data.type === "progress") resetTimeout();
        if (event.data.type === "ready" || event.data.type === "error") clearTimeout(timeout);
      });
      created.postMessage({
        type: "load",
        engine: current,
        allowDownload,
      } satisfies TranslateRequest);
    });
    // Odrzucenie obsługuje ten, kto czeka na tłumaczenie; tu tylko, żeby nie było „unhandled”.
    ready.current.catch(() => {});
    return ready.current;
  }, []);

  const stopOffline = useCallback(() => {
    if (releasing.current) return;
    generation.current++;
    abort.current?.("Zmieniono model offline.");
    setOffline("none");
    setOfflineError(null);
    setProgress(null);
    cache.current.clear();
  }, []);

  useEffect(() => {
    const hide = () => {
      if (document.hidden) stopOffline();
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("powiedz-release-models", stopOffline);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("powiedz-release-models", stopOffline);
    };
  }, [stopOffline]);

  const translating = useRef(false);
  const translateOffline = useCallback(
    async (text: string, from: Lang, to: Lang) => {
      if (translating.current) throw new Error("Poczekaj na zakończenie tłumaczenia.");
      translating.current = true;
      try {
        await loadOffline();
        const id = nextId.current++;
        return await new Promise<string>((resolve, reject) => {
          const timer = setTimeout(() => stopOffline(), 90000);
          const done = resolve;
          resolve = (value) => {
            clearTimeout(timer);
            done(value);
          };
          const failed = reject;
          reject = (error) => {
            clearTimeout(timer);
            failed(error);
          };
          pending.current.set(id, { resolve, reject });
          worker.current?.postMessage({
            type: "translate",
            id,
            text,
            from,
            to,
          } satisfies TranslateRequest);
        });
      } finally {
        translating.current = false;
      }
    },
    [loadOffline, stopOffline],
  );

  const translate = useCallback(
    async (text: string, from: Lang, to: Lang): Promise<Translation> => {
      if (text.trim().length > 500) throw new Error("Skróć tekst do 500 znaków.");
      const version = generation.current;
      const key = from + to + "|" + text.trim();
      const hit = cache.current.get(key);
      if (hit) return hit;
      const { downloaded: hasModel } = settings.current;
      let result: Translation;
      if (
        settings.current.mode === "auto" &&
        !hasModel &&
        !ready.current &&
        !window.confirm("Brak modelu lokalnego. Wysłać ten tekst do Google w celu tłumaczenia?")
      )
        throw new Error("Anulowano wysyłanie tekstu.");
      if (routeTranslation(settings.current.mode, hasModel || !!ready.current) === "offline") {
        if (!hasModel && !ready.current)
          throw new Error("Tryb lokalny: najpierw pobierz model. Tekst nie został wysłany.");
        result = { text: await translateOffline(text, from, to), via: "offline" };
      } else {
        try {
          result = { text: await translateOnline(text, from, to), via: "online" };
        } catch {
          if (settings.current.mode === "online")
            throw new Error("Tłumaczenie online nie powiodło się.");
          if (!hasModel) {
            throw new Error("Brak internetu. Pobierz tłumacza offline, żeby tłumaczyć bez sieci.");
          }
          result = { text: await translateOffline(text, from, to), via: "offline" };
        }
      }
      if (generation.current !== version) throw new Error("Anulowano nieaktualne tłumaczenie.");
      cache.current.set(key, result);
      return result;
    },
    [translateOffline],
  );

  const setOfflineOnly = useCallback((value: boolean) => {
    settings.current.offlineOnly = value;
    settings.current.mode = value ? "local" : "auto";
    setModeState(settings.current.mode);
    setOfflineOnlyState(value);
    write(OFFLINE_KEY, value ? "1" : null);
    cache.current.clear();
  }, []);

  const setEngine = useCallback(
    (value: Engine) => {
      if (value === settings.current.engine) return;
      stopOffline();
      write(ENGINE_KEY, value);
      settings.current.engine = value;
      settings.current.downloaded = read(READY_KEY[value]) === "1";
      setEngineState(value);
    },
    [stopOffline],
  );

  /** Kasuje pobrany model wybranego silnika (TranslateGemma to ponad 3 GB). */
  const removeOffline = useCallback(async () => {
    const current = settings.current.engine;
    stopOffline();
    write(READY_KEY[current], null);
    settings.current.downloaded = false;
    setDownloadedBy((by) => ({ ...by, [current]: false }));
    await removeModel(MODEL_ID[current]);
    write("powiedz-mt-partial-" + current, null);
    setPartialBy((by) => ({ ...by, [current]: false }));
  }, [stopOffline]);

  return {
    translate,
    mode,
    setMode: (value: "local" | "online" | "auto") => {
      stopOffline();
      setOfflineOnly(value === "local");
      settings.current.mode = value;
      setModeState(value);
    },
    cancel: stopOffline,
    unload: stopOffline,
    engine,
    setEngine,
    webgpu,
    downloaded: downloadedBy[engine],
    partialDownload: partialBy[engine],
    offline,
    progress,
    offlineError,
    offlineOnly,
    setOfflineOnly,
    downloadOffline: async () => {
      try {
        const estimate = await navigator.storage?.estimate?.();
        if (estimate?.quota && estimate.quota - (estimate.usage ?? 0) < requiredStorage(engine))
          throw new Error("Za mało miejsca na model. Zwolnij pamięć lub wybierz NLLB.");
        if (engine === "gemma") {
          const gpu = (
            navigator as Navigator & {
              gpu?: { requestAdapter: () => Promise<{ limits: { maxBufferSize: number } } | null> };
            }
          ).gpu;
          const adapter = await gpu?.requestAdapter();
          if (!adapter || adapter.limits.maxBufferSize < 536870912)
            throw new Error("WebGPU ma zbyt mały limit pamięci. Wybierz NLLB.");
        }
        await loadOffline(true);
      } catch (error) {
        setOfflineError(error instanceof Error ? error.message : String(error));
        setOffline("error");
        throw error;
      }
    },
    removeOffline,
  };
}

export type Translator = ReturnType<typeof useTranslator>;
