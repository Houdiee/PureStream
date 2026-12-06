import React from "react";
import ReactDOM from "react-dom/client";
import { Popup } from "../../ui/popup/Popup";
import { registerFont } from "../../ui/shared/font";

registerFont();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Popup />
  </React.StrictMode>,
);
