import { useCallback, useEffect, useRef, useState } from "react";
import { categories } from "@/data/phrases";
import { cues, hallucinations } from "@/data/cues";
import { removeModel } from "../translate/opfs-cache";
import { onPlaying } from "@/lib/play-thai";
import type { AsrRequest, AsrResponse, AsrStage } from "./asr-protocol";
import { MODELS } from "./asr-protocol";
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

const MODEL_KEY = "powiedz-asr-model";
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
  const firstSample = useRef<{ at: number; loaded: number } | null>(null);
  const modeRef = useRef(mode);
  const modelRef = useRef(model);
  modeRef.current = mode;
  modelRef.current = model;

  useEffect(() => {
    const savedModel = read(MODEL_KEY);
    if (savedModel && MODELS.some((item) => item.id === savedModel)) setModelState(savedModel);
    const savedMode = read(MODE_KEY);
    if (savedMode === "th" || savedMode === "pl") setModeState(savedMode);
    setDownloaded(read(READY_KEY) === (savedModel ?? MODELS[0].id));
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
        write(READY_KEY, message.persistenceError ? "" : modelRef.current);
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
        worker.current?.terminate();
        worker.current = null;
        modelReady.current = false;
        setStatus("paused");
        setPaused(true);
      } else if (message.type === "error") {
        inFlight.current = false;
        setBusy(false);
        const base =
          message.id === undefined
            ? `Nie udało się uruchomić modelu. ${workerFailMessage(modelRef.current)} (${message.message})`
            : "Nie udało się rozpoznać ostatniej wypowiedzi.";
        setError(base);
        if (message.id === undefined) {
          loadingFor.current = null;
          setStatus("error");
        }
        worker.current?.terminate();
        worker.current = null;
        modelReady.current = false;
        setStatus("paused");
        setPaused(true);
      }
    };
    const fail = () => {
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
    worker.current?.terminate();
    worker.current = null;
    loadingFor.current = null;
    modelReady.current = false;
    inFlight.current = false;
    setBusy(false);
  }, []);

  /** Zeruje wskaźniki postępu i każe workerowi załadować model. */
  const beginLoad = useCallback(
    (id: string) => {
      ensureWorker();
      loadingFor.current = id;
      modelReady.current = false;
      firstSample.current = null;
      stageRef.current = "download";
      stageSince.current = Date.now();
      lastMessage.current = Date.now();
      setStage("download");
      setElapsed(0);
      setStalled(false);
      setProgress(null);
      setStatus("loading");
      send({ type: "load", model: id });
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
    cancel();
    window.dispatchEvent(new Event("powiedz-release-models"));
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
          beginLoad(modelRef.current);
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
  }, [beginLoad, cancel, stopMic]);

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

  const setModel = useCallback(
    (id: string) => {
      if (!MODELS.some((item) => item.id === id)) return;
      cancel();
      modelRef.current = id;
      setModelState(id);
      write(MODEL_KEY, id);
      setDownloaded(read(READY_KEY) === id);
      setStatus("setup");
    },
    [cancel],
  );
  const setMode = useCallback(
    (value: ListenMode) => {
      cancel();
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
      if (now - stageSince.current > 90000 || (busy && quiet > 30000)) {
        killWorker();
        stopMic();
        setError("Przekroczono limit czasu. Spróbuj ponownie krótszą wypowiedź.");
        setStatus("error");
      } else if (stageRef.current === "download") {
        setStalled(quiet > STALL_MS);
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
    const release = () => {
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
    },
    [],
  );

  const removeDownloaded = useCallback(async () => {
    cancel();
    setStatus("setup");
    try {
      await removeModel(modelRef.current);
      write(READY_KEY, "");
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
    setModel,
    setMode,
    removeDownloaded,
    clear: () => setHistory([]),
  };
}

export type Listener = ReturnType<typeof useListener>;
