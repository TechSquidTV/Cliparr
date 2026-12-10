/// <reference types="node" />
import assert from "node:assert/strict";
import test from "node:test";

import { cliparrClient, subscribeToAuthFailure } from "@/api/cliparrClient";
import { readResponseErrorDetails } from "@/api/responseError";

function jsonResponse(value: unknown, init: ResponseInit = {}) {
  return Response.json(value, init);
}

async function withMockedFetch<T>(
  handler: (
    ...arguments_: Parameters<typeof fetch>
  ) => ReturnType<typeof fetch>,
  action: () => Promise<T>,
) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = handler as typeof fetch;

  try {
    return await action();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

void test("handles 204 responses without trying to parse JSON", async () => {
  await withMockedFetch(
    async (input, init) => {
      assert.equal(input, "/api/session");
      assert.equal(init?.method, "DELETE");
      return new Response(null, { status: 204 });
    },
    async () => {
      await cliparrClient.disconnectProviderAccount();
    },
  );
});

void test("signs out through the browser-only endpoint", async () => {
  await withMockedFetch(
    async (input, init) => {
      assert.equal(input, "/api/session/browser");
      assert.equal(init?.method, "DELETE");
      return new Response(null, { status: 204 });
    },
    () => cliparrClient.signOut(),
  );
});

void test("reports app-page responses as API configuration errors", async () => {
  await withMockedFetch(
    async () => {
      return new Response("<!doctype html><title>Cliparr</title>", {
        status: 200,
        headers: {
          "content-type": "text/html",
        },
      });
    },
    async () => {
      await assert.rejects(
        () => cliparrClient.getHealth(),
        /Cliparr API returned a non-JSON response \(HTTP 200\)/,
      );
    },
  );
});

void test("reports an HTML API error with its status instead of claiming it is the app page", async () => {
  await withMockedFetch(
    async () =>
      new Response("<pre>Cannot GET /api/health</pre>", {
        status: 404,
        headers: { "content-type": "text/html" },
      }),
    async () => {
      await assert.rejects(
        () => cliparrClient.getHealth(),
        /Cliparr API returned a non-JSON response \(HTTP 404\)/,
      );
    },
  );
});

void test("loads version info from the version endpoint", async () => {
  await withMockedFetch(
    async (input) => {
      assert.equal(input, "/api/version");
      return jsonResponse({
        currentVersion: "v1.2.3",
        latestRelease: {
          tagName: "v1.3.0",
          url: "https://github.com/TechSquidTV/Cliparr/releases/tag/v1.3.0",
          publishedAt: "2026-06-04T10:30:00.000Z",
        },
        updateAvailable: true,
        checkedAt: "2026-06-04T12:00:00.000Z",
        status: "update_available",
      });
    },
    async () => {
      assert.deepEqual(await cliparrClient.getVersionInfo(), {
        currentVersion: "v1.2.3",
        latestRelease: {
          tagName: "v1.3.0",
          url: "https://github.com/TechSquidTV/Cliparr/releases/tag/v1.3.0",
          publishedAt: "2026-06-04T10:30:00.000Z",
        },
        updateAvailable: true,
        checkedAt: "2026-06-04T12:00:00.000Z",
        status: "update_available",
      });
    },
  );
});

void test("surfaces JSON API errors and coalesces auth failure notifications", async () => {
  await withMockedFetch(
    async () => {
      return jsonResponse(
        {
          error: {
            code: "not_authenticated",
            message: "Sign in with a provider first",
          },
        },
        {
          status: 401,
          statusText: "Unauthorized",
        },
      );
    },
    async () => {
      let authFailureCount = 0;
      const unsubscribe = subscribeToAuthFailure(() => {
        authFailureCount += 1;
      });

      try {
        const results = await Promise.allSettled([
          cliparrClient.getSession(),
          cliparrClient.listSources(),
        ]);

        assert.equal(results[0]?.status, "rejected");
        assert.equal(results[1]?.status, "rejected");
        const error =
          results[0]?.status === "rejected"
            ? (results[0].reason as Error & { status?: number; code?: string })
            : undefined;
        assert.equal(error?.name, "CliparrRequestError");
        assert.equal(error?.message, "Sign in with a provider first");
        assert.equal(error?.status, 401);
        assert.equal(error?.code, "not_authenticated");

        await new Promise<void>((resolve) => {
          queueMicrotask(() => resolve());
        });
        assert.equal(authFailureCount, 1);
      } finally {
        unsubscribe();
      }
    },
  );
});

void test("coalesces in-flight currently playing requests only", async () => {
  let fetchCount = 0;
  let releaseFetch: (() => void) | undefined;

  await withMockedFetch(
    async (input) => {
      assert.equal(input, "/api/media/currently-playing");
      fetchCount += 1;
      await new Promise<void>((resolve) => {
        releaseFetch = resolve;
      });
      return jsonResponse({ sourceErrors: [], viewers: [] });
    },
    async () => {
      const firstRequest = cliparrClient.getCurrentlyPlaying();
      const secondRequest = cliparrClient.getCurrentlyPlaying();

      assert.equal(fetchCount, 1);
      releaseFetch?.();
      assert.deepEqual(await firstRequest, { sourceErrors: [], viewers: [] });
      assert.deepEqual(await secondRequest, { sourceErrors: [], viewers: [] });
      assert.equal(fetchCount, 1);

      const thirdRequest = cliparrClient.getCurrentlyPlaying();
      assert.equal(fetchCount, 2);
      releaseFetch?.();
      assert.deepEqual(await thirdRequest, { sourceErrors: [], viewers: [] });
    },
  );
});

void test("follows app auth redirects with the current browser location", async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  let assignedUrl = "";

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      location: {
        origin: "http://cliparr.test",
        pathname: "/dashboard",
        search: "?tab=sources",
        hash: "#top",
        assign(url: string) {
          assignedUrl = url;
        },
      },
    },
  });

  try {
    await withMockedFetch(
      async () => {
        return {
          redirected: true,
          url: "http://cliparr.test/api/auth/plex?state=abc",
        } as Response;
      },
      async () => {
        void cliparrClient.getHealth();
        await new Promise<void>((resolve) => {
          queueMicrotask(() => resolve());
        });
        assert.equal(
          assignedUrl,
          "http://cliparr.test/api/auth/plex?state=abc&redirectUrl=%2Fdashboard%3Ftab%3Dsources%23top",
        );
      },
    );
  } finally {
    if (originalWindow) {
      Object.defineProperty(globalThis, "window", originalWindow);
    } else {
      delete (globalThis as { window?: unknown }).window;
    }
  }
});

void test("preserves actionable subtitle errors and tolerates non-JSON or malformed error bodies", async () => {
  const message =
    "The selected Plex subtitle changed. Refresh the editor and try again.";
  assert.deepEqual(
    await readResponseErrorDetails(
      jsonResponse(
        {
          error: {
            code: "plex_subtitle_selection_changed",
            message,
          },
        },
        { status: 409 },
      ),
    ),
    { code: "plex_subtitle_selection_changed", message },
  );

  for (const body of ["not JSON", "null", '{"error":42}']) {
    assert.deepEqual(
      await readResponseErrorDetails(
        new Response(body, {
          status: 502,
          headers: { "content-type": "application/json" },
        }),
      ),
      {},
    );
  }
  assert.deepEqual(
    await readResponseErrorDetails(
      new Response("<html>Bad gateway</html>", {
        status: 502,
        headers: { "content-type": "text/html" },
      }),
    ),
    {},
  );
});

void test("propagates cancellation while reading an API error body", async () => {
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new DOMException("Download cancelled", "AbortError"));
      },
    }),
    { status: 409, headers: { "content-type": "application/json" } },
  );
  await assert.rejects(readResponseErrorDetails(response), {
    name: "AbortError",
  });
});

void test("coalesces in-flight session restores and refreshes after completion", async () => {
  let fetchCount = 0;
  let releaseFetch: (() => void) | undefined;
  const session = {
    id: "restored-session",
    providerId: "plex",
    expiresAt: "2026-10-04T00:00:00Z",
  };
  await withMockedFetch(
    async (input) => {
      assert.equal(input, "/api/session");
      fetchCount += 1;
      await new Promise<void>((resolve) => {
        releaseFetch = resolve;
      });
      return jsonResponse({ session });
    },
    async () => {
      const first = cliparrClient.getSession();
      const second = cliparrClient.getSession();
      assert.equal(first, second);
      assert.equal(fetchCount, 1);
      releaseFetch?.();
      assert.deepEqual(await first, session);
      assert.deepEqual(await second, session);
      const next = cliparrClient.getSession();
      assert.equal(fetchCount, 2);
      releaseFetch?.();
      assert.deepEqual(await next, session);
    },
  );
});

void test("failed session restores reject all callers and allow a new request", async () => {
  let fetchCount = 0;
  await withMockedFetch(
    async () => {
      fetchCount += 1;
      if (fetchCount === 1) {
        return jsonResponse(
          {
            error: {
              code: "not_authenticated",
              message: "Sign in with a provider first",
            },
          },
          { status: 401 },
        );
      }
      return jsonResponse({
        session: {
          id: "new-session",
          providerId: "plex",
          expiresAt: "2026-10-04T00:00:00Z",
        },
      });
    },
    async () => {
      const first = cliparrClient.getSession();
      const second = cliparrClient.getSession();
      assert.equal(first, second);
      const results = await Promise.allSettled([first, second]);
      assert.deepEqual(
        results.map((result) => result.status),
        ["rejected", "rejected"],
      );
      assert.equal(fetchCount, 1);
      const restored = await cliparrClient.getSession();
      assert.equal(restored.id, "new-session");
      assert.equal(fetchCount, 2);
    },
  );
});
