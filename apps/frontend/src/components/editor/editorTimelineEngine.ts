import {
  type Clip,
  fromSeconds,
  type TimelineEditCommand,
  TimelineEngine,
  type TimelineReadonly,
  toSeconds,
  type Track,
} from "@techsquidtv/canvas-timeline";

import type { EditorSession } from "@/components/editor/editorMedia";
import { EDITOR_MAX_ZOOM_SCALE } from "@/components/editor/editorTimelineZoom";
import { buildInitialClipRange } from "@/components/editor/initialClipRange";
import { createLocalId } from "@/lib/createLocalId";
import { normalizeSubtitleCueText } from "@/lib/subtitles/normalizeSubtitleCueText";
import type { SubtitleCue } from "@/lib/subtitles/types";

type EditorTimelineTrackKind = "media" | "subtitle";

export const EDITOR_MEDIA_SOURCE_ID = "editor-media-source";
export const EDITOR_MEDIA_TRACK_ID = "editor-media-track";
export const EDITOR_MEDIA_CLIP_ID = "editor-media-clip";
export const EDITOR_SUBTITLE_TRACK_ID = "editor-subtitle-track";
export const EDITOR_MEDIA_TRACK_NAME = "Source";
export const EDITOR_SUBTITLE_TRACK_NAME = "Subtitles";
const EDITOR_SUBTITLE_SOURCE_ID = "editor-subtitle-source";

const MINIMUM_MEDIA_DURATION_SECONDS = 0.01;
const DEFAULT_TIMELINE_ZOOM_SCALE = 74;

interface CenteredTimelineScrollOptions {
  maxScrollLeft: number;
  timeSeconds: number;
  viewportWidth: number;
  zoomScale: number;
}

export function timelineScrollLeftForCenteredTime({
  maxScrollLeft,
  timeSeconds,
  viewportWidth,
  zoomScale,
}: CenteredTimelineScrollOptions) {
  const centeredScrollLeft = timeSeconds * zoomScale - viewportWidth / 2;
  return Math.min(maxScrollLeft, Math.max(0, centeredScrollLeft));
}

function safeMediaDuration(duration: number) {
  return Math.max(
    Number.isFinite(duration) ? duration : 0,
    MINIMUM_MEDIA_DURATION_SECONDS,
  );
}

function createEditorTracks(
  duration: number,
  contentTitle: string,
): Track<EditorTimelineTrackKind>[] {
  const timelineEnd = fromSeconds(safeMediaDuration(duration));

  return [
    {
      id: EDITOR_MEDIA_TRACK_ID,
      kind: "media",
      name: EDITOR_MEDIA_TRACK_NAME,
      locked: true,
      muted: false,
      visible: true,
      selected: false,
      targeted: false,
      height: 58,
      clips: [
        {
          id: EDITOR_MEDIA_CLIP_ID,
          sourceId: EDITOR_MEDIA_SOURCE_ID,
          timelineStart: fromSeconds(0),
          timelineEnd,
          sourceStart: fromSeconds(0),
          selected: false,
          movable: false,
          resizable: true,
          label: contentTitle,
        },
      ],
    },
    createSubtitleTrack([], safeMediaDuration(duration)),
  ];
}

interface SubtitleOccupancyIndex {
  starts: number[];
  maximumEnds: number[];
}

export function buildSubtitleOccupancyIndex(
  tracks: readonly TimelineReadonly<Track>[],
): SubtitleOccupancyIndex | null {
  const track = tracks.find((entry) => entry.id === EDITOR_SUBTITLE_TRACK_ID);
  if (!track) {
    return null;
  }
  // Visibility does not affect occupancy. Prefix maxima handle overlapping cues.
  const intervals = track.clips
    .map((clip) => ({
      start: toSeconds(clip.timelineStart),
      end: toSeconds(clip.timelineEnd),
    }))
    .toSorted((a, b) => a.start - b.start);
  const starts: number[] = [];
  const maximumEnds: number[] = [];
  let maximumEnd = Number.NEGATIVE_INFINITY;
  for (const interval of intervals) {
    starts.push(interval.start);
    maximumEnd = Math.max(maximumEnd, interval.end);
    maximumEnds.push(maximumEnd);
  }
  return { starts, maximumEnds };
}

// Return the first boundary strictly after the requested time.
function upperBound(values: readonly number[], time: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle] <= time) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

export function getSubtitleCreationRange(
  index: SubtitleOccupancyIndex | null,
  playheadTime: number,
  duration: number,
  frameTime: number | null,
): Pick<SubtitleCue, "startTime" | "endTime"> | null {
  // Video cues begin on the displayed frame; audio-only media has no frame.
  const requestedStart = frameTime ?? playheadTime;
  if (
    !index ||
    !Number.isFinite(playheadTime) ||
    !Number.isFinite(requestedStart) ||
    !Number.isFinite(duration) ||
    requestedStart < 0 ||
    playheadTime < 0 ||
    playheadTime >= duration
  ) {
    return null;
  }
  // Nearest-tick rounding can put a fractional frame's cue just after the
  // displayed timestamp. Choose the preceding tick so it is already visible.
  const roundedStart = fromSeconds(requestedStart);
  const startTime = toSeconds({
    ...roundedStart,
    v:
      toSeconds(roundedStart) > requestedStart
        ? roundedStart.v - 1
        : roundedStart.v,
  });
  if (startTime > playheadTime) {
    return null;
  }
  // Any cue starting by the playhead and ending after the frame blocks creation.
  const throughPlayhead = upperBound(index.starts, playheadTime);
  if (
    throughPlayhead > 0 &&
    index.maximumEnds[throughPlayhead - 1] > startTime
  ) {
    return null;
  }
  const next = upperBound(index.starts, startTime);
  const endTime = Math.min(
    startTime + 2,
    duration,
    index.starts[next] ?? Infinity,
  );
  return endTime > playheadTime ? { startTime, endTime } : null;
}

export function createSubtitleClip(
  cue: Pick<SubtitleCue, "startTime" | "endTime" | "text">,
  duration: number,
  id: string = createLocalId(),
): Clip | null {
  const startTime = Math.max(0, cue.startTime);
  const endTime = Math.min(duration, cue.endTime);
  const normalized = normalizeSubtitleCueText(cue.text);
  if (
    !normalized ||
    !Number.isFinite(startTime) ||
    !Number.isFinite(endTime) ||
    endTime <= startTime
  ) {
    return null;
  }
  return {
    id,
    sourceId: EDITOR_SUBTITLE_SOURCE_ID,
    timelineStart: fromSeconds(startTime),
    timelineEnd: fromSeconds(endTime),
    sourceStart: fromSeconds(startTime),
    minStart: fromSeconds(0),
    maxEnd: fromSeconds(duration),
    selected: false,
    movable: true,
    resizable: true,
    snap: false,
    label: normalized.text,
  };
}

function createSubtitleTrack(
  cues: readonly SubtitleCue[],
  duration: number,
): Track<EditorTimelineTrackKind> {
  const ids = new Set<string>();
  const clips = cues.flatMap<Clip>((cue) => {
    const id = cue.id && !ids.has(cue.id) ? cue.id : createLocalId();
    ids.add(id);
    const clip = createSubtitleClip(cue, duration, id);
    return clip ? [clip] : [];
  });

  return {
    id: EDITOR_SUBTITLE_TRACK_ID,
    kind: "subtitle",
    name: EDITOR_SUBTITLE_TRACK_NAME,
    locked: false,
    muted: false,
    visible: true,
    selected: false,
    targeted: false,
    height: 44,
    clips,
  };
}

export function createEditorTimelineEngine(session: EditorSession) {
  const duration = safeMediaDuration(session.duration);
  const initialRange = buildInitialClipRange(
    duration,
    session.initialPlayheadSeconds,
  );
  return new TimelineEngine({
    duration: fromSeconds(duration),
    playheadTime: fromSeconds(initialRange.startTime),
    inPoint: fromSeconds(initialRange.startTime),
    outPoint: fromSeconds(initialRange.endTime),
    zoomScale: DEFAULT_TIMELINE_ZOOM_SCALE,
    zoomConstraints: { maxZoomScale: EDITOR_MAX_ZOOM_SCALE },
    snapEnabled: false,
    tracks: createEditorTracks(duration, session.title),
  });
}

export function synchronizeEditorTimelineSession(
  engine: TimelineEngine,
  previousSession: EditorSession,
  session: EditorSession,
) {
  if (previousSession.id !== session.id) {
    return;
  }

  const mediaClip = engine.geometry.getClip(EDITOR_MEDIA_CLIP_ID)?.clip;
  if (mediaClip?.label !== session.title) {
    engine.updateClipProperties(EDITOR_MEDIA_CLIP_ID, {
      label: session.title,
    });
  }

  if (
    session.duration <= 0 ||
    Math.abs(session.duration - previousSession.duration) <= Number.EPSILON
  ) {
    return;
  }

  synchronizeEditorTimelineMedia(engine, {
    duration: session.duration,
    sourceStart: mediaClip ? toSeconds(mediaClip.sourceStart) : 0,
    initialDuration: previousSession.duration,
    initialPlayheadSeconds: session.initialPlayheadSeconds,
  });
}

export function synchronizeEditorTimelineMedia(
  engine: TimelineEngine,
  options: {
    duration: number;
    sourceStart: number;
    initialDuration: number;
    initialPlayheadSeconds?: number;
  },
) {
  const duration = safeMediaDuration(options.duration);
  const mediaEntry = engine.geometry.getClip(EDITOR_MEDIA_CLIP_ID);
  const mediaClip = mediaEntry?.clip;

  if (mediaClip) {
    const sourceStartDelta =
      options.sourceStart - toSeconds(mediaClip.sourceStart);
    const commands: TimelineEditCommand[] = [];
    if (Math.abs(sourceStartDelta) > Number.EPSILON) {
      commands.push({
        type: "slip",
        clipId: EDITOR_MEDIA_CLIP_ID,
        deltaTime: fromSeconds(sourceStartDelta),
      });
    }
    if (
      Math.abs(duration - toSeconds(mediaClip.timelineEnd)) > Number.EPSILON
    ) {
      commands.push({
        type: "trim",
        clipId: EDITOR_MEDIA_CLIP_ID,
        edge: "end",
        // eslint-disable-next-line unicorn/no-keyword-prefix -- Canvas Timeline command field.
        newTime: fromSeconds(duration),
        snap: false,
      });
    }
    if (commands.length > 0) {
      // Metadata discovery must update the source clip even though its row is
      // locked against user edits. Restore the lock after the atomic edit.
      const locked = mediaEntry.track.locked;
      if (locked) {
        engine.toggleLockTrack(EDITOR_MEDIA_TRACK_ID, false);
      }
      try {
        const failure = engine
          .commitEdits(commands)
          .find((result) => !result.preview.valid);
        if (failure) {
          throw new Error(
            `Could not synchronize media timeline: ${failure.preview.reason}`,
          );
        }
      } finally {
        if (locked) {
          engine.toggleLockTrack(EDITOR_MEDIA_TRACK_ID, true);
        }
      }
    }
  }

  engine.setDuration(fromSeconds(duration));
  if (options.initialDuration <= 0) {
    engine.setZoomScale(DEFAULT_TIMELINE_ZOOM_SCALE);
  }

  const currentState = engine.getState();
  const currentInPoint = currentState.inPoint
    ? toSeconds(currentState.inPoint)
    : undefined;
  const currentOutPoint = currentState.outPoint
    ? toSeconds(currentState.outPoint)
    : undefined;
  const rangeNeedsDiscovery =
    options.initialDuration <= 0 ||
    (currentInPoint !== undefined &&
      (currentInPoint < 0 || currentInPoint >= duration)) ||
    (currentOutPoint !== undefined &&
      (currentOutPoint <= 0 || currentOutPoint > duration)) ||
    (currentInPoint !== undefined &&
      currentOutPoint !== undefined &&
      currentOutPoint <= currentInPoint);

  if (rangeNeedsDiscovery) {
    const initialRange = buildInitialClipRange(
      duration,
      options.initialPlayheadSeconds,
    );
    engine.setInOutRange(
      fromSeconds(initialRange.startTime),
      fromSeconds(initialRange.endTime),
    );
    engine.updatePlayhead(fromSeconds(initialRange.startTime));
  }
}

export function synchronizeEditorTimelineSubtitles(
  engine: TimelineEngine,
  options: {
    cues: readonly SubtitleCue[];
    requireUsableCue?: boolean;
  },
) {
  const duration = toSeconds(engine.getState().duration ?? fromSeconds(0));
  const track = createSubtitleTrack(options.cues, duration);
  if (options.requireUsableCue && track.clips.length === 0) {
    return false;
  }
  engine.removeTrack(EDITOR_SUBTITLE_TRACK_ID);
  engine.addTrack(track);
  return true;
}

export function subtitleCuesFromTimeline(
  tracks: readonly TimelineReadonly<Track>[],
): SubtitleCue[] {
  const subtitleTrack = tracks.find(
    (track) => track.id === EDITOR_SUBTITLE_TRACK_ID,
  );
  if (!subtitleTrack) {
    return [];
  }

  return subtitleTrack.clips
    .flatMap<SubtitleCue>((clip) => {
      const cue = subtitleCueFromTimelineClip(clip);
      return cue ? [cue] : [];
    })
    .toSorted((left, right) => left.startTime - right.startTime);
}

export function subtitleCueFromTimelineClip(
  clip: TimelineReadonly<Clip>,
): SubtitleCue | null {
  const normalizedText = normalizeSubtitleCueText(clip.label ?? "");
  if (!normalizedText) {
    return null;
  }

  return {
    id: clip.id,
    startTime: toSeconds(clip.timelineStart),
    endTime: toSeconds(clip.timelineEnd),
    ...normalizedText,
  };
}
