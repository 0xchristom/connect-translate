import { useEffect, useState } from "react";
export function OfflinePack() {
  const [status, setStatus] = useState("Sprawdzam pakiet…"),
    [busy, setBusy] = useState(false),
    [quota, setQuota] = useState("");
  async function command(type: string) {
    if (!("serviceWorker" in navigator)) {
      setStatus("Ta przeglądarka nie obsługuje pakietu offline.");
      return;
    }
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const worker = registration.active;
      if (!worker) throw Error("Uruchom aplikację ponownie.");
      const channel = new MessageChannel();
      await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(
          () => reject(Error("Przekroczono czas przygotowania. Spróbuj ponownie.")),
          300000,
        );
        channel.port1.onmessage = ({ data }) => {
          if (data.progress) setStatus(`Pobieranie: ${data.progress} z ${data.total} plików`);
          if (data.error) {
            clearTimeout(timeout);
            reject(Error(data.error));
          }
          if (data.done || "ready" in data) {
            clearTimeout(timeout);
            setStatus(
              type === "REMOVE"
                ? "Pakiet usunięty."
                : data.ready === false
                  ? "Pakiet nie jest przygotowany."
                  : `Pakiet zapisany. Sprawdź go, włączając tryb samolotowy i otwierając aplikację ponownie.`,
            );
            resolve();
            channel.port1.close();
          }
        };
        worker.postMessage({ type }, [channel.port2]);
      });
      const estimate = await navigator.storage?.estimate();
      if (estimate?.quota)
        setQuota(
          `Zajęte ${Math.round((estimate.usage || 0) / 1e6)} MB z ${Math.round(estimate.quota / 1e6)} MB dostępnego miejsca przeglądarki.`,
        );
    } catch (e) {
      setStatus(
        `Nie udało się przygotować pakietu: ${e instanceof Error ? e.message : String(e)} Sprawdź połączenie i wolne miejsce.`,
      );
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void command("STATUS");
  }, []);
  return (
    <section className="travel-box">
      <h2>Pakiet podróżny offline</h2>
      <p>
        Gotowe zwroty, nagrania i pliki aplikacji. Pobierz przez Wi-Fi przed podróżą. Modele mowy i
        tłumaczenia pobiera się oddzielnie w zakładce Tłumacz.
      </p>
      <p role="status" aria-live="polite">
        {status}
      </p>
      <small>{quota}</small>
      <div className="travel-actions">
        <button disabled={busy} onClick={() => void command("PREPARE")}>
          {busy ? "Proszę czekać…" : "Pobierz pakiet"}
        </button>
        <button disabled={busy} onClick={() => void command("REMOVE")}>
          Usuń pakiet
        </button>
      </div>
      <p>
        Przeglądarka może zwolnić pamięć. Ponownie sprawdź pakiet przed wyjazdem. W pakiecie nie
        zapisujemy rozmów ani zapytań do usług online.
      </p>
    </section>
  );
}
