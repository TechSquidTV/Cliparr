import {
  compactLogFields,
  logDurationFields,
  logErrorFields,
  logEventFields,
  warnWithError,
} from "@cliparr/shared/logging";
import {
  type PlaybackSubtitleTrack,
  SUBTITLE_IMPORT_TIMEOUT_MS,
  subtitleTrackSupportsBurnIn,
} from "@cliparr/shared/providers";
import { useEffect, useState } from "react";

import { readResponseErrorDetails } from "@/api/responseError";
import { parseSubtitleTextAsync } from "@/lib/subtitles/parseSubtitleTextAsync";
import { subtitleTrackUnavailableMessage } from "@/lib/subtitles/selectPreferredSubtitleTrack";
import type { SubtitleCue } from "@/lib/subtitles/types";
import { getFrontendLogger } from "@/logging";

export type SubtitleImportSource = File | PlaybackSubtitleTrack;

interface UseSubtitleCuesOptions {
  source: SubtitleImportSource | null;
  providerId: string;
}

const logger = getFrontendLogger(["editor", "subtitle"]);

function subtitleTrackLogFields(
  track: PlaybackSubtitleTrack,
  providerId: string,
) {
  return compactLogFields({
    "provider.id": providerId,
    "subtitle.track.id": track.streamId,
    "subtitle.track.index": track.index,
    "subtitle.format": track.contentFormat,
    "subtitle.codec": track.codec,
    "subtitle.text": track.isText,
    "subtitle.external": track.isExternal,
  });
}

async function readSubtitleSource(
  source: SubtitleImportSource,
  providerId: string,
  signal: AbortSignal,
): Promise<
  | { ok: true; text: string; format?: string }
  | { ok: false; status: number; message: string }
> {
  if (source instanceof File) {
    const format = source.name.split(".").at(-1)?.toLowerCase();
    if (format !== "srt" && format !== "vtt") {
      throw new Error("Choose an SRT or WebVTT subtitle file.");
    }
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(
        await source.arrayBuffer(),
      );
    } catch (error) {
      if (error instanceof TypeError) {
        throw new Error("Save the subtitle file as UTF-8 and try again.", {
          cause: error,
        });
      }
      throw error;
    }
    return { ok: true, text, format };
  }

  if (!source.contentUrl || !subtitleTrackSupportsBurnIn(source)) {
    throw new Error(
      subtitleTrackUnavailableMessage(source, providerId) ??
        "This subtitle track is not supported.",
    );
  }
  const response = await fetch(source.contentUrl, { signal });
  if (!response.ok) {
    const error = await readResponseErrorDetails(response);
    return {
      ok: false,
      status: response.status,
      message:
        error.message ?? `Could not load subtitles (${response.status}).`,
    };
  }
  return {
    ok: true,
    text: await response.text(),
    format: source.contentFormat,
  };
}

export function useSubtitleCues({
  source,
  providerId,
}: UseSubtitleCuesOptions) {
  const [result, setResult] = useState<
    | { source: SubtitleImportSource; cues: SubtitleCue[] }
    | { source: SubtitleImportSource; error: string }
    | null
  >(null);

  useEffect(() => {
    setResult(null);
    if (!source) {
      return;
    }
    let cancelled = false;
    const abortController = new AbortController();
    const timeout = globalThis.setTimeout(() => {
      abortController.abort();
    }, SUBTITLE_IMPORT_TIMEOUT_MS);

    async function loadSubtitleCues(input: SubtitleImportSource) {
      const startedAt = Date.now();
      const fields =
        input instanceof File
          ? { "subtitle.source": "file" }
          : {
              "subtitle.source": "provider",
              ...subtitleTrackLogFields(input, providerId),
            };
      try {
        const result = await readSubtitleSource(
          input,
          providerId,
          abortController.signal,
        );
        if (cancelled) {
          return;
        }

        if (!result.ok) {
          logger.warn("Could not load subtitle cues.", {
            ...logEventFields("editor.subtitle.load", "failure"),
            ...logDurationFields(startedAt),
            ...fields,
            "subtitle.timeout": false,
            "http.status_code": result.status,
            "error.name": "SubtitleDownloadFailure",
            "error.message": result.message,
          });
          setResult({ source: input, error: result.message });
          return;
        }

        const parsedSubtitleCues = await parseSubtitleTextAsync(
          result.text,
          result.format,
          abortController.signal,
        );
        if (cancelled) {
          return;
        }
        if (parsedSubtitleCues.length === 0) {
          const label = input instanceof File ? "file" : "track";
          setResult({
            source: input,
            error: `No subtitles found in this ${label}.`,
          });
          return;
        }
        setResult({ source: input, cues: parsedSubtitleCues });
        logger.info("Subtitle cues loaded.", {
          ...logEventFields("editor.subtitle.load", "success"),
          ...logDurationFields(startedAt),
          ...fields,
          "subtitle.cue.count": parsedSubtitleCues.length,
        });
      } catch (error) {
        if (cancelled || abortController.signal.aborted) {
          if (!cancelled) {
            setResult({
              source: input,
              error: "Subtitles timed out. Try again.",
            });
            logger.warn("Subtitle cue load timed out.", {
              ...logEventFields("editor.subtitle.load", "failure"),
              ...logDurationFields(startedAt),
              ...fields,
              "subtitle.timeout": true,
              "subtitle.timeout.ms": SUBTITLE_IMPORT_TIMEOUT_MS,
            });
          }
          return;
        }

        warnWithError(logger, error, "Could not load subtitle cues.", {
          ...logEventFields("editor.subtitle.load", "failure"),
          ...logDurationFields(startedAt),
          ...logErrorFields(error),
          ...fields,
          "subtitle.timeout": false,
        });
        setResult({
          source: input,
          error:
            error instanceof Error
              ? error.message
              : "Could not load subtitles.",
        });
      }
    }

    void loadSubtitleCues(source);

    return () => {
      cancelled = true;
      globalThis.clearTimeout(timeout);
      abortController.abort();
    };
  }, [providerId, source]);

  return result?.source === source ? result : null;
}
