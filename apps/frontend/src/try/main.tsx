import "@/index.css";

import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { lazy, StrictMode, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { LocalFilePicker } from "#/components/local-media/LocalFilePicker";
import {
  SiteBrand,
  siteNavigation,
  SiteNavLink,
} from "#/components/ui/site-navigation";
import { TooltipProvider } from "#/components/ui/tooltip";
import { configureFrontendLogging } from "#/logging";

const rootRoute = createRootRoute();
const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: FileLanding,
});
const LocalEditorSessionView = lazy(async () => {
  const { LocalEditorSessionView: component } =
    await import("#/components/local-media/LocalEditorSessionView");
  return { default: component };
});
const editRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/edit/$sessionId",
  component: LocalEditor,
});
function navigateHome() {
  void router.navigate({ to: "/", replace: true });
}
function LocalEditor() {
  const { sessionId } = editRoute.useParams();
  return (
    <Suspense
      fallback={
        <p role="status" className="p-6">
          Opening editor…
        </p>
      }
    >
      <LocalEditorSessionView
        key={sessionId}
        sessionId={sessionId}
        onBack={navigateHome}
        onReopen={navigateHome}
      />
    </Suspense>
  );
}
const router = createRouter({
  routeTree: rootRoute.addChildren([homeRoute, editRoute]),
  history: createHashHistory(),
});

function FileLanding() {
  const [opening, setOpening] = useState(false);
  const [updateMessage, setUpdateMessage] = useState("");
  useEffect(() => {
    if (!import.meta.env.PROD) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    void offlineRegistration.then((registration) => {
      if (signal.aborted) {
        return;
      }
      if (!registration) {
        setUpdateMessage("Offline editing is unavailable in this browser.");
        return;
      }
      const refresh = () => {
        if (registration.waiting && registration.active) {
          setUpdateMessage(
            "Update available. Close all editor tabs and reopen to update.",
          );
        } else if (registration.active?.state === "activated") {
          setUpdateMessage("Ready to edit offline.");
        } else if (
          registration.installing ||
          registration.waiting ||
          registration.active
        ) {
          setUpdateMessage("Downloading the editor for offline use…");
        } else {
          setUpdateMessage(
            "Offline download unavailable. Reopen the editor online to try again.",
          );
        }
      };
      const watchInstall = () => {
        const worker = registration.installing;
        worker?.addEventListener(
          "statechange",
          () => {
            if (worker.state === "redundant") {
              setUpdateMessage(
                "Could not download the update. Reopen the editor online to try again.",
              );
            } else {
              refresh();
            }
          },
          { signal },
        );
        refresh();
      };
      registration.addEventListener("updatefound", watchInstall, { signal });
      navigator.serviceWorker.addEventListener("controllerchange", refresh, {
        signal,
      });
      registration.active?.addEventListener("statechange", refresh, { signal });
      watchInstall();
    });
    return () => controller.abort();
  }, []);
  return (
    <main className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="border-b border-border">
        <div className="flex min-h-16 items-center justify-between gap-2 px-4 sm:px-6">
          <SiteBrand
            logo={`${import.meta.env.BASE_URL}logo-light.svg`}
            name="Cliparr"
          />
          <nav
            aria-label="Primary navigation"
            className="flex items-center gap-2"
          >
            <SiteNavLink href={siteNavigation.docs.href}>
              {siteNavigation.docs.label}
            </SiteNavLink>
            <SiteNavLink
              href={siteNavigation.getStarted.href}
              variant="primary"
            >
              {siteNavigation.getStarted.label}
            </SiteNavLink>
          </nav>
        </div>
      </header>
      <section className="m-auto w-full max-w-xl px-6 py-12">
        <h1 className="mb-3 text-center text-3xl font-semibold tracking-tight text-balance">
          Capture A Clip
        </h1>
        <p className="mb-6 text-center text-muted-foreground">
          Trim, crop, add subtitles, and export.
          <span className="block">No installation required.</span>
        </p>
        <LocalFilePicker
          opening={opening}
          onOpeningChange={setOpening}
          onOpened={(sessionId) => {
            void router.navigate({
              to: "/edit/$sessionId",
              params: { sessionId },
            });
          }}
        />
        <p className="mt-4 text-center text-sm text-foreground">
          Your files stay on this device. Nothing is uploaded.
        </p>
        <p className="mt-2 text-center text-sm text-muted-foreground">
          Import subtitles or add your own captions
        </p>
        {updateMessage && (
          <p
            role="status"
            className="mt-3 text-center text-sm text-muted-foreground"
          >
            {updateMessage}
          </p>
        )}
        <p className="mt-4 text-center text-sm text-muted-foreground">
          Have a Plex or Jellyfin server?{" "}
          <a
            href={siteNavigation.getStarted.href}
            className="text-foreground underline underline-offset-4 hover:text-primary"
          >
            Connect your library with self-hosted Cliparr{" "}
            <span aria-hidden="true">→</span>
          </a>
        </p>
      </section>
    </main>
  );
}

const offlineWorkerUrl = new URL(
  "service-worker.js",
  new URL(import.meta.env.BASE_URL, location.origin),
);
async function registerOfflineEditor() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) {
    return null;
  }
  try {
    return await navigator.serviceWorker.register(offlineWorkerUrl, {
      scope: import.meta.env.BASE_URL,
    });
  } catch {
    return null;
  }
}
const offlineRegistration = registerOfflineEditor();
await configureFrontendLogging();
const root = document.querySelector("#root");
if (!root) {
  throw new Error("Cliparr root element is missing.");
}
createRoot(root).render(
  <StrictMode>
    <TooltipProvider>
      <RouterProvider router={router} />
    </TooltipProvider>
  </StrictMode>,
);
