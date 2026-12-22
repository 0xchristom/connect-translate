import { useCallback, useEffect, useRef, useState } from "react";
import { categories } from "@/data/phrases";
import { cues, hallucinations } from "@/data/cues";
import { removeModel } from "../translate/opfs-cache";
import { onPlaying } from "@/lib/play-thai";
import type { AsrRequest, AsrResponse, AsrStage } from "./asr-protocol";
import { MODELS, modelForLanguage } from "./asr-protocol";
import { createMatcher, hasThai, type Suggestion } from "./intent";
import { startMic, type MicHandle } from "./mic";

export const matcher = createMatcher(categories, cues, hallucinations);

export type ListenMode = "th" | "pl";
export type ListenStatus = "off" | "setup" | "loading" | "listening" | "paused" | "error";

export type Heard = {
  id: number;
  text: string;
  ms: number;
  suggestion: Suggestion | null;
};

const readyKey = (id: string) => `powiedz-asr-ready:${id}`;
const READY_KEY = "powiedz-asr-ready";
const MODE_KEY = "powiedz-asr-mode";
// Języka nie zgadujemy: na krótkich wypowiedziach wykrywanie Whispera myli tajski z angielskim.
const LANGUAGE: Record<ListenMode, string> = { th: "thai", pl: "polish" };
// Bez żadnej wiadomości z workera przez tyle czasu: pobieranie stoi albo telefon ubił workera
// (np. zabrakło pamięci) — wtedy nie przychodzi żaden błąd, więc trzeba to wykryć samemu.
const STALL_MS = 20_000;
const INIT_TIMEOUT_MS = 45_000;

export type LoadProgress = {
  loaded: number;
  total: number;
  /** Bajty na sekundę od początku pobierania; 0, dopóki nie ma z czego liczyć. */
  rate: number;
};

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* prywatny tryb — trudno */
  }
}

function micError(error: unknown) {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Brak zgody na mikrofon. Włącz ją w ustawieniach przeglądarki dla tej strony.";
  if (name === "NotFoundError") return "Nie widzę mikrofonu w tym urządzeniu.";
  if (!window.isSecureContext) return "Mikrofon działa tylko przez https.";
  return "Nie udało się włączyć mikrofonu.";
}

function workerFailMessage(modelId: string) {
  const model = MODELS.find((m) => m.id === modelId);
  const isThai = model?.thaiOnly;
  if (isThai) {
    return "Model Tajski nie uruchomił się w tej przeglądarce. Spróbuj jeszcze raz albo wybierz Uniwersalny.";
  }
  return "Rozpoznawanie mowy nie działa w tej przeglądarce albo na tym urządzeniu. Spróbuj lżejszego modelu (Uniwersalny / Lekki).";
}

type WakeLock = { release: () => Promise<void> };

export function useListener() {
  const [status, setStatus] = useState<ListenStatus>("off");
  const [model, setModelState] = useState(MODELS[0].id);
  const [mode, setModeState] = useState<ListenMode>("th");
  const [downloaded, setDownloaded] = useState(false);
  const [progress, setProgress] = useState<LoadProgress | null>(null);
  const [stage, setStage] = useState<AsrStage>("download");
  /** Sekundy w bieżącym etapie ładowania. */
  const [elapsed, setElapsed] = useState(0);
  const [stalled, setStalled] = useState(false);
  const [level, setLevel] = useState(0);
  const [speaking, setSpeaking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<Heard[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);

  const worker = useRef<Worker | null>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mic = useRef<MicHandle | null>(null);
  const wake = useRef<WakeLock | null>(null);
  const queued = useRef<Float32Array | null>(null);
  const inFlight = useRef(false);
  const nextId = useRef(1);
  const modelReady = useRef(false);
  /** Model, który worker właśnie ładuje — ponowne „Słuchaj” nie zaczyna od zera. */
  const loadingFor = useRef<string | null>(null);
  const stageRef = useRef<AsrStage>("download");
  const stageSince = useRef(0);
  const lastMessage = useRef(0);
  const downloadStarted = useRef(0);
  const lastDownloadAdvance = useRef(0);
  const downloadedBytes = useRef(0);
  const firstSample = useRef<{ at: number; loaded: number } | null>(null);
  const modeRef = useRef(mode);
  const modelRef = useRef(model);
  modeRef.current = mode;
  modelRef.current = model;

  useEffect(() => {
    const savedMode = read(MODE_KEY);
    const language = savedMode === "pl" ? "pl" : "th";
    const selected = modelForLanguage(language).id;
    setModeState(language);
    setModelState(selected);
    const legacy = read(READY_KEY);
    if (legacy && MODELS.some((item) => item.id === legacy)) write(readyKey(legacy), "1");
    write(READY_KEY, "");
    setDownloaded(read(readyKey(selected)) === "1");
    // Delete only the retired model namespace; mark success so failures can retry.
    if (read("powiedz-asr-tiny-removed") !== "1") {
      void removeModel("onnx-community/whisper-tiny")
        .then(() => {
          write("powiedz-asr-tiny-removed", "1");
        })
        .catch(() => undefined);
    }
  }, []);

  const send = useCallback((message: AsrRequest) => {
    worker.current?.postMessage(
      message,
      message.type === "transcribe" ? [message.audio.buffer] : [],
    );
  }, []);

  const pump = useCallback(() => {
    const audio = queued.current;
    if (!audio || inFlight.current || !modelReady.current) return;
    queued.current = null;
    stageSince.current = Date.now();
    lastMessage.current = Date.now();
    inFlight.current = true;
    setBusy(true);
    send({
      type: "transcribe",
      id: nextId.current++,
      model: modelRef.current,
      audio,
      language: LANGUAGE[modeRef.current],
    });
  }, [send]);

  const ensureWorker = useCallback(() => {
    if (worker.current) return worker.current;
    const created = new Worker(new URL("./asr.worker.ts", import.meta.url), { type: "module" });
    created.onmessage = (event: MessageEvent<AsrResponse>) => {
      if (worker.current !== created) return;
      const message = event.data;
      lastMessage.current = Date.now();
      setStalled(false);
      if (message.type === "stage") {
        stageRef.current = message.stage;
        stageSince.current = Date.now();
        setStage(message.stage);
        setElapsed(0);
      } else if (message.type === "progress") {
        const now = Date.now();
        if (message.loaded > downloadedBytes.current) {
          downloadedBytes.current = message.loaded;
          lastDownloadAdvance.current = now;
        }
        const first = firstSample.current;
        if (!first) firstSample.current = { at: now, loaded: message.loaded };
        const seconds = first ? (now - first.at) / 1000 : 0;
        setProgress({
          loaded: message.loaded,
          total: message.total,
          rate: first && seconds > 1 ? (message.loaded - first.loaded) / seconds : 0,
        });
      } else if (message.type === "ready") {
        loadingFor.current = null;
        modelReady.current = true;
        write(readyKey(modelRef.current), message.persistenceError ? "" : "1");
        if (!queued.current && !mic.current) {
          setStatus("setup");
          idleTimer.current = setTimeout(() => {
            created.terminate();
            if (worker.current === created) {
              worker.current = null;
              modelReady.current = false;
            }
          }, 30000);
        }
        setDownloaded(!message.persistenceError);
        if (message.persistenceError) setError(message.persistenceError);
        setProgress(null);
        if (mic.current) setStatus("listening");
        pump();
      } else if (message.type === "result") {
        inFlight.current = false;
        setBusy(false);
        const text = message.text;
        if (!text.trim())
          setError(
            "Nie rozpoznano mowy. Spróbuj ponownie: krótkie zdanie, bliżej mikrofonu, w cichszym miejscu.",
          );
        if (text) {
          const lang = hasThai(text) ? "th" : modeRef.current;
          const suggestion = matcher.match(text, lang);
          // `null` = cisza albo halucynacja modelu; nie zaśmiecamy historii.
          if (suggestion || text.trim()) {
            setHistory((prev) =>
              [{ id: message.id, text, ms: message.ms, suggestion }, ...prev].slice(0, 8),
            );
          }
        }
        idleTimer.current = setTimeout(() => {
          created.terminate();
          if (worker.current === created) {
            worker.current = null;
            modelReady.current = false;
          }
        }, 30000);
        setStatus("paused");
        setPaused(true);
      } else if (message.type === "error") {
        queued.current = null;
        inFlight.current = false;
        setBusy(false);
        const base =
          message.id === undefined
            ? `Nie udało się uruchomić modelu. ${workerFailMessage(modelRef.current)} (${message.message})`
            : "Nie udało się rozpoznać ostatniej wypowiedzi.";
        setError(base);
        if (message.id === undefined) {
          // A cached-ready marker is only a hint; eviction must allow a fresh consented download.
          write(readyKey(modelRef.current), "");
          setDownloaded(false);
          loadingFor.current = null;
          setStatus("error");
        }
        worker.current?.terminate();
        worker.current = null;
        modelReady.current = false;
        setStatus(message.id === undefined ? "error" : "paused");
        setPaused(true);
      }
    };
    const fail = () => {
      if (worker.current !== created) return;
      queued.current = null;
      created.terminate();
      worker.current = null;
      modelReady.current = false;
      inFlight.current = false;
      setBusy(false);
      loadingFor.current = null;
      setError(workerFailMessage(modelRef.current));
      setStatus("error");
    };
    created.onerror = fail;
    created.onmessageerror = fail;
    worker.current = created;
    return created;
  }, [pump]);

  const killWorker = useCallback(() => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = null;
    worker.current?.terminate();
    worker.current = null;
    queued.current = null;
    loadingFor.current = null;
    modelReady.current = false;
    inFlight.current = false;
    setBusy(false);
  }, []);

  /** Zeruje wskaźniki postępu i każe workerowi załadować model. */
  const beginLoad = useCallback(
    (id: string, allowDownload = read(readyKey(id)) !== "1") => {
      ensureWorker();
      loadingFor.current = id;
      modelReady.current = false;
      firstSample.current = null;
      downloadStarted.current = Date.now();
      lastDownloadAdvance.current = Date.now();
      downloadedBytes.current = 0;
      stageRef.current = "download";
      stageSince.current = Date.now();
      lastMessage.current = Date.now();
      setStage("download");
      setElapsed(0);
      setStalled(false);
      setProgress(null);
      setStatus("loading");
      send({ type: "load", model: id, allowDownload });
    },
    [ensureWorker, send],
  );

  const stopMic = useCallback(() => {
    mic.current?.stop();
    mic.current = null;
    void wake.current?.release().catch(() => undefined);
    wake.current = null;
    setLevel(0);
    setSpeaking(false);
  }, []);

  const generation = useRef(0);
  const starting = useRef(false);
  const recordingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancel = useCallback(() => {
    generation.current++;
    starting.current = false;
    if (recordingTimer.current) clearTimeout(recordingTimer.current);
    recordingTimer.current = null;
    stopMic();
    killWorker();
    queued.current = null;
  }, [stopMic, killWorker]);

  // Each gesture records one utterance. Loading happens only after microphone consent.
  const start = useCallback(async () => {
    if (starting.current || inFlight.current || loadingFor.current || mic.current) return;

    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = null;
    window.dispatchEvent(new CustomEvent("powiedz-release-models", { detail: "asr" }));
    const token = ++generation.current;
    starting.current = true;
    setError(null);
    setPaused(false);
    setStatus("listening");
    try {
      const handle = await startMic({
        onLevel: (value, active) => {
          if (token === generation.current) {
            setLevel(value);
            setSpeaking(active);
          }
        },
        onUtterance: (audio) => {
          if (token !== generation.current || queued.current || inFlight.current) return;
          stopMic();
          if (recordingTimer.current) clearTimeout(recordingTimer.current);
          queued.current = audio;
          setStatus("loading");
          if (modelReady.current) pump();
          else beginLoad(modelRef.current);
        },
      });
      if (token !== generation.current) {
        handle.stop();
        return;
      }
      mic.current = handle;
      starting.current = false;
      recordingTimer.current = setTimeout(() => {
        if (token !== generation.current || !mic.current) return;
        handle.finish();
        stopMic();
        if (!queued.current && !inFlight.current) {
          killWorker();
          setStatus("paused");
          setPaused(true);
        }
      }, 8000);
    } catch (caught) {
      if (token !== generation.current) return;
      cancel();
      setError(micError(caught));
      setStatus("error");
    }
  }, [beginLoad, cancel, stopMic, pump, killWorker]);

  const retry = useCallback(() => {
    cancel();
    setStatus("setup");
    setError(null);
  }, [cancel]);
  const stop = useCallback(() => {
    cancel();
    setPaused(false);
    setStatus("off");
  }, [cancel]);

  const open = useCallback(() => {
    if (starting.current || mic.current || loadingFor.current || inFlight.current) return;
    setError(null);
    setStatus("setup");
  }, []);

  const togglePause = useCallback(() => {
    if (mic.current || starting.current) {
      cancel();
      setPaused(true);
      setStatus("paused");
    } else void start();
  }, [start, cancel]);

  const setMode = useCallback(
    (value: ListenMode) => {
      if (value === modeRef.current) {
        setStatus("setup");
        return;
      }
      cancel();
      const id = modelForLanguage(value).id;
      modelRef.current = id;
      setModelState(id);
      setDownloaded(read(readyKey(id)) === "1");
      modeRef.current = value;
      setModeState(value);
      write(MODE_KEY, value);
      setStatus("setup");
    },
    [cancel],
  );

  // Nie słuchamy samych siebie: gdy gra tajskie nagranie, detektor śpi (i chwilę po nim).
  useEffect(() => {
    let timer = 0;
    const off = onPlaying((text) => {
      window.clearTimeout(timer);
      if (text) mic.current?.setMuted(true);
      else timer = window.setTimeout(() => mic.current?.setMuted(false), 400);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, []);

  // Licznik sekund i strażnik ładowania: telefon potrafi po cichu ubić workera, gdy
  // brakuje pamięci, a zerwane pobieranie też nie zawsze kończy się błędem.
  useEffect(() => {
    if (status !== "loading" && !busy) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setElapsed(Math.floor((now - stageSince.current) / 1000));
      const quiet = now - lastMessage.current;
      const downloading = !busy && stageRef.current === "download";
      const downloadQuiet = now - lastDownloadAdvance.current;
      const deadline = downloading
        ? downloadQuiet > 90_000 || now - downloadStarted.current > 600_000
        : now - stageSince.current > 90_000 || (busy && quiet > 30_000);
      if (deadline) {
        killWorker();
        stopMic();
        setError(
          downloading
            ? "Pobieranie trwa zbyt długo lub połączenie zostało przerwane. Sprawdź internet i spróbuj ponownie."
            : "Przekroczono limit czasu. Spróbuj ponownie krótszą wypowiedź.",
        );
        setStatus("error");
      } else if (downloading) {
        setStalled(downloadQuiet > STALL_MS);
      } else if (quiet > INIT_TIMEOUT_MS) {
        killWorker();
        stopMic();
        setError(workerFailMessage(modelRef.current));
        setStatus("error");
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [killWorker, status, stopMic, busy]);

  // Blokada wygaszania znika po schowaniu karty — odnawiamy ją po powrocie.
  useEffect(() => {
    if (status !== "listening" && status !== "paused") return;
    const onVisible = async () => {
      if (document.visibilityState !== "visible" || !mic.current) return;
      try {
        const lock = (
          navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<WakeLock> } }
        ).wakeLock;
        wake.current = (await lock?.request("screen")) ?? null;
      } catch {
        /* ignore */
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [status]);

  useEffect(() => {
    const release = (event?: Event) => {
      if (event instanceof CustomEvent && event.detail === "asr") return;
      cancel();
      setStatus((previous) => (previous === "off" ? "off" : "paused"));
      setPaused(true);
    };
    const hidden = () => {
      if (document.hidden) release();
    };
    window.addEventListener("powiedz-release-models", release);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("powiedz-release-models", release);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [cancel]);

  useEffect(
    () => () => {
      generation.current++;
      if (recordingTimer.current) clearTimeout(recordingTimer.current);
      mic.current?.stop();
      worker.current?.terminate();
      if (idleTimer.current) clearTimeout(idleTimer.current);
    },
    [],
  );

  const removeDownloaded = useCallback(async () => {
    cancel();
    setStatus("setup");
    const id = modelRef.current;
    try {
      await removeModel(id);
      write(readyKey(id), "");
      if (modelRef.current !== id) return;
      setDownloaded(false);
      setError(null);
    } catch {
      setError("Nie udało się usunąć modelu. Zamknij inne karty aplikacji i spróbuj ponownie.");
    }
  }, [cancel]);

  return {
    status,
    model,
    mode,
    downloaded,
    progress,
    stage,
    elapsed,
    stalled,
    level,
    speaking,
    busy,
    history,
    error,
    paused,
    start,
    stop,
    retry,
    open,
    togglePause,
    preload: () => {
      cancel();
      window.dispatchEvent(new CustomEvent("powiedz-release-models", { detail: "asr" }));
      beginLoad(modelRef.current, true);
    },
    setMode,
    removeDownloaded,
    clear: () => setHistory([]),
  };
}

export type Listener = ReturnType<typeof useListener>;
