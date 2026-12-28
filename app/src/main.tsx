import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./estilos.css";
import { ProveedorServicio } from "./servicio/estado";

createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <ProveedorServicio>
      <App />
    </ProveedorServicio>
  </StrictMode>,
);
