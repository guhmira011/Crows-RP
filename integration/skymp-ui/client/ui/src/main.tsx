import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./styles/globals.css";
import "./styles/hud.css";
import "./styles/notifications.css";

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
  root.render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  );
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mount);
} else {
  mount();
}
