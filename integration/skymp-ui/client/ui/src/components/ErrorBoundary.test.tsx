import { describe, expect, it, vi } from "vitest";
import React from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "./ErrorBoundary";

function Boom(): React.ReactElement {
  throw new Error("render boom");
}

describe("ErrorBoundary", () => {
  it("renders null on error instead of opaque overlay", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const root = createRoot(host);
    root.render(
      React.createElement(ErrorBoundary, null, React.createElement(Boom)),
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(host.textContent).toBe("");
    root.unmount();
    host.remove();
    spy.mockRestore();
  });
});
