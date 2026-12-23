import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CSPProvider } from "@base-ui/react/csp-provider";
import "./styles/tokens.css";
import { App } from "./App";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      {/* The server's CSP refuses inline styles, so the parts must not write `<style>` elements. */}
      <CSPProvider disableStyleElements>
        <App />
      </CSPProvider>
    </StrictMode>
  );
}
