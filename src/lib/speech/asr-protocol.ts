export type AsrRequest =
  | { type: "load"; model: string }
  | {
      type: "transcribe";
      id: number;
      model: string;
      audio: Float32Array;
      /** Nazwa języka dla Whispera: „thai” albo „polish”. */
      language: string;
    };

/** download: pobieranie plików (albo odczyt z pamięci); init: sesja ONNX i rozgrzewka. */
export type AsrStage = "download" | "init";

export type AsrResponse =
  | { type: "stage"; stage: AsrStage }
  | { type: "progress"; loaded: number; total: number }
  | { type: "ready"; persistenceError?: string }
  | { type: "result"; id: number; text: string; ms: number }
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
    id: "onnx-community/whisper-base",
    revision: "1846881b6b3a3024392c1eea3ad983695bc23925",
    label: "Uniwersalny Base",
    size: "około 80 MB",
    hint: "Zalecany dla polskiego i tajskiego. WASM, jeden wątek. Sprawdź tekst przed tłumaczeniem.",
  },
  {
    id: "onnx-community/whisper-tiny",
    revision: "ff4177021cc41f7db950912b73ea4fdf7d01d8e7",
    label: "Lekki Tiny",
    size: "około 44 MB",
    hint: "Mniej pamięci, wyraźnie więcej błędów w tajskim. WASM, jeden wątek.",
  },
];
