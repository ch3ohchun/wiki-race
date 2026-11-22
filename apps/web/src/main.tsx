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
  { path: "/custom", element: <Play mode="custom" /> },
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
