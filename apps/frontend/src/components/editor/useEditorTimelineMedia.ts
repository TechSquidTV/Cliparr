import { logDurationFields, logEventFields } from "@cliparr/shared/logging";
import {
  type ActiveLayerResult,
  compareRational,
  fromSeconds,
  type TimelineEngine,
  type TimelineMediaError,
  type TimelineMediaSyncAdapter,
  toSeconds,
  useTimelineMediaSync,
  useTimelinePlayheadTime,
} from "@techsquidtv/canvas-timeline";
import type {
  MediabunnySource,
  MediabunnySourceInput,
  MediabunnyTrackSelection,
  MediabunnyTrackSelectionContext,
} from "@techsquidtv/canvas-timeline-mediabunny-adapter";
import {
  useMediabunnyAdapter,
  useMediabunnyFrameTime,
} from "@techsquidtv/canvas-timeline-mediabunny-adapter/react";
import type { Input, InputVideoTrack } from "mediabunny";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  type EditorMediaSource,
  editorMediaSourcesEqual,
  type EditorSession,
} from "@/components/editor/editorMedia";
import {
  createEditorPreviewSourceLoader,
  type EditorExportMedia,
  type EditorMediaMetadata,
  editorPreviewFrameTime,
  resolveEditorExportMedia,
} from "@/components/editor/editorMediaLifecycle";
import {
  assessPreviewAudioTrack,
  buildPlaybackSourceCandidates,
  formatPlaybackSourceLabel,
  playbackAudioSelectionsEqual,
  type PlaybackFallbackInfo,
  type PlaybackSourceCandidate,
  playbackSourceCandidatesEqual,
  resolvePlaybackDuration,
  selectPreviewVideoTrack,
} from "@/components/editor/editorPlaybackSources";
import {
  DEFAULT_EDITOR_FRAME_STEP_SECONDS,
  frameStepSecondsFromFrameRate,
} from "@/components/editor/editorShortcutCommands";
import {
  EDITOR_MEDIA_SOURCE_ID,
  synchronizeEditorTimelineMedia,
} from "@/components/editor/editorTimelineEngine";
import { errorMessage } from "@/components/editor/editorUtilities";
import { probeMediaSource } from "@/convert/engine";
import { createCliparrInputFromSource } from "@/lib/export/mediabunny/mediabunnyInput";
import {
  fromSourceTimelineTime,
  getVideoTrackDimensions,
} from "@/lib/export/mediabunny/mediabunnyTrackAccess";
import { selectPreferredPairableAudioTrack } from "@/lib/export/selectPreferredAudioTrack";
import { getFrontendLogger } from "@/logging";
import type { PixelDimensions } from "#/lib/mediaDimensions";

const logger = getFrontendLogger(["editor", "playback"]);

const previewLayerSelectors = {
  visuals: { trackKind: "media", sourceId: EDITOR_MEDIA_SOURCE_ID },
  audio: { trackKind: "media", sourceId: EDITOR_MEDIA_SOURCE_ID },
} as const;
const loadMediabunny = () => import("mediabunny");
type PreviewLayer = keyof typeof previewLayerSelectors;

const mediaTrackKinds = ["media"] as const;

// Playback policy is captured when the transport starts. A completed clip
// replays from In, but a subtitle explicitly found at Out starts there.
function previewPlaybackOptions(
  engine: TimelineEngine,
  subtitleTarget: number | null,
) {
  const { inPoint, outPoint, duration } = engine.getState();
  const time = engine.getTime();
  const atEnd = Boolean(duration && compareRational(time, duration) >= 0);
  const atOut = Boolean(outPoint && compareRational(time, outPoint) === 0);
  const subtitleSeek = subtitleTarget === toSeconds(time);
  const replay = atEnd || (atOut && !subtitleSeek);
  const inRange =
    (!inPoint || compareRational(time, inPoint) >= 0) &&
    (!outPoint || compareRational(time, outPoint) < 0);
  // A subtitle jump may start playback outside the selection. Every other
  // seek keeps the range policy, so preview still snaps to In and stops at Out.
  return { replay, respectInOut: replay || inRange || !subtitleSeek };
}

interface LoadedMediaDetails {
  configurationId: symbol | null;
  exportMedia: EditorExportMedia | null;
  activeSourceLabel: string;
  exportFallbackSource?: EditorMediaSource;
  frameStepSeconds: number;
  hlsFallbackInfo: PlaybackFallbackInfo | null;
  previewVideoDimensions: PixelDimensions | null;
  timelineOffsetSeconds: number;
}

const initialMediaDetails: LoadedMediaDetails = {
  configurationId: null,
  exportMedia: null,
  activeSourceLabel: "",
  frameStepSeconds: DEFAULT_EDITOR_FRAME_STEP_SECONDS,
  hlsFallbackInfo: null,
  previewVideoDimensions: null,
  timelineOffsetSeconds: 0,
};

async function detectFrameStepSeconds(
  sourceVideoTrack: InputVideoTrack | null,
) {
  if (!sourceVideoTrack) {
    return DEFAULT_EDITOR_FRAME_STEP_SECONDS;
  }

  const stats = await sourceVideoTrack.computePacketStats(120, {
    skipLiveWait: true,
  });
  return frameStepSecondsFromFrameRate(stats.averagePacketRate);
}

async function prepareInput(
  input: Input,
  candidate: PlaybackSourceCandidate,
  session: EditorSession,
  previousTimelineOffsetSeconds?: number,
): Promise<EditorMediaMetadata & MediabunnyTrackSelection> {
  const {
    sourceVideoTrack,
    audioTracks,
    timelineOffsetSeconds,
    sourceTimelineEnd,
  } = await probeMediaSource(input, {
    selectedAudioTrack: session.selectedAudioTrack,
    timelineOffsetSeconds: previousTimelineOffsetSeconds,
    skipLiveWait: true,
  });
  // Preview decoding may need another track; keep source timing and dimensions
  // so browser codec support cannot change export alignment or eligibility.
  const { previewVideoTrack } = await selectPreviewVideoTrack(
    input,
    sourceVideoTrack,
  );
  const selectedPreviewAudioTrack = await selectPreferredPairableAudioTrack(
    previewVideoTrack,
    audioTracks,
    session.selectedAudioTrack,
  );
  const previewAudioAssessment = await assessPreviewAudioTrack(
    selectedPreviewAudioTrack,
  );
  const previewAudioTrack = previewAudioAssessment.track;

  if (!previewVideoTrack && !previewAudioTrack) {
    throw new Error("No browser-decodable audio or video track was found.");
  }

  const duration = resolvePlaybackDuration(
    candidate,
    fromSourceTimelineTime(sourceTimelineEnd, timelineOffsetSeconds),
    session.duration,
  );
  const [sourceVideoDimensions, previewVideoDimensions, frameStepSeconds] =
    await Promise.all([
      sourceVideoTrack
        ? getVideoTrackDimensions(sourceVideoTrack)
        : Promise.resolve(null),
      previewVideoTrack
        ? getVideoTrackDimensions(previewVideoTrack)
        : Promise.resolve(null),
      detectFrameStepSeconds(sourceVideoTrack).catch(
        () => DEFAULT_EDITOR_FRAME_STEP_SECONDS,
      ),
    ]);

  return {
    videoTrack: previewVideoTrack,
    audioTrack: previewAudioTrack,
    duration,
    frameStepSeconds,
    previewVideoDimensions,
    sourceVideoDimensions,
    timelineOffsetSeconds,
  };
}

export function useEditorTimelineMedia(
  session: EditorSession,
  engine: TimelineEngine,
) {
  const playheadTime = useTimelinePlayheadTime();
  const [details, setDetails] =
    useState<LoadedMediaDetails>(initialMediaDetails);
  const [playbackError, setPlaybackError] = useState("");
  const [volume, setVolume] = useState(0.8);
  const [muted, setMuted] = useState(false);
  const sessionReference = useRef(session);
  sessionReference.current = session;

  const nextCandidates = buildPlaybackSourceCandidates(
    session.hlsSource,
    session.directSource,
  );
  const candidatesReference = useRef(nextCandidates);
  if (
    !playbackSourceCandidatesEqual(candidatesReference.current, nextCandidates)
  ) {
    candidatesReference.current = nextCandidates;
  }
  const candidates = candidatesReference.current;
  const selectedAudioTrackReference = useRef(session.selectedAudioTrack);
  if (
    !playbackAudioSelectionsEqual(
      selectedAudioTrackReference.current,
      session.selectedAudioTrack,
    )
  ) {
    selectedAudioTrackReference.current = session.selectedAudioTrack;
  }
  const selectedAudioTrack = selectedAudioTrackReference.current;

  const mediaSource = useMemo(() => {
    const preparedInputs = new Map<number, EditorMediaMetadata>();
    const inputs = candidates.map<MediabunnySourceInput>((candidate) => ({
      kind: "input-factory",
      createInput: () =>
        createCliparrInputFromSource(candidate.source, {
          hls:
            candidate.label === "hls stream" || candidate.label === "hls url",
        }),
    }));
    const selectTracks = async ({
      input,
      sourceInput,
    }: MediabunnyTrackSelectionContext) => {
      const inputIndex = inputs.indexOf(sourceInput);
      const candidate = candidates[inputIndex];
      if (!candidate) {
        throw new Error("The preview source is no longer available.");
      }
      const prepared = await prepareInput(
        input,
        candidate,
        { ...sessionReference.current, selectedAudioTrack },
        preparedInputs.get(inputIndex)?.timelineOffsetSeconds,
      );
      const { videoTrack, audioTrack, ...metadata } = prepared;
      preparedInputs.set(inputIndex, metadata);
      return {
        videoTrack,
        audioTrack,
      };
    };
    const [input, ...fallbacks] = inputs;
    // These delivery candidates all represent the same Cliparr media item.
    const sources: readonly MediabunnySource[] = input
      ? [{ sourceId: EDITOR_MEDIA_SOURCE_ID, input, fallbacks }]
      : [];
    return {
      configurationId: Symbol(),
      startedAt: Date.now(),
      sources,
      selectTracks,
      preparedInputs,
    };
  }, [candidates, selectedAudioTrack]);
  const handleMediaError = useCallback((error: TimelineMediaError) => {
    setPlaybackError(error.message);
  }, []);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const adapter = useMediabunnyAdapter({
    canvas,
    mediabunny: loadMediabunny,
    sources: mediaSource.sources,
    selectTracks: mediaSource.selectTracks,
    audio: { muted, volume },
    audioTrackKinds: mediaTrackKinds,
    visualTrackKinds: mediaTrackKinds,
  });
  const previewTransport = useMemo<
    TimelineMediaSyncAdapter<PreviewLayer>
  >(() => {
    function layersForPreview(layers: ActiveLayerResult<PreviewLayer>) {
      const end = engine.getState().duration;
      if (
        layers.hasActiveClips ||
        !end ||
        end.v <= 0 ||
        compareRational(layers.time, end) !== 0
      ) {
        return layers;
      }
      // Clip intervals exclude their end. Sample the final timeline tick for
      // decoding while passing the exact end time to the transport.
      return engine.media.getActiveLayers({
        time: { v: end.v - 1, r: end.r },
        layers: previewLayerSelectors,
      });
    }
    return {
      getClockTime: adapter.getClockTime,
      startClock: adapter.startClock,
      stopClock: adapter.stopClock,
      setClockRate: adapter.setClockRate,
      requestClockActivation: adapter.requestClockActivation,
      onStatus: adapter.onStatus,
      seek: (time, layers) => adapter.seek(time, layersForPreview(layers)),
      syncLayers: (details) =>
        adapter.syncLayers({
          ...details,
          activeLayers: layersForPreview(details.activeLayers),
        }),
    };
  }, [adapter, engine]);
  const [subtitleTarget, setSubtitleTarget] = useState<number | null>(null);
  const { replay, respectInOut } = previewPlaybackOptions(
    engine,
    subtitleTarget,
  );
  const playbackOptions = useMemo(
    () => ({ respectInOut, loop: false }),
    [respectInOut],
  );
  const { pause, play, playing } = useTimelineMediaSync({
    adapter: previewTransport,
    ready: adapter.ready,
    layers: previewLayerSelectors,
    onError: handleMediaError,
    playbackOptions,
  });
  const previewRequest = useRef(0);
  const loadPreviewSource = useMemo(
    () => createEditorPreviewSourceLoader(adapter, EDITOR_MEDIA_SOURCE_ID),
    [adapter],
  );
  useEffect(() => {
    let cancelled = false;
    if (adapter.ready) {
      void loadPreviewSource().catch((error: Error) => {
        if (!cancelled) {
          setPlaybackError(errorMessage(error));
        }
      });
    }
    return () => {
      cancelled = true;
      previewRequest.current += 1;
    };
  }, [adapter, loadPreviewSource]);
  const renderedFrameTime = useMediabunnyFrameTime(adapter);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const connectCanvas = useCallback((canvas: HTMLCanvasElement | null) => {
    canvasRef.current = canvas;
    setCanvas(canvas);
  }, []);
  const sourceState = adapter.sourceStateById.get(EDITOR_MEDIA_SOURCE_ID);
  const preparedInput =
    sourceState?.status === "ready" && sourceState.selectedInputIndex !== null
      ? mediaSource.preparedInputs.get(sourceState.selectedInputIndex)
      : undefined;
  const exportMedia = resolveEditorExportMedia(
    details.configurationId === mediaSource.configurationId
      ? details.exportMedia
      : null,
    sourceState,
    candidates,
    mediaSource.preparedInputs,
  );
  const synchronizedInputReference = useRef<EditorMediaMetadata | null>(null);
  const synchronizationInput =
    preparedInput ??
    (details.configurationId === mediaSource.configurationId
      ? synchronizedInputReference.current
      : exportMedia?.metadata);

  useEffect(() => {
    if (
      !exportMedia ||
      !synchronizationInput ||
      synchronizedInputReference.current === synchronizationInput
    ) {
      return;
    }
    const candidate =
      candidates[sourceState?.selectedInputIndex ?? -1] ??
      exportMedia.candidate;
    const currentSession = sessionReference.current;
    const usingDirectFallback = Boolean(
      currentSession.hlsSource &&
      currentSession.directSource &&
      editorMediaSourcesEqual(candidate.source, currentSession.directSource),
    );
    synchronizeEditorTimelineMedia(engine, {
      duration: exportMedia.metadata.duration,
      sourceStart: synchronizationInput.timelineOffsetSeconds,
      initialDuration:
        synchronizedInputReference.current?.duration ?? currentSession.duration,
      initialPlayheadSeconds: currentSession.initialPlayheadSeconds,
    });
    synchronizedInputReference.current = synchronizationInput;
    setDetails({
      configurationId: mediaSource.configurationId,
      exportMedia,
      activeSourceLabel: formatPlaybackSourceLabel(candidate.label),
      exportFallbackSource:
        currentSession.hlsSource &&
        currentSession.directSource &&
        editorMediaSourcesEqual(
          exportMedia.candidate.source,
          currentSession.directSource,
        )
          ? exportMedia.candidate.source
          : undefined,
      frameStepSeconds: synchronizationInput.frameStepSeconds,
      hlsFallbackInfo: usingDirectFallback
        ? {
            message:
              sourceState?.attempts.find((attempt) => attempt.error)?.error
                ?.message ??
              "The HLS preview source could not be loaded by the timeline media adapter.",
          }
        : null,
      previewVideoDimensions: synchronizationInput.previewVideoDimensions,
      timelineOffsetSeconds: synchronizationInput.timelineOffsetSeconds,
    });
    setPlaybackError("");
  }, [
    candidates,
    engine,
    exportMedia,
    mediaSource.configurationId,
    sourceState,
    synchronizationInput,
  ]);
  const duration = toSeconds(
    engine.getState().duration ?? fromSeconds(session.duration),
  );
  const renderedTimelineFrameTime = editorPreviewFrameTime(
    renderedFrameTime,
    details.timelineOffsetSeconds,
    duration,
  );
  const getRenderedFrameTime = useCallback(
    () =>
      editorPreviewFrameTime(
        adapter.lastFrameTime,
        details.timelineOffsetSeconds,
        duration,
      ),
    [adapter, details.timelineOffsetSeconds, duration],
  );

  const pausePlayback = useCallback(() => {
    previewRequest.current += 1;
    pause();
  }, [pause]);
  const ensurePreview = useCallback(
    async (request: number) => {
      try {
        const result = await loadPreviewSource();
        if (previewRequest.current !== request) {
          return false;
        }
        setPlaybackError(result.ok ? "" : result.error.message);
        return result.ok;
      } catch (error) {
        if (previewRequest.current === request) {
          setPlaybackError(errorMessage(error));
        }
        return false;
      }
    },
    [loadPreviewSource],
  );
  const seekToTime = useCallback(
    (seconds: number, source?: "subtitle") => {
      pausePlayback();
      const target = fromSeconds(seconds);
      setSubtitleTarget(source === "subtitle" ? toSeconds(target) : null);
      engine.updatePlayhead(target);
      if (
        adapter.sourceStateById.get(EDITOR_MEDIA_SOURCE_ID)?.status !== "ready"
      ) {
        void ensurePreview(previewRequest.current);
      }
    },
    [adapter, engine, ensurePreview, pausePlayback],
  );
  const togglePlay = useCallback(async () => {
    if (playing) {
      pausePlayback();
      setPlaybackError("");
      return;
    }

    const request = ++previewRequest.current;
    const state = engine.getState();
    if (replay) {
      engine.updatePlayhead(state.inPoint ?? fromSeconds(0));
    }

    if (
      adapter.sourceStateById.get(EDITOR_MEDIA_SOURCE_ID)?.status !== "ready"
    ) {
      // Preserve user activation while an explicit retry reopens the input.
      adapter.requestClockActivation(state.playbackRate ?? 1);
      if (!(await ensurePreview(request))) {
        return;
      }
    }
    const result = await play();
    if (previewRequest.current !== request) {
      return;
    }
    setSubtitleTarget(null);
    setPlaybackError(
      result.ok || result.reason === "cancelled" ? "" : result.message,
    );
  }, [adapter, engine, ensurePreview, pausePlayback, play, playing, replay]);
  const getPlaybackTime = useCallback(
    () => (playing ? adapter.getClockTime() : toSeconds(engine.getTime())),
    [adapter, engine, playing],
  );

  const sourceReady = preparedInput !== undefined;
  const loadingPreview =
    !sourceReady &&
    (sourceState?.status === "loading" ||
      sourceState?.status === "recovering" ||
      !adapter.error);
  const loadingPreviewFrame =
    sourceReady &&
    details.previewVideoDimensions !== null &&
    renderedTimelineFrameTime === null;
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- An empty playback error must allow the media error to surface.
  const previewError = playbackError || adapter.error?.message || "";

  const previewTiming = useRef({
    configurationId: mediaSource.configurationId,
    ready: false,
    failed: false,
  });
  useEffect(() => {
    if (previewTiming.current.configurationId !== mediaSource.configurationId) {
      previewTiming.current = {
        configurationId: mediaSource.configurationId,
        ready: false,
        failed: false,
      };
    }
    const timing = previewTiming.current;
    if (timing.ready) {
      return;
    }
    const ready =
      sourceReady &&
      details.configurationId === mediaSource.configurationId &&
      (details.previewVideoDimensions === null ||
        renderedTimelineFrameTime !== null);
    const failed = sourceState?.status === "failed";
    if (!ready && (!failed || timing.failed)) {
      return;
    }
    const fields = {
      ...logEventFields("editor.preview.ready", ready ? "success" : "failure"),
      ...logDurationFields(mediaSource.startedAt),
      "source.id": session.source.id,
      "provider.id": session.source.providerId,
      "preview.recovered": timing.failed,
      "error.name": ready ? undefined : sourceState?.error?.name,
    };
    if (ready) {
      timing.ready = true;
      logger.info("First preview ready.", fields);
    } else {
      timing.failed = true;
      logger.warn("Initial preview failed.", fields);
    }
  }, [
    details.configurationId,
    details.previewVideoDimensions,
    mediaSource,
    renderedTimelineFrameTime,
    session.source.id,
    session.source.providerId,
    sourceReady,
    sourceState,
  ]);

  return {
    canvasRef,
    connectCanvas,
    currentTime: toSeconds(playheadTime),
    renderedFrameTime: renderedTimelineFrameTime,
    getRenderedFrameTime,
    duration,
    playing,
    loadingPreview,
    loadingPreviewFrame,
    error:
      (sourceState?.status === "failed"
        ? `${previewError} Press Play or seek to retry the preview.`
        : previewError) ||
      (adapter.audioStatus.state === "degraded"
        ? `Audio preview is unavailable. Video playback will continue without audio${adapter.audioStatus.error ? `: ${errorMessage(adapter.audioStatus.error)}` : "."}`
        : ""),
    activeSourceLabel: details.activeSourceLabel,
    exportFallbackSource: details.exportFallbackSource,
    exportMedia,
    hlsFallbackInfo: details.hlsFallbackInfo,
    sourceVideoDimensions: exportMedia?.metadata.sourceVideoDimensions ?? null,
    previewVideoDimensions: details.previewVideoDimensions,
    frameStepSeconds: details.frameStepSeconds,
    volume,
    muted,
    setVolume,
    setMuted,
    togglePlay,
    pausePlayback,
    seekToTime,
    getPlaybackTime,
    // Consumers may restore edits only after metadata has been applied to the
    // engine; discovery alone still exposes the initial placeholder duration.
    metadataReady: exportMedia !== null && details.exportMedia === exportMedia,
  };
}
