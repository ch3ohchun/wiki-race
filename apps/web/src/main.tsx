import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Navigate, RouterProvider, createBrowserRouter } from "react-router-dom";
import "./i18n";
import { Home } from "./pages/Home";
import { Play } from "./pages/Play";
import "./index.css";

const router = createBrowserRouter([
  { path: "/", element: <Home /> },
  { path: "/solo", element: <Play mode="solo" /> },
  { path: "/daily", element: <Play mode="daily" /> },
  // Custom Daily ("每日客製") is unlisted: reached only via the owner's secret
  // link /custom/<key>. The random-looking key is opaque to outsiders and gates
  // the mode server-side. Bare /custom (no key) has no route → falls through home.
  { path: "/custom/:customKey", element: <Play mode="custom" /> },
  { path: "/politics", element: <Play mode="politics" /> },
  // Quick Match is hidden for now (players couldn't connect): old links go home.
  // To bring it back, route this to <QuickMatch /> and re-add it on the Home menu.
  { path: "/quick", element: <Navigate to="/" replace /> },
]);

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
