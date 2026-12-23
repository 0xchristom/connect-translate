import appIconSvg from "../../public/favicon.svg?raw";
import {
  Search,
  Zap,
  MessageSquare,
  Utensils,
  Waypoints,
  Car,
  ShoppingBag,
  BedDouble,
  HeartPulse,
  Hash,
  MessageCircleReply,
  Mic,
  Delete,
} from "lucide-react";
import { reading } from "@/lib/speech/reading";
import { sayNumber } from "@/lib/speech/intent";
import {
  BookOpen,
  Languages,
  Star,
  Settings,
  ChevronRight,
  Volume2,
  Maximize2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { categories, polish, renderPhrase, type Phrase, type Speaker } from "@/data/phrases";
import { sayLine, coachWords } from "@/data/words";
import { playThai, onPlayError } from "@/lib/play-thai";
import { useListener } from "@/lib/speech/use-listener";
import { useTranslator } from "@/lib/translate/use-translator";
import { ListenPanel } from "./listen-panel";
import { TranslatePanel } from "./translation";
import { OfflinePack } from "./offline-pack";
const storage = {
  getItem(key: string) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key: string, value: string) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* Storage may be unavailable in private mode. */
    }
  },
};
const icons: Record<string, typeof Zap> = {
  szybkie: Zap,
  odpowiedzi: MessageCircleReply,
  jedzenie: Utensils,
  kierunki: Waypoints,
  transport: Car,
  zakupy: ShoppingBag,
  hotel: BedDouble,
  pomoc: HeartPulse,
  liczby: Hash,
  grzecznosc: MessageSquare,
};
const normalize = (text: string) =>
  text
    .toLocaleLowerCase("pl")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replaceAll("ł", "l");
const pool = categories.flatMap((c) => c.phrases);
const keyOf = (p: Phrase) => p.th + "|" + p.pl;
const unique = (items: Phrase[]) =>
  items.filter((p, i) => items.findIndex((other) => keyOf(other) === keyOf(p)) === i);
type SavedTranslation = { source: string; text: string; from: string; to: string };
export function Phrasebook() {
  const [hydrated, setHydrated] = useState(false);
  const [detail, setDetail] = useState(false);
  const [tab, setTab] = useState("Zwroty"),
    [category, setCategory] = useState<string | null>(null),
    [query, setQuery] = useState("");
  const [current, setCurrent] = useState<Phrase>(pool.find((p) => p.price) ?? pool[0]);
  const [speaker, setSpeaker] = useState<Speaker>("m"),
    [favs, setFavs] = useState<string[]>([]),
    [dark, setDark] = useState(false),
    [full, setFull] = useState(false),
    [error, setError] = useState<string | null>(null);
  const [savedTranslations, setSavedTranslations] = useState<SavedTranslation[]>([]);
  const listener = useListener(),
    translator = useTranslator();
  useEffect(() => {
    setHydrated(true);
    setSpeaker(storage.getItem("powiedz-speaker") === "f" ? "f" : "m");
    try {
      setFavs(JSON.parse(storage.getItem("powiedz-favs") || "[]"));
      setSavedTranslations(JSON.parse(storage.getItem("powiedz-translations") || "[]"));
    } catch {
      /* Storage may be unavailable in private mode. */
    }
    setDark(storage.getItem("powiedz-dark") === "true");
    const saved = pool.find((p) => p.id === storage.getItem("powiedz-last"));
    if (saved) setCurrent(saved);
  }, []);
  useEffect(() => onPlayError(setError), []);
  useEffect(() => {
    if (tab !== "Tłumacz") {
      listener.stop();
      translator.cancel();
    }
    // These actions run only when the selected tab changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  useEffect(() => {
    const save = (event: Event) => {
      const item = (event as CustomEvent<SavedTranslation>).detail;
      if (!item || typeof item.text !== "string" || typeof item.source !== "string") return;
      setSavedTranslations((previous) => {
        const next = [
          item,
          ...previous.filter((p) => p.text !== item.text || p.source !== item.source),
        ].slice(0, 100);
        storage.setItem("powiedz-translations", JSON.stringify(next));
        return next;
      });
      setError("Tłumaczenie zapisane w Moje.");
    };
    window.addEventListener("powiedz-favorite", save);
    return () => window.removeEventListener("powiedz-favorite", save);
  }, []);
  const isFav = (p: Phrase) =>
    pool.some((other) => keyOf(other) === keyOf(p) && favs.includes(other.id));
  const choose = (p: Phrase) => {
    setCurrent(p);
    setDetail(true);
    storage.setItem("powiedz-last", p.id);
    document.querySelector(".travel-content")?.scrollTo({ top: 0, behavior: "smooth" });
  };
  const star = () => {
    const next = isFav(current)
      ? favs.filter((id) => !pool.some((p) => p.id === id && keyOf(p) === keyOf(current)))
      : [...favs, current.id];
    setFavs(next);
    storage.setItem("powiedz-favs", JSON.stringify(next));
  };
  const rendered = renderPhrase(current, speaker);
  const list = unique(
    tab === "Moje"
      ? pool.filter(isFav)
      : category && !query
        ? categories.find((c) => c.id === category)!.phrases
        : pool,
  ).filter((p) =>
    normalize(polish(p, speaker) + p.th + sayLine(p, speaker)).includes(normalize(query)),
  );
  const openId = (id: string) => {
    const p = pool.find((p) => p.id === id);
    if (p) {
      choose(p);
      setTab("Zwroty");
    }
  };
  return (
    <main data-ready={hydrated} className={"travel-app" + (dark ? " travel-dark" : "")}>
      <header className="travel-header">
        <strong>
          <img className="travel-brand-icon" src={`data:image/svg+xml,${encodeURIComponent(appIconSvg)}`} width={36} height={36} alt="" /> Powiedz to
        </strong>
        <span>polski ↔ tajski</span>
      </header>
      <div className="travel-content">
        {(tab === "Zwroty" || tab === "Moje") && (
          <>
            <label className="travel-search">
              <Search size={20} />
              <input
                aria-label="Szukaj zwrotu"
                placeholder="Czego potrzebujesz?"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setDetail(false);
                }}
              />
              {query && (
                <button aria-label="Wyczyść wyszukiwanie" onClick={() => setQuery("")}>
                  ×
                </button>
              )}
            </label>
            {detail && (
              <>
                <button className="travel-back" onClick={() => setDetail(false)}>
                  ← Wróć do listy
                </button>
                <article className="travel-hero">
                  <div className="travel-row">
                    <h1>{polish(current, speaker)}</h1>
                    <button
                      aria-label={isFav(current) ? "Usuń z ulubionych" : "Dodaj do ulubionych"}
                      aria-pressed={isFav(current)}
                      onClick={star}
                    >
                      {<Star size={24} fill={isFav(current) ? "currentColor" : "none"} />}
                    </button>
                  </div>
                  <p className="travel-thai" lang="th">
                    {rendered.thai}
                  </p>
                  <small>Powiedz tak:</small>
                  <p className="travel-say">{sayLine(current, speaker)}</p>
                  <div className="travel-actions">
                    <button className="travel-play" onClick={() => playThai(rendered.thai)}>
                      <Volume2 size={20} /> Posłuchaj
                    </button>
                    <button onClick={() => setFull(true)}>
                      <Maximize2 size={20} /> Pokaż osobie
                    </button>
                  </div>
                  {coachWords(current, speaker).length > 0 && (
                    <details className="travel-words">
                      <summary>Słowa i wskazówki wymowy</summary>
                      {coachWords(current, speaker).map((w, i) => (
                        <button key={i} onClick={() => playThai(w.th)}>
                          <strong lang="th">{w.th}</strong>
                          <b>{w.say}</b>
                          <small>{w.gloss}</small>
                        </button>
                      ))}
                    </details>
                  )}
                </article>
              </>
            )}
            {error && (
              <p role="alert" className="travel-notice">
                {error}
              </p>
            )}
            {tab === "Zwroty" && !query && !category ? (
              <>
                <h2>Wybierz sytuację</h2>
                <div className="travel-grid">
                  {categories.map((c) => {
                    const Icon = icons[c.id] ?? MessageSquare;
                    return (
                      <button
                        className={c.id === "pomoc" ? "travel-help" : ""}
                        key={c.id}
                        onClick={() => {
                          setCategory(c.id);
                          setDetail(false);
                          document.querySelector(".travel-content")?.scrollTo({ top: 0 });
                        }}
                      >
                        <Icon size={20} />
                        {c.name}
                        <ChevronRight size={18} />
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                <div className="travel-row">
                  <h2>
                    {tab === "Moje"
                      ? "Moje zwroty"
                      : query
                        ? "Wyniki wyszukiwania"
                        : categories.find((c) => c.id === category)?.name}
                  </h2>
                  {category && (
                    <button
                      onClick={() => {
                        setCategory(null);
                        setDetail(false);
                        setQuery("");
                      }}
                    >
                      ← Sytuacje
                    </button>
                  )}
                </div>
                {list.length ? (
                  list.map((p) => (
                    <button
                      className={"travel-phrase" + (p.id === current.id ? " selected" : "")}
                      key={p.id}
                      onClick={() => choose(p)}
                    >
                      <span>
                        {polish(p, speaker)}
                        <small>{sayLine(p, speaker)}</small>
                      </span>
                      <ChevronRight size={18} />
                    </button>
                  ))
                ) : (
                  <p>Zapisz zwrot gwiazdką lub zmień wyszukiwanie.</p>
                )}
              </>
            )}
          </>
        )}
        {tab === "Moje" && savedTranslations.length > 0 && (
          <section>
            <h2>Zapisane tłumaczenia</h2>
            {savedTranslations.map((item, i) => (
              <div className="travel-box" key={item.source + item.text}>
                <p>{item.source}</p>
                <p lang={item.to === "th" ? "th" : "pl"}>{item.text}</p>
                {item.to === "th" && (
                  <>
                    <p>{reading(item.text)}</p>
                    <button onClick={() => playThai(item.text)}>
                      <Volume2 size={20} /> Posłuchaj
                    </button>
                  </>
                )}
                <button
                  aria-label="Usuń zapisane tłumaczenie"
                  onClick={() => {
                    const next = savedTranslations.filter((_, index) => index !== i);
                    setSavedTranslations(next);
                    storage.setItem("powiedz-translations", JSON.stringify(next));
                  }}
                >
                  Usuń
                </button>
              </div>
            ))}
          </section>
        )}
        {tab === "Tłumacz" && (
          <>
            <h1>Tłumacz i słuchaj</h1>
            {error && (
              <p role="alert" className="travel-notice">
                {error}
              </p>
            )}
            <div className="travel-actions travel-mics">
              {(["pl", "th"] as const).map((mode) => (
                <button
                  key={mode}
                  disabled={
                    listener.busy ||
                    listener.status === "loading" ||
                    listener.status === "listening"
                  }
                  onClick={() => listener.setMode(mode)}
                >
                  <Mic size={20} />
                  {mode === "pl" ? "Mów po polsku" : "Słuchaj po tajsku"}
                </button>
              ))}
            </div>
            <ListenPanel
              listener={listener}
              translator={translator}
              speaker={speaker}
              onOpenPhrase={openId}
              onOpenCategory={(id) => {
                setCategory(id);
                setTab("Zwroty");
              }}
            />
            <TranslatePanel
              translator={translator}
              speaker={speaker}
              onClose={() => setTab("Zwroty")}
            />
          </>
        )}
        {tab === "Ustawienia" && (
          <>
            <h1>Ustawienia</h1>
            <div className="travel-box">
              <h2>Kto mówi?</h2>
              <p>Dobierz grzecznościową końcówkę po tajsku.</p>
              <div className="travel-actions">
                {(["m", "f"] as const).map((s) => (
                  <button
                    key={s}
                    aria-pressed={speaker === s}
                    className={speaker === s ? "active" : ""}
                    onClick={() => {
                      setSpeaker(s);
                      storage.setItem("powiedz-speaker", s);
                    }}
                  >
                    {s === "m" ? "Mężczyzna" : "Kobieta"}
                  </button>
                ))}
              </div>
            </div>
            <button
              className="travel-setting"
              aria-pressed={dark}
              onClick={() => {
                setDark(!dark);
                storage.setItem("powiedz-dark", String(!dark));
              }}
            >
              Tryb ciemny <strong>{dark ? "Włączony" : "Wyłączony"}</strong>
            </button>
            <OfflinePack />
          </>
        )}
      </div>
      <nav className="travel-nav" aria-label="Główna nawigacja">
        {["Zwroty", "Tłumacz", "Moje", "Ustawienia"].map((t, i) => (
          <button
            key={t}
            aria-current={tab === t ? "page" : undefined}
            onClick={() => {
              setTab(t);
              setDetail(false);
            }}
          >
            <span aria-hidden="true">
              {
                [
                  <BookOpen key="b" />,
                  <Languages key="l" />,
                  <Star key="s" />,
                  <Settings key="g" />,
                ][i]
              }
            </span>
            {t}
          </button>
        ))}
      </nav>
      {full && (
        <div className="travel-full" role="dialog" aria-modal="true" aria-label="Pokaż rozmówcy">
          <button className="travel-close" onClick={() => setFull(false)}>
            ← Wróć
          </button>
          <div className="travel-full-body">
            <p lang="th">{rendered.thai}</p>
            <span>{polish(current, speaker)}</span>
            {(current.price || category === "liczby") && <NumberPad />}
            {current.answers?.map((a) => (
              <button key={a.th} onClick={() => playThai(a.th)}>
                <strong lang="th">{a.th}</strong>
                <small>{a.pl}</small>
              </button>
            ))}
          </div>
          <button className="travel-play" onClick={() => playThai(rendered.thai)}>
            <Volume2 size={20} /> Posłuchaj
          </button>
        </div>
      )}
    </main>
  );
}

function NumberPad() {
  const [value, setValue] = useState("");
  const number = value ? sayNumber(Number(value)) : null;
  return (
    <div className="travel-number">
      <label>
        Cena / liczba (฿)
        <input
          type="number"
          min="0"
          max="999999"
          inputMode="numeric"
          aria-label="Cena w bahtach"
          value={value}
          onChange={(e) => setValue(e.target.value.replace(/\D/g, "").slice(0, 6))}
          placeholder="0"
        />
      </label>
      {number && (
        <>
          <p lang="th">{number.th}</p>
          <p>{number.say}</p>
        </>
      )}
      <div className="travel-keypad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map((key) => (
          <button
            key={key}
            aria-label={key === "⌫" ? "Usuń cyfrę" : key === "C" ? "Wyczyść liczbę" : key}
            onClick={() =>
              setValue((old) =>
                key === "C" ? "" : key === "⌫" ? old.slice(0, -1) : (old + key).slice(0, 6),
              )
            }
          >
            {key === "⌫" ? <Delete size={24} /> : key}
          </button>
        ))}
      </div>
      {number && (
        <button onClick={() => playThai(number.th)}>
          <Volume2 size={20} /> Posłuchaj liczby
        </button>
      )}
    </div>
  );
}
