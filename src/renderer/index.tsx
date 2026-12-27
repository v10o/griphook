import { render } from "solid-js/web";
import App from "./App";

const root = document.getElementById("root");

if (root === null) {
  throw new Error("Renderer root element #root was not found");
}

render(() => <App />, root);
