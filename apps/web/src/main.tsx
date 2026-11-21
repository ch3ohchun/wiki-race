import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider, createBrowserRouter } from "react-router-dom";
import "./i18n";
import { ComingSoon } from "./pages/ComingSoon";
import { Home } from "./pages/Home";
import { Play } from "./pages/Play";
import "./index.css";

const router = createBrowserRouter([
  { path: "/", element: <Home /> },
  { path: "/solo", element: <Play mode="solo" /> },
  { path: "/daily", element: <Play mode="daily" /> },
  { path: "/politics", element: <Play mode="politics" /> },
  { path: "/friend", element: <ComingSoon /> },
  { path: "/quick", element: <ComingSoon /> },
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
