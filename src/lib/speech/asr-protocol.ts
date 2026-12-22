export type AsrRequest =
  | { type: "load"; model: string; allowDownload?: boolean }
  | {
      type: "transcribe";
      id: number;
      model: string;
      audio: Float32Array;
      allowDownload?: boolean;
      /** Nazwa języka dla Whispera: „thai” albo „polish”. */
      language: string;
    };

/** download: pobieranie plików (albo odczyt z pamięci); init: sesja ONNX. */
export type AsrStage = "download" | "init";

export type AsrResponse =
  | { type: "stage"; stage: AsrStage }
  | { type: "progress"; loaded: number; total: number }
  | { type: "ready"; backend: "wasm"; threads: number; persistenceError?: string }
  | { type: "result"; id: number; text: string; ms: number; backend: "wasm"; threads: number }
  | { type: "error"; id?: number; message: string };

export type ModelOption = {
  id: string;
  /** Przypięta wersja repozytorium — model nie zmieni się pod aplikacją bez naszej wiedzy. */
  revision: string;
  label: string;
  size: string;
  hint: string;
  /** Model douczony tylko na tajskim słabo radzi sobie z polskim. */
  thaiOnly?: boolean;
};

export const MODELS: ModelOption[] = [
  {
    id: "phagehunter/whisper-th-small-onnx",
    revision: "12acd0b6c50021194c71487cd5f62c1497800dfd",
    label: "Tajski Small",
    size: "około 290 MB",
    hint: "Model tajski. Sprawdź tekst przed tłumaczeniem.",
    thaiOnly: true,
  },
  {
    id: "onnx-community/whisper-base",
    revision: "1846881b6b3a3024392c1eea3ad983695bc23925",
    label: "Polski Base",
    size: "około 80 MB",
    hint: "Model dla polskiego. Sprawdź tekst przed tłumaczeniem.",
  },
];

export function modelForLanguage(mode: "pl" | "th"): ModelOption {
  return MODELS[mode === "th" ? 0 : 1];
}

export function asrThreadCount(isolated: boolean, sharedMemory: boolean, cores: number): number {
  return isolated && sharedMemory && cores >= 8 ? 2 : 1;
}

export function modelMatchesLanguage(model: string, language: string): boolean {
  return (
    (language === "thai" || language === "polish") &&
    modelForLanguage(language === "thai" ? "th" : "pl").id === model
  );
}
