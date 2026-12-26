import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./app/App";
import { session } from "./app/session";

// For poking at a running beat from the console while developing.
if (import.meta.env.DEV) Object.assign(window, { session });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
