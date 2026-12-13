import assert from "node:assert/strict";

async function checkPausedSubtitlePreview({ browser, url }) {
  for (const time of [1.05, 1]) {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 900 },
      reducedMotion: "reduce",
    });
    try {
      await page.goto(`${url}?fixture=subtitle-frame&time=${time}`);
      const add = page.getByRole("button", {
        name: "Add subtitle",
        exact: true,
      });
      await page.waitForFunction(() => {
        const button = [...globalThis.document.querySelectorAll("button")].find(
          (element) => element.textContent === "Add subtitle",
        );
        return button && !button.disabled;
      });
      const overlay = page.locator(
        '[data-editor-picture] canvas[aria-hidden="true"]',
      );
      const readOverlay = () =>
        overlay.evaluateHandle((canvas) =>
          canvas
            .getContext("2d")
            .getImageData(0, 0, canvas.width, canvas.height),
        );
      const waitForOverlay = (expected, matches = true) =>
        page.waitForFunction(
          ({ image, matches }) => {
            const canvas = globalThis.document.querySelector(
              '[data-editor-picture] canvas[aria-hidden="true"]',
            );
            const pixels = canvas
              .getContext("2d")
              .getImageData(0, 0, canvas.width, canvas.height).data;
            // Canvas readback can change rasterization paths and round by one.
            const equal =
              canvas.width === image.width &&
              canvas.height === image.height &&
              pixels.every(
                (value, index) => Math.abs(value - image.data[index]) <= 1,
              );
            return equal === matches;
          },
          { image: expected, matches },
        );
      const waitForOverlayContent = (expected) =>
        page.waitForFunction((hasContent) => {
          const canvas = globalThis.document.querySelector(
            '[data-editor-picture] canvas[aria-hidden="true"]',
          );
          const pixels =
            canvas.width && canvas.height
              ? canvas
                  .getContext("2d")
                  .getImageData(0, 0, canvas.width, canvas.height).data
              : [];
          return (
            pixels.some((value, index) => index % 4 === 3 && value > 0) ===
            hasContent
          );
        }, expected);
      await waitForOverlayContent(false);
      await add.click();
      assert.equal(
        await page
          .getByRole("textbox", {
            name: "Edit subtitle cue in point",
            exact: true,
          })
          .inputValue(),
        "0:01.00",
      );
      await waitForOverlayContent(true);
      const created = await readOverlay();
      const text = page.getByRole("textbox", {
        name: "Subtitle text",
        exact: true,
      });
      await text.fill("Edited while paused");
      await waitForOverlay(created, false);
      await waitForOverlayContent(true);
      const edited = await readOverlay();
      assert.equal(
        await page
          .getByRole("button", { name: "Play preview", exact: true })
          .count(),
        1,
      );
      const undo = page.getByRole("button", { name: "Undo", exact: true });
      await undo.click();
      await waitForOverlay(created);
      await undo.click();
      // Clearing may retain the bitmap size; only visible pixels matter here.
      await waitForOverlayContent(false);
      assert.equal(await undo.isDisabled(), true, "Creation is one undo step");
      const redo = page.getByRole("button", { name: "Redo", exact: true });
      await redo.click();
      await redo.click();
      await waitForOverlay(edited);
    } finally {
      await page.close();
    }
  }
  process.stdout.write(
    "Passed paused subtitle creation and live text preview between/on frames\n",
  );
}

async function checkFinalFrame({ browser, url }) {
  const page = await browser.newPage();
  try {
    await page.goto(`${url}?fixture=final-frame`);
    const play = page.getByRole("button", {
      name: "Play preview",
      exact: true,
    });
    const waitForPicture = (final) =>
      page.waitForFunction((expectFinal) => {
        const canvas = globalThis.document.querySelector(
          "[data-editor-picture] > canvas",
        );
        if (!canvas || canvas.width !== 960) {
          return false;
        }
        const [r, g, b, a] = canvas
          .getContext("2d")
          .getImageData(16, 16, 1, 1).data;
        return a === 255 && (r > 200 && g < 50 && b < 50) === expectFinal;
      }, final);
    const checkEnd = async () => {
      await waitForPicture(true);
      await page
        .getByRole("button", {
          name: "Edit preview time: 0:04.00 of 0:04.00",
          exact: true,
        })
        .waitFor();
      await page
        .getByText("Loading preview frame…")
        .waitFor({ state: "hidden" });
    };

    await waitForPicture(false);
    await page.keyboard.press("Shift+o");
    await checkEnd();
    await play.click();
    await waitForPicture(false);
    await page
      .getByRole("button", { name: "Pause preview", exact: true })
      .waitFor();
    await play.waitFor();
    await checkEnd();
    await play.blur();
    await page.keyboard.press("Shift+i");
    await waitForPicture(false);
  } finally {
    await page.close();
  }
  process.stdout.write(
    "Passed final preview frame after seeking, replay, and playback completion\n",
  );
}

async function checkSubtitleSearch({ browser, url }) {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      viewport: { width: mobile ? 390 : 1280, height: 844 },
      isMobile: mobile,
      hasTouch: mobile,
      reducedMotion: "reduce",
    });
    try {
      await page.route("**/delayed-crop-subtitles.vtt", (route) =>
        route.fulfill({
          contentType: "text/vtt",
          body: `WEBVTT

00:00.000 --> 00:00.500
First line

00:01.000 --> 00:01.500
Second line

00:02.000 --> 00:02.500
Last line,

00:03.000 --> 00:03.500
end scene.
`,
        }),
      );
      await page.goto(`${url}?fixture=delayed-subtitles`);
      const trigger = page.getByRole("button", {
        name: mobile ? "Find in subtitles" : "Find",
        exact: true,
      });
      const focusSearch = async () => {
        if (mobile) {
          await trigger.click();
        } else {
          await page.keyboard.press("Control+f");
        }
        await input.and(page.locator(":focus")).waitFor();
      };
      const input = page.getByRole("combobox", { name: "Find in subtitles" });
      const time = (seconds) =>
        page.getByRole("button", {
          name: `Edit preview time: 0:0${seconds}.00 of 0:04.00`,
        });
      await trigger.waitFor();
      await time(0).waitFor();
      if (!mobile) {
        assert.equal(await input.count(), 0);
        assert.equal(await trigger.getAttribute("aria-expanded"), "false");
        const output = page.getByRole("switch", { name: "Show subtitles" });
        if (await output.isChecked()) {
          await output.click();
        }
      }
      await focusSearch();
      if (!mobile) {
        const transcript = page.getByRole("listbox", { name: "Transcript" });
        await transcript.getByRole("option").last().waitFor();
        assert.equal(await transcript.getByRole("option").count(), 4);
        await transcript.getByRole("option", { name: /First line/ }).click();
        await page.keyboard.press("Space");
        await transcript
          .locator('[aria-current="time"]')
          .filter({ hasText: "Second line" })
          .waitFor();
        await page.keyboard.press("Space");
        await transcript.getByRole("option", { name: /First line/ }).click();
        await time(0).waitFor();
        await focusSearch();
      }
      await page.keyboard.type("line");
      await page.getByText("3 matches").waitFor();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await time(1).waitFor();
      const workspace = page.locator(".editor-session:focus");
      await workspace.waitFor();
      await page.keyboard.press("o");
      assert.equal(await input.isVisible(), !mobile);
      await focusSearch();
      assert.equal(await input.inputValue(), "line");
      await page
        .getByRole("option", { selected: true, name: /Second line/ })
        .waitFor();
      await input.fill("missing");
      await page.getByText("No matches", { exact: true }).waitFor();
      await input.fill("LINE END");
      await page.getByRole("option", { name: /Last line, end scene/ }).click();
      await time(2).waitFor();
      await workspace.waitFor();
      if (!mobile) {
        await page
          .getByRole("option", { selected: true, name: /Last line/ })
          .waitFor();
        await page
          .getByRole("button", { name: "Collapse properties sidebar" })
          .click();
        assert.equal(await input.count(), 0);
      }
      await focusSearch();
      assert.equal(await input.inputValue(), "LINE END");
      await page.keyboard.press("Escape");
      await input.waitFor({ state: "hidden" });
      await time(2).waitFor();
      const checkRange = async (start, end) => {
        for (const [label, value] of [
          ["In", start],
          ["Out", end],
        ]) {
          if (mobile) {
            await page
              .getByText(`${label} ${value}`, { exact: true })
              .waitFor();
          } else {
            assert.equal(
              await page
                .getByLabel(`Edit ${label} time`, { exact: true })
                .inputValue(),
              `${value}.00`,
            );
          }
        }
      };
      const jump = async (phrase) => {
        await focusSearch();
        if (phrase) {
          await input.fill(phrase);
        }
        await input.press("Enter");
        await workspace.waitFor();
      };
      const preview = async (expectedTime) => {
        await page.keyboard.press("Space");
        await page.getByRole("button", { name: "Pause preview" }).waitFor();
        await page.getByRole("button", { name: expectedTime }).waitFor();
        await page.keyboard.press("Space");
      };
      await checkRange("0:00", "0:01");
      await jump();
      await preview(/preview time: 0:0[23]\./);
      await jump();
      await page.keyboard.press("i");
      await checkRange("0:02", "0:03");
      // An explicit jump to Out should preview the line instead of replaying In.
      await jump("end scene");
      await preview(/preview time: 0:03\./);
      await jump("second line");
      await page.keyboard.press("o");
      await checkRange("0:00", "0:01");
      if (!mobile) {
        await page.keyboard.press("Escape");
        await input.waitFor({ state: "detached" });
        assert.equal(await trigger.getAttribute("aria-expanded"), "false");
      }
    } finally {
      await page.close();
    }
  }
  process.stdout.write("Passed desktop and mobile subtitle search\n");
}

async function checkLongSubtitleSearch({ browser, url }) {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  try {
    const stamp = (seconds) =>
      new Date(seconds * 1000).toISOString().slice(11, 23);
    const lines = Array.from(
      { length: 2000 },
      (_, index) =>
        `${stamp(index * 4)} --> ${stamp(index * 4 + 2)}\nDialogue ${index + 1}\n\n`,
    ).join("");
    await page.route("**/delayed-crop-subtitles.vtt", (route) =>
      route.fulfill({
        contentType: "text/vtt",
        body: `WEBVTT\n\n${lines}`,
      }),
    );
    await page.goto(`${url}?fixture=delayed-subtitles&long`);
    await page.getByRole("button", { name: "Find", exact: true }).click();
    const input = page.getByRole("combobox", { name: "Find in subtitles" });
    await input.and(page.locator(":focus")).waitFor();
    const transcript = page.getByRole("listbox", { name: "Transcript" });
    const follow = page.getByRole("button", { name: "Follow playhead" });
    const current = transcript.locator('[aria-current="time"]');
    const seek = async (seconds) => {
      await page.getByRole("button", { name: /Edit preview time:/ }).click();
      const field = page.getByRole("textbox", {
        name: "Edit preview time",
        exact: true,
      });
      await field.fill(String(seconds));
      await field.press("Enter");
    };
    await current.filter({ hasText: /Dialogue 1$/ }).waitFor();
    assert.ok((await transcript.getByRole("option").count()) < 50);
    await seek(4000);
    await current.filter({ hasText: /Dialogue 1001$/ }).waitFor();
    const waitForVisibleSelection = () =>
      page.waitForFunction(() => {
        const line = globalThis.document.querySelector(
          '[role="option"][aria-selected="true"]',
        );
        const bounds = line
          ?.closest('[role="listbox"]')
          .getBoundingClientRect();
        return (
          line &&
          line.getBoundingClientRect().top >= bounds.top - 1 &&
          line.getBoundingClientRect().bottom <= bounds.bottom + 1
        );
      });
    await waitForVisibleSelection();
    await transcript.hover();
    await page.mouse.wheel(0, 850);
    await page
      .getByRole("button", { name: "Follow playhead", pressed: false })
      .waitFor();
    await seek(0);
    assert.ok(await transcript.evaluate((element) => element.scrollTop > 1000));
    await follow.click();
    await page.waitForFunction(
      () => globalThis.document.querySelector('[role="listbox"]').scrollTop < 2,
    );
    await input.fill("dialogue");
    await page.getByText("2000 matches").waitFor();
    assert.ok((await page.getByRole("option").count()) < 50);
    await input.press("ArrowUp");
    await page
      .getByRole("option", { name: /Dialogue 2000$/, selected: true })
      .waitFor();
    await waitForVisibleSelection();
    await input.press("ArrowDown");
    await page
      .getByRole("option", { name: /Dialogue 1$/, selected: true })
      .waitFor();
    await waitForVisibleSelection();
    await input.press("ArrowDown");
    await page
      .getByRole("option", { name: /Dialogue 2$/, selected: true })
      .waitFor();
    await page
      .locator('[role="option"][aria-current="time"]')
      .filter({ hasText: /Dialogue 1$/ })
      .waitFor();
    await page
      .locator("aside")
      .getByRole("button", { name: "Subtitles", exact: true })
      .click();
    await input.waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Find", exact: true }).click();
    assert.equal(await input.inputValue(), "dialogue");
    await page.getByRole("button", { name: "Clear search" }).click();
    assert.equal(await input.inputValue(), "");
    await transcript.waitFor();
    await current.filter({ hasText: /Dialogue 1$/ }).waitFor();
  } finally {
    await page.close();
  }
}

export async function checkEditorReviewRegressions({ browser, url }) {
  await checkSubtitleSearch({ browser, url });
  await checkLongSubtitleSearch({ browser, url });
  await checkFinalFrame({ browser, url });
  await checkPausedSubtitlePreview({ browser, url });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/delayed-crop-subtitles.vtt", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({
        error: { message: "Import failed for review test" },
      }),
    }),
  );
  await page.goto(`${url}?fixture=delayed-subtitles`);
  const importError = page.getByText("Import failed for review test", {
    exact: true,
  });
  await importError.waitFor();
  const find = page.getByRole("button", { name: "Find", exact: true });
  assert.equal(await find.isDisabled(), true);
  assert.equal(
    await page.getByRole("combobox", { name: "Find in subtitles" }).count(),
    0,
  );
  await page.getByRole("button", { name: "Add subtitle", exact: true }).click();
  const text = page.getByRole("textbox", {
    name: "Subtitle text",
    exact: true,
  });
  await text.fill("   ");
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await undo.focus();
  await page.getByText(/Blank text was not saved/).waitFor();
  assert.ok(
    await importError.isVisible(),
    "Import and text errors remain independently visible",
  );
  const banner = await importError.locator("..").boundingBox();
  const history = await undo.boundingBox();
  assert.ok(
    banner && history && banner.y >= history.y + history.height,
    "Subtitle feedback does not overlay desktop history controls",
  );
  await undo.click();
  const redo = page.getByRole("button", { name: "Redo", exact: true });
  assert.equal(
    await redo.isEnabled(),
    true,
    "Undo remains usable while an error is visible",
  );
  await redo.click();
  await page
    .getByRole("button", { name: "Dismiss subtitle messages", exact: true })
    .click();
  await importError.waitFor({ state: "detached" });
  assert.equal(await page.getByText(/Blank text was not saved/).count(), 0);

  const selectCue = async () => {
    const timeline = await page
      .locator("[data-editor-timeline-viewport]")
      .boundingBox();
    const rail = await page
      .getByRole("button", { name: "Subtitle tools", exact: true })
      .boundingBox();
    assert.ok(timeline && rail);
    await page.mouse.click(timeline.x + 60, rail.y + rail.height / 2);
    // Activation runs on the next animation frame after selection.
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          globalThis.requestAnimationFrame(() =>
            globalThis.requestAnimationFrame(resolve),
          );
        }),
    );
  };
  await selectCue();
  assert.equal(
    await text.inputValue(),
    "New subtitle",
    "Dismissing feedback preserves the cue",
  );
  await page
    .getByRole("button", { name: "Collapse properties sidebar", exact: true })
    .click();
  await selectCue();
  await page.locator(".timeline-clip-interaction-layer").focus();
  await page.keyboard.press("Enter");
  assert.equal(
    await page
      .getByRole("button", { name: "Expand properties sidebar", exact: true })
      .count(),
    1,
    "Desktop cue selection keeps the inspector collapsed",
  );
  await page
    .getByRole("button", { name: "Subtitle tools", exact: true })
    .click();
  await text.waitFor();
  await page.getByRole("button", { name: "Crop video", exact: true }).click();
  await page.locator("cropper-selection").waitFor();
  await selectCue();
  await page.locator(".timeline-clip-interaction-layer").focus();
  await page.keyboard.press("Enter");
  assert.equal(
    await page.locator("main").getAttribute("data-crop-editing"),
    "true",
    "Desktop cue selection preserves crop mode",
  );
  await page.getByRole("button", { name: "Done", exact: true }).click();

  for (const mobileStart of [false, true]) {
    for (const reset of [false, true]) {
      const desktopLauncher = reset ? "Reset draft" : "Shortcuts";
      await page.setViewportSize(
        mobileStart
          ? { width: 402, height: 874 }
          : { width: 1280, height: 900 },
      );
      if (mobileStart) {
        await page
          .getByRole("button", { name: "More editor options", exact: true })
          .click();
      }
      await page
        .getByRole("button", {
          name: desktopLauncher,
          exact: true,
        })
        .click();
      const dialog = page.getByRole("dialog", {
        name: reset ? "Reset draft?" : "Editor shortcuts",
        exact: true,
      });
      await dialog.waitFor();
      const handle = await dialog.elementHandle();
      const close = dialog.getByRole("button", {
        name: reset ? "Cancel" : "Close shortcut help",
        exact: true,
      });
      await close.focus();
      for (const mobile of [!mobileStart, mobileStart, !mobileStart]) {
        await page.setViewportSize(
          mobile ? { width: 402, height: 874 } : { width: 1280, height: 900 },
        );
        await page.waitForFunction(
          (mobile) =>
            Boolean(
              globalThis.document.querySelector(
                '[aria-label="More editor options"]',
              ),
            ) === mobile,
          mobile,
        );
        assert.ok(
          await handle.evaluate((element) => element.isConnected),
          "Responsive changes preserve the dialog host",
        );
        assert.ok(
          await close.evaluate(
            (element) => element === globalThis.document.activeElement,
          ),
          "Responsive changes preserve dialog focus",
        );
      }
      await close.click();
      await dialog.waitFor({ state: "detached" });
      const launcher = page.getByRole("button", {
        name: mobileStart ? desktopLauncher : "More editor options",
        exact: true,
      });
      assert.ok(
        await launcher.evaluate(
          (element) => element === globalThis.document.activeElement,
        ),
        "Closing restores focus to the current layout launcher",
      );
    }
  }
  assert.deepEqual(errors, []);
  await page.close();
  process.stdout.write(
    "Passed review regressions: feedback, desktop selection, responsive dialogs\n",
  );
}
