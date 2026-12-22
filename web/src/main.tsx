import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { EngineProvider } from "./ui/engine-context";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <EngineProvider>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </EngineProvider>
  </StrictMode>,
);
