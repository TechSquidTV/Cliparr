import { useEffect, useRef } from "react";

import {
  type EditorShortcutCommand,
  resolveEditorShortcutCommand,
} from "@/components/editor/editorShortcutCommands";

interface UseEditorKeyboardShortcutsProperties {
  findSubtitles?: () => void;
  deleteSubtitle?: () => void;
  undo?: () => void;
  redo?: () => void;
  togglePlay: () => void;
  markIn?: () => void;
  markOut?: () => void;
  jumpToIn?: () => void;
  jumpToOut?: () => void;
  seekBackwardLarge?: () => void;
  seekForwardLarge?: () => void;
  seekBackwardSmall?: () => void;
  seekForwardSmall?: () => void;
  stepFrameBackward?: () => void;
  stepFrameForward?: () => void;
  zoomOut?: () => void;
  zoomIn?: () => void;
}

export function useEditorKeyboardShortcuts({
  togglePlay,
  findSubtitles,
  deleteSubtitle,
  undo,
  redo,
  markIn,
  markOut,
  jumpToIn,
  jumpToOut,
  seekBackwardLarge,
  seekForwardLarge,
  seekBackwardSmall,
  seekForwardSmall,
  stepFrameBackward,
  stepFrameForward,
  zoomOut,
  zoomIn,
}: UseEditorKeyboardShortcutsProperties) {
  const commandHandlersReference = useRef<
    Partial<Record<EditorShortcutCommand, () => void>>
  >({});

  useEffect(() => {
    commandHandlersReference.current = {
      "find-subtitles": findSubtitles,
      "delete-subtitle": deleteSubtitle,
      undo,
      redo,
      "toggle-play": togglePlay,
      "mark-in": markIn,
      "mark-out": markOut,
      "jump-to-in": jumpToIn,
      "jump-to-out": jumpToOut,
      "seek-backward-large": seekBackwardLarge,
      "seek-forward-large": seekForwardLarge,
      "seek-backward-small": seekBackwardSmall,
      "seek-forward-small": seekForwardSmall,
      "step-frame-backward": stepFrameBackward,
      "step-frame-forward": stepFrameForward,
      "zoom-out": zoomOut,
      "zoom-in": zoomIn,
    };
  });

  useEffect(() => {
    const pressedCodes = new Set<string>();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || isEditorDialogOpen()) {
        return;
      }

      const command = resolveEditorShortcutCommand({
        code: event.code,
        repeat: event.repeat,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        pressedCodes,
      });
      if (
        isInteractiveKeyboardTarget(
          event.target,
          command === "undo" ||
            command === "redo" ||
            command === "find-subtitles",
        )
      ) {
        return;
      }
      pressedCodes.add(event.code);
      const handler = command
        ? commandHandlersReference.current[command]
        : undefined;

      if (!handler) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      handler();
    }

    function handleKeyUp(event: KeyboardEvent) {
      pressedCodes.delete(event.code);
    }

    function handleBlur() {
      pressedCodes.clear();
    }

    globalThis.addEventListener("keydown", handleKeyDown);
    globalThis.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);

    return () => {
      globalThis.removeEventListener("keydown", handleKeyDown);
      globalThis.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, []);
}

function isInteractiveKeyboardTarget(
  target: EventTarget | null,
  allowButtonFocus: boolean,
) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  if (target.isContentEditable) {
    return true;
  }

  return (
    (!allowButtonFocus &&
      Boolean(
        target.closest(
          'button, a[href], [role="button"], [role="switch"], [role="checkbox"], [role="radio"], [role="tab"]',
        ),
      )) ||
    Boolean(
      target.closest(
        'input, textarea, select, [contenteditable="true"], [role="slider"], [role="scrollbar"], [role="menu"], [role="menubar"], [role^="menuitem"], [role="listbox"], [role="option"], [role="combobox"], [role="dialog"], [role="alertdialog"], dialog',
      ),
    )
  );
}

function isEditorDialogOpen() {
  if (typeof document === "undefined") {
    return false;
  }

  return [
    ...document.querySelectorAll<HTMLElement>(
      '[role="dialog"], [role="alertdialog"], dialog[open]',
    ),
  ].some((dialog) => dialog.getClientRects().length > 0);
}
