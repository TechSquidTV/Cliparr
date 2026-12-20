import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { createSecureServer } from "node:http2";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import test from "node:test";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { constants, deflateRawSync } from "node:zlib";

import { readLiveWebSocket } from "@/providers/shared/liveWebSocket";
import { createDeferred } from "#test/deferred";
import { acceptTestWebSocket } from "#test/webSocketFixtures";

const authorization = 'MediaBrowser Token="private"';

function acceptJellyfinSocket(request: IncomingMessage, socket: Duplex) {
  assert.equal(request.url, "/jellyfin/socket");
  assert.equal(request.headers.authorization, authorization);
  return acceptTestWebSocket(request, socket);
}

void test(
  "live WebSocket retries over HTTP/1.1 when an HTTP/2 proxy lacks Extended CONNECT",
  { timeout: 5000 },
  async (context) => {
    using directory = mkdtempDisposableSync(
      path.join(tmpdir(), "cliparr-wss-"),
    );
    const keyPath = path.join(directory.path, "key.pem");
    const cert = execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-subj",
        "/CN=validated.example",
        "-addext",
        "subjectAltName=DNS:validated.example",
        "-keyout",
        keyPath,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const originalAuthorities = getCACertificates();
    context.after(() => setDefaultCACertificates(originalAuthorities));
    setDefaultCACertificates([cert]);

    await using server = createSecureServer({
      key: readFileSync(keyPath),
      cert,
      allowHTTP1: true,
      settings: { enableConnectProtocol: false },
    });
    const protocols: string[] = [];
    server.on("secureConnection", (socket) => {
      assert.ok(socket.alpnProtocol);
      protocols.push(socket.alpnProtocol);
    });
    server.on("upgrade", (request: IncomingMessage, socket: Duplex) => {
      const send = acceptJellyfinSocket(request, socket);
      send('{"MessageType":"Sessions","Data":[]}');
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const controller = new AbortController();
    let received = "";
    await readLiveWebSocket({
      url: new URL(`wss://validated.example:${address.port}/jellyfin/socket`),
      addresses: ["127.0.0.1"],
      headers: new Headers({ authorization }),
      signal: AbortSignal.any([controller.signal, context.signal]),
      onOpen() {},
      onMessage(text) {
        received = text;
        controller.abort();
      },
    });
    assert.deepEqual(protocols, ["h2", "http/1.1"]);
    assert.equal(received, '{"MessageType":"Sessions","Data":[]}');
  },
);

for (const scenario of [
  { hostname: "127.0.0.1", silent: false },
  { hostname: "validated.example", silent: false },
  { hostname: "127.0.0.1", silent: true },
]) {
  const { hostname, silent } = scenario;
  void test(
    `live WebSocket pins ${hostname} and terminates ${silent ? "stalled" : "cancelled"} connections`,
    { timeout: 5000 },
    async () => {
      const server = createServer();
      const controller = new AbortController();
      let received = "";
      const peerClosed = createDeferred<void>();
      server.on("upgrade", (request, socket) => {
        const send = acceptJellyfinSocket(request, socket);
        if (!silent) {
          send('{"ready":true}');
        }
        socket.on("close", () => {
          peerClosed.resolve();
        });
      });
      server.listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => {
        server.once("listening", resolve);
      });
      const address = server.address();
      assert.ok(address && typeof address === "object");
      try {
        const watching = readLiveWebSocket({
          url: new URL(`ws://${hostname}:${address.port}/jellyfin/socket`),
          addresses: hostname === "127.0.0.1" ? [] : ["127.0.0.1"],
          headers: new Headers({ authorization }),
          signal: controller.signal,
          receiveTimeoutMs: 40,
          onOpen() {},
          onMessage(text) {
            received = text;
            controller.abort();
          },
        });
        if (silent) {
          await assert.rejects(watching, /stopped responding/);
        } else {
          await watching;
          assert.equal(received, '{"ready":true}');
        }
        await peerClosed.promise;
      } finally {
        controller.abort();
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
        });
      }
    },
  );
}

for (const scenario of [
  "announced payload",
  "fragmented payload",
  "fragment count",
  "compressed payload",
] as const) {
  void test(
    `live WebSocket rejects excessive ${scenario} at the transport`,
    { timeout: 5000 },
    async (context) => {
      const server = createServer();
      const controller = new AbortController();
      let delivered = false;
      server.on("upgrade", (request, socket) => {
        const send = acceptTestWebSocket(request, socket, {
          compression: scenario === "compressed payload",
        });
        if (scenario === "announced payload") {
          // No body: reject the declared size without waiting to buffer it.
          const header = Buffer.alloc(10);
          header[0] = 0x81;
          header[1] = 127;
          header.writeBigUInt64BE(BigInt(4 * 1024 * 1024 + 1), 2);
          socket.write(header);
        } else if (scenario === "compressed payload") {
          const payload = deflateRawSync(
            Buffer.alloc(4 * 1024 * 1024 + 1, 0x61),
            {
              finishFlush: constants.Z_SYNC_FLUSH,
            },
          ).subarray(0, -4);
          send(payload, 0x81 | 0x40); // Final text frame with compression (RSV1).
        } else {
          const payload = Buffer.alloc(
            scenario === "fragment count" ? 1 : 65_535,
            0x61,
          );
          const count = scenario === "fragment count" ? 1025 : 65;
          for (let index = 0; index < count; index++) {
            // Never send FIN, so application-level message checks cannot run.
            send(payload, index === 0 ? 0x01 : 0x00);
          }
        }
      });
      server.listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => {
        server.once("listening", resolve);
      });
      const address = server.address();
      assert.ok(address && typeof address === "object");
      try {
        await assert.rejects(
          readLiveWebSocket({
            url: new URL(`ws://127.0.0.1:${address.port}`),
            addresses: [],
            headers: new Headers(),
            signal: AbortSignal.any([controller.signal, context.signal]),
            onOpen() {},
            onMessage() {
              delivered = true;
            },
          }),
          /Live connection (failed|closed)/,
        );
        assert.equal(delivered, false);
      } finally {
        controller.abort();
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
        });
      }
    },
  );
}
