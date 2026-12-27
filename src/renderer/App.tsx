import "./styles.css";
import type { JSX } from "solid-js";
import { createActions } from "./actions";
import type { AppBridge } from "./actions";
import { createAppStore } from "./store/app-store";
import { AppShell } from "./views/shell";

export default function App(): JSX.Element {
  // Preload may be missing in a broken build; `createActions` turns that into
  // per-domain errors instead of reading through `undefined`.
  const bridge = (window as { griphook?: AppBridge }).griphook;
  const store = createAppStore({
    actions: createActions(bridge),
    storage: window.localStorage,
  });
  return <AppShell store={store} />;
}
