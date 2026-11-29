import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Navigate, RouterProvider, createBrowserRouter } from "react-router-dom";
import "./i18n";
import { movedTo } from "./lib/home-origin";
import { captureOwnerKey } from "./lib/player";
import { Home } from "./pages/Home";
import { Play } from "./pages/Play";
import { SoloRoute } from "./pages/SoloLobby";
import "./index.css";

const router = createBrowserRouter([
  { path: "/", element: <Home /> },
  // The Solo page (choose a race, or take a boat); with ?from&to, that race itself.
  { path: "/solo", element: <SoloRoute /> },
  { path: "/daily", element: <Play mode="daily" /> },
  // Custom Daily ("每日客製") is unlisted: reached only via the owner's secret
  // link /custom/<key>. The random-looking key is opaque to outsiders and gates
  // the mode server-side. Bare /custom (no key) has no route → falls through home.
  { path: "/custom/:customKey", element: <Play mode="custom" /> },
  // Politics ("眾潮所向") is off the menu in every language: old links and shares
  // go home. To bring it back, route this to <Play mode="politics" /> and re-add
  // it on the Home menu.
  { path: "/politics", element: <Navigate to="/" replace /> },
  // Quick Match is hidden for now (players couldn't connect): old links go home.
  // To bring it back, route this to <QuickMatch /> and re-add it on the Home menu.
  { path: "/quick", element: <Navigate to="/" replace /> },
]);

// On the old address, go to the same page at the game's home before anything
// starts here: a session or a game on this address would be a second player.
const moved = movedTo(location.href);
if (moved !== null) {
  location.replace(moved);
} else {
  // A ?ownerkey=… link marks this device as the owner's (see captureOwnerKey),
  // then the key is dropped from the address bar so it isn't left visible or shared.
  if (captureOwnerKey(location.search)) {
    const url = new URL(location.href);
    url.searchParams.delete("ownerkey");
    history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  const rootElement = document.getElementById("root");
  if (!rootElement) {
    throw new Error("Root element #root not found");
  }

  createRoot(rootElement).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
}
