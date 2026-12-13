import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";

import { waitForOfflineEditor } from "#tests/local-editor-offline.mjs";

export async function checkLocalEditor(browser, url, fixture) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
  });
  try {
    await context.addInitScript(() => {
      // Exercise the same ID generation available on HTTP self-hosted installs.
      Object.defineProperty(globalThis.crypto, "randomUUID", {
        value: undefined,
      });
      Reflect.deleteProperty(globalThis, "showSaveFilePicker");
      Reflect.deleteProperty(globalThis, "showOpenFilePicker");
    });
    const page = await context.newPage();
    const unexpected = [];
    const origin = new URL(url).origin;
    context.on("request", (request) => {
      const target = new URL(request.url());
      if (
        ["http:", "https:"].includes(target.protocol) &&
        (target.origin !== origin ||
          !target.pathname.startsWith("/try/") ||
          request.method() !== "GET")
      ) {
        unexpected.push(request.url());
      }
    });
    await page.goto(url);
    await waitForOfflineEditor(page);
    await context.setOffline(true);
    await page.reload();
    const fixtureMetadata = await stat(fixture);
    const transfer = await page.evaluateHandle(
      ({ bytes, lastModified }) => {
        const data = new globalThis.DataTransfer();
        data.items.add(
          new File([Uint8Array.from(bytes)], "aac.mp4", {
            type: "video/mp4",
            lastModified,
          }),
        );
        return data;
      },
      {
        bytes: [...(await readFile(fixture))],
        lastModified: fixtureMetadata.mtimeMs,
      },
    );
    await page
      .getByText("Drop a video file here")
      .dispatchEvent("drop", { dataTransfer: transfer });
    await transfer.dispose();
    await page
      .getByRole("button", { name: "Play preview", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Pause preview", exact: true })
      .click();
    const start = page.getByRole("slider", { name: "Clip start" });
    await start.press("ArrowRight");
    await start.press("ArrowRight");

    const pickSubtitle = async (name, text) => {
      await page.getByRole("button", { name: "Subtitle options" }).click();
      const chooser = page.waitForEvent("filechooser");
      await page
        .getByRole("menuitem", { name: "Import subtitle file…" })
        .click();
      const picker = await chooser;
      await picker.setFiles({ name, mimeType: "", buffer: Buffer.from(text) });
    };
    const assertCue = async (text, startTime, endTime) => {
      await page.waitForFunction(
        (expected) => {
          const sessionId = globalThis.location.hash.split("/").at(-1);
          const drafts = JSON.parse(
            localStorage.getItem("cliparr.editor.drafts.v2") ?? "[]",
          );
          const draft = drafts.find(
            (candidate) => candidate.sessionId === sessionId,
          );
          const cues = draft?.subtitles.cues;
          return (
            cues?.length === 1 &&
            cues[0].text === expected.text &&
            cues[0].startTime === expected.startTime &&
            cues[0].endTime === expected.endTime
          );
        },
        { text, startTime, endTime },
      );
    };
    await pickSubtitle(
      "captions.SRT",
      "\uFEFF1\r\n00:00:00,300 --> 00:00:00,700\r\nSRT caption\r\n",
    );
    await assertCue("SRT caption", 0.3, 0.7);
    await pickSubtitle(
      "replacement.vtt",
      "WEBVTT\n\n00:00.750 --> 00:00.950\nVTT caption\n",
    );
    await page.getByRole("button", { name: "Replace cues" }).click();
    await assertCue("VTT caption", 0.75, 0.95);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await assertCue("SRT caption", 0.3, 0.7);
    await pickSubtitle("empty.vtt", "WEBVTT\n");
    await page.getByRole("button", { name: "Replace cues" }).click();
    await page.getByText("No subtitles found in this file.").waitFor();
    await assertCue("SRT caption", 0.3, 0.7);

    for (const [name, data, message] of [
      [
        "outside.srt",
        "1\n00:10:00,000 --> 00:10:01,000\nOutside",
        "No captions overlap this video.",
      ],
      ["unsupported.txt", "bad", "Choose an SRT or WebVTT subtitle file."],
      [
        "encoding.srt",
        Buffer.from([255, 254, 0x31, 0]),
        "Save the subtitle file as UTF-8 and try again.",
      ],
    ]) {
      await pickSubtitle(name, data);
      await page.getByRole("button", { name: "Replace cues" }).click();
      await page.getByText(message).waitFor();
      await assertCue("SRT caption", 0.3, 0.7);
    }

    // Large inputs with few cues should retain the same parsing behavior.
    await pickSubtitle(
      "large.srt",
      `${"\n".repeat(
        2 * 1024 * 1024,
      )}1\n00:00:00,300 --> 00:00:00,700\nLarge caption\n`,
    );
    await page.getByRole("button", { name: "Replace cues" }).click();
    await assertCue("Large caption", 0.3, 0.7);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await assertCue("SRT caption", 0.3, 0.7);

    await page.reload();
    await page.getByRole("button", { name: "Open Video", exact: true }).click();
    await page.locator('input[type="file"]').setInputFiles(fixture);
    await assertCue("SRT caption", 0.3, 0.7);
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export MP4", exact: true }).click();
    const download = await downloading;
    const output = await readFile(await download.path());
    // The fixture has solid-color frames. White pixels identify the burned-in text.
    const pixels = await page.evaluate(
      async (bytes) => {
        const objectUrl = URL.createObjectURL(
          new Blob([Uint8Array.from(bytes)], { type: "video/mp4" }),
        );
        const video = globalThis.document.createElement("video");
        try {
          const loaded = new Promise((resolve, reject) => {
            video.addEventListener("loadedmetadata", resolve);
            video.addEventListener("error", reject, { once: true });
          });
          video.src = objectUrl;
          await loaded;
          const canvas = globalThis.document.createElement("canvas");
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const context_ = canvas.getContext("2d", {
            willReadFrequently: true,
          });
          const counts = [];
          for (const time of [0.1, 0.5, 0.85]) {
            const seeked = new Promise((resolve) => {
              video.addEventListener("seeked", resolve, { once: true });
            });
            video.currentTime = time;
            await seeked;
            context_.drawImage(video, 0, 0);
            const data = context_.getImageData(
              0,
              0,
              canvas.width,
              canvas.height,
            ).data;
            let white = 0;
            for (let index = 0; index < data.length; index += 4) {
              if (
                data[index] > 180 &&
                data[index + 1] > 180 &&
                data[index + 2] > 180
              ) {
                white++;
              }
            }
            counts.push(white);
          }
          return counts;
        } finally {
          video.removeAttribute("src");
          video.load();
          URL.revokeObjectURL(objectUrl);
        }
      },
      [...output],
    );
    assert.equal(pixels[0], 0);
    assert.ok(pixels[1] > 0, `Expected burned-in subtitle, got ${pixels}`);
    assert.equal(pixels[2], 0);
    assert.deepEqual(unexpected, []);
  } finally {
    await context.close();
  }
}
