import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./design-system/index.css";
import "./styles/hud.css";
import "./styles/trade.css";
import "./styles/party.css";

function mount(): void {
  const el =
    document.getElementById("crows-rp-root") ??
    (() => {
      const d = document.createElement("div");
      d.id = "crows-rp-root";
      document.body.appendChild(d);
      return d;
    })();

  const root = createRoot(el);
  el.setAttribute("data-crows-react", "1");
  root.render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>,
  );
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mount);
} else {
  mount();
}
