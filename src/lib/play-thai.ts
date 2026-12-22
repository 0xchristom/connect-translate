import { audioMap } from "@/data/audio-map";

type Listener = (text: string | null) => void;

let audio: HTMLAudioElement | null = null;
// Keep a strong reference during playback for mobile speech engines.
let _held: SpeechSynthesisUtterance | null = null;
let current: string | null = null;
let playbackGeneration = 0;
let playbackTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<Listener>();
const errors = new Set<(message: string | null) => void>();

function emit(text: string | null) {
  current = text;
  for (const listener of listeners) listener(text);
}

function fail(message: string | null) {
  for (const listener of errors) listener(message);
}

function engineSpeak(text: string, language: "pl" | "th" = "th") {
  const synth = window.speechSynthesis;
  if (!synth) {
    fail("Ta przeglądarka nie obsługuje syntezy mowy.");
    emit(null);
    return false;
  }
  const utter = new SpeechSynthesisUtterance(text);
  _held = utter;
  utter.lang = language === "th" ? "th-TH" : "pl-PL";
  utter.rate = 0.86;
  const voice =
    synth
      .getVoices()
      .find((item) => item.lang.toLowerCase().startsWith(language) && item.localService) ?? null;
  if (!voice) {
    fail(
      `Brak lokalnego głosu ${language === "th" ? "tajskiego" : "polskiego"}. Zainstaluj go w ustawieniach syntezy mowy telefonu i odśwież stronę.`,
    );
    emit(null);
    return false;
  }
  utter.voice = voice;
  playbackTimer = setTimeout(() => {
    if (_held === utter) {
      stopPlayback();
      fail("Przekroczono limit odczytu. Odtwórz krótszy tekst.");
    }
  }, 30000);
  utter.onend = () => {
    if (_held === utter) {
      _held = null;
      emit(null);
    }
  };
  utter.onerror = () => {
    if (_held !== utter) return;
    _held = null;
    emit(null);
    fail("Nie udało się odtworzyć głosu. Sprawdź ustawienia syntezy mowy telefonu.");
  };
  if (synth.speaking || synth.pending) synth.cancel();
  window.setTimeout(() => {
    if (_held !== utter) return;
    if (synth.paused) synth.resume();
    synth.speak(utter);
  }, 60);
  return true;
}

export function speakLocal(text: string, language: "pl" | "th") {
  stopPlayback();
  fail(null);
  emit(text);
  return engineSpeak(text.slice(0, 1000), language);
}

export function stopPlayback() {
  playbackGeneration++;
  if (playbackTimer) clearTimeout(playbackTimer);
  playbackTimer = null;
  audio?.pause();
  _held = null;
  if (typeof window !== "undefined") window.speechSynthesis?.cancel();
  emit(null);
}

export function playThai(text: string) {
  if (current === text) {
    stopPlayback();
    return;
  }
  stopPlayback();
  fail(null);
  const file = audioMap[text];
  if (!file) {
    emit(text);
    if (!engineSpeak(text)) {
      emit(null);
      // engineSpeak explains the missing local voice.
    }
    return;
  }
  if (!audio) audio = new Audio();
  audio.pause();
  audio.src = "/audio/" + file;
  const generation = playbackGeneration;
  let fellBack = false;
  const fallback = () => {
    if (generation !== playbackGeneration || fellBack) return;
    fellBack = true;
    engineSpeak(text);
  };
  audio.onended = () => {
    if (generation === playbackGeneration) emit(null);
  };
  audio.onerror = fallback;
  emit(text);
  void audio.play().catch(fallback);
}

export function onPlaying(listener: Listener) {
  listeners.add(listener);
  listener(current);
  return () => {
    listeners.delete(listener);
  };
}

export function onPlayError(listener: (message: string | null) => void) {
  errors.add(listener);
  return () => {
    errors.delete(listener);
  };
}
