import React from "react";
import ReactDOM from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import "./storage.js"; // installs window.storage shim before App mounts
import "./index.css";
import App from "./App.jsx";
import { initSwUpdates } from "./lib/swUpdate.js";

// Pick up a newly deployed version without the user having to close every
// tab: see src/lib/swUpdate.js for when the page swaps over.
initSwUpdates(registerSW);

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
