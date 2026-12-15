// frontend/src/main.tsx
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles/game-tokens.css";
import "./styles/base.css";
import "./styles/clubs.css";
import "./styles/players.css";
import "./styles/home-arena.css";
import { registerPwa } from "./pwa/registerPwa";

registerPwa();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
