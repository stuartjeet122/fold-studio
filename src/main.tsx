import { createRoot } from "react-dom/client";
import App from "./App";

const root = document.getElementById("root");

if (!root) {
  throw new Error("Fold Studio root element is missing.");
}

createRoot(root).render(<App />);
