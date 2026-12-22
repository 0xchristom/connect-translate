export type TranslationMode = "local" | "online" | "auto";
export function routeTranslation(mode: TranslationMode, downloaded: boolean) {
  if (mode === "local" && !downloaded)
    throw new Error("Pobierz model lokalny. Tekst nie został wysłany.");
  return mode === "local" || (mode === "auto" && downloaded) ? "offline" : "online";
}
export function requiredStorage(engine: "gemma" | "nllb") {
  return engine === "gemma" ? 5_000_000_000 : 900_000_000;
}
export function tokenBudget(text: string) {
  return Math.min(128, Math.max(24, text.length * 2));
}
