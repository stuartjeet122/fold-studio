import { useEffect } from "react";
import editorMarkup from "./editor/markup.html?raw";
import { initializeEditor } from "./editor/controller.js";
import "./editor/styles.css";
import "./app.css";

export default function App() {
  useEffect(() => {
    document.body.classList.add("mobile-preview");
    const disposeEditor = initializeEditor();

    return () => {
      disposeEditor?.();
      document.body.classList.remove("mobile-preview");
    };
  }, []);

  return <div dangerouslySetInnerHTML={{ __html: editorMarkup }} />;
}
