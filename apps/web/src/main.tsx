import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider, createBrowserRouter } from "react-router-dom";
import "./i18n";
import { Home } from "./pages/Home";
import { Play } from "./pages/Play";
import { QuickMatch } from "./pages/QuickMatch";
import "./index.css";

const router = createBrowserRouter([
  { path: "/", element: <Home /> },
  { path: "/solo", element: <Play mode="solo" /> },
  { path: "/daily", element: <Play mode="daily" /> },
  { path: "/politics", element: <Play mode="politics" /> },
  { path: "/quick", element: <QuickMatch /> },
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
