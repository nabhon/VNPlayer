import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { App } from "./App.tsx";
import "./motion.css";

const RoomEditorPage = lazy(() =>
  import("./pages/RoomEditorPage.tsx").then((m) => ({ default: m.RoomEditorPage }))
);

document.documentElement.dataset.motion = localStorage.getItem("vn.motion") ?? "auto";

const isRoomEditRoute = /^\/roomedit(\/|$)/i.test(window.location.pathname);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isRoomEditRoute ? (
      <Suspense
        fallback={
          <div className="flex h-screen w-screen items-center justify-center bg-slate-950 text-sm text-slate-300">
            Loading 3D Room Editor…
          </div>
        }
      >
        <RoomEditorPage />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>
);
