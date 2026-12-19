import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import "./index.css";

try {
  const v = localStorage.getItem("mw-theme");
  if (v === "light" || v === "dark") document.documentElement.dataset.theme = v;
} catch {
  /* system theme via CSS media query */
}
const updateSW = registerSW({
  onNeedRefresh() {
    window.dispatchEvent(new CustomEvent("mw-update-ready"));
  },
  onRegisteredSW(_url, registration) {
    if (!registration) return;
    const check = () => void registration.update().catch(() => undefined);
    setInterval(check, 60 * 60 * 1000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") check();
    });
  }
});
window.addEventListener("mw-apply-update", () => void updateSW(true));

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="safha min-h-dvh px-4 py-8 text-ink">
        <h1>Monthly Walay</h1>
        <p>Kuch ghalat ho gaya. Aap ka hisaab is browser mein mehfooz hai, pehle raw copy download kar lein.</p>
        <p>
          <button
            className="whitespace-nowrap"
            onClick={() => {
              const raw = localStorage.getItem("mw-real-v1") ?? localStorage.getItem("mw-demo-v1") ?? "{}";
              const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
              const a = document.createElement("a");
              a.href = url;
              a.download = "monthly-walay-raw-backup.json";
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}
          >
            Raw copy lein
          </button>
        </p>
        <p>
          <button onClick={() => location.reload()}>Dobara load karein</button>
        </p>
      </main>
    );
  }
}

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>
  );
