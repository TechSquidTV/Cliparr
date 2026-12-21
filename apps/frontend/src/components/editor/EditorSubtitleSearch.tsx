import { formatTimecode } from "@techsquidtv/canvas-timeline/utils";
import { LocateFixed, Search, X } from "lucide-react";
import {
  lazy,
  Suspense,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { EditorPropertyAccordionItem } from "@/components/editor/EditorPropertyControls";
import { resolveEditorShortcutCommand } from "@/components/editor/editorShortcutCommands";
import { editorIconButtonClassName } from "@/components/ui/control-styles";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { cn } from "@/lib/cn";
import {
  findSubtitleMatches,
  subtitleSearchText,
} from "@/lib/subtitles/findSubtitleMatches";
import { createSubtitleCueReader } from "@/lib/subtitles/getActiveSubtitleCue";
import type { SubtitleCue } from "@/lib/subtitles/types";

const DesktopSubtitleList = lazy(
  () => import("@/components/editor/DesktopSubtitleList"),
);
const PAGE_SIZE = 50;
const label = "Find in subtitles";

export function useSubtitleSearch({
  cues,
  currentTime,
  hasDuration,
  loading,
  mobile,
  toolOpen,
  open,
  getPlaybackTime,
  workspace,
  onOpenChange,
  onJump,
}: {
  cues: readonly SubtitleCue[];
  currentTime: number;
  hasDuration: boolean;
  loading: boolean;
  mobile: boolean;
  toolOpen: boolean;
  open: boolean;
  getPlaybackTime: () => number;
  workspace: HTMLDivElement | null;
  onOpenChange: (open: boolean) => void;
  onJump: (time: number) => void;
}) {
  const lastQuery = useRef("");
  const input = useRef<HTMLInputElement>(null);
  const jumped = useRef(false);
  const available = hasDuration && !loading && cues.length > 0;
  const enabled = available && !(mobile && toolOpen);
  useLayoutEffect(() => {
    if (open && !available) {
      onOpenChange(false);
    }
  }, [available, open, onOpenChange]);
  function changeOpen(visible: boolean) {
    jumped.current = false;
    onOpenChange(visible);
  }
  function find() {
    if (open && input.current) {
      input.current.focus();
      input.current.select();
    } else {
      changeOpen(true);
    }
  }
  function jump(time: number) {
    if (mobile) {
      jumped.current = true;
      onOpenChange(false);
    } else {
      workspace?.focus({ preventScroll: true });
    }
    onJump(time);
  }
  const content = open && enabled && (
    <SearchResults
      cues={cues}
      currentTime={currentTime}
      mobile={mobile}
      getPlaybackTime={getPlaybackTime}
      getQuery={() => lastQuery.current}
      rememberQuery={(value) => {
        lastQuery.current = value;
      }}
      input={input}
      onClose={() => {
        changeOpen(false);
        if (!mobile) {
          workspace?.focus({ preventScroll: true });
        }
      }}
      onJump={jump}
    />
  );
  return {
    open: enabled ? find : undefined,
    panel: (
      <EditorPropertyAccordionItem
        value="find"
        title="Find"
        fillAvailable
        disabled={!available}
        disabledReason={
          loading
            ? "Loading subtitles…"
            : "Load a subtitle track to search dialogue."
        }
        action={
          <span
            aria-hidden="true"
            className="font-mono text-xs text-muted-foreground"
          >
            {loading ? "Loading…" : "Ctrl / ⌘ F"}
          </span>
        }
      >
        <div className="flex h-full min-h-0 flex-col">{content}</div>
      </EditorPropertyAccordionItem>
    ),
    mobileControl: mobile && enabled && (
      <Drawer
        open={open}
        onOpenChange={changeOpen}
        onOpenChangeComplete={(visible) => {
          if (!visible && jumped.current) {
            workspace?.focus({ preventScroll: true });
          }
        }}
      >
        <DrawerTrigger
          render={
            <button
              type="button"
              aria-label={label}
              className={editorIconButtonClassName({
                variant: "ghost",
                className: "h-11 w-11",
              })}
            >
              <Search className="size-4" />
            </button>
          }
        />
        <DrawerContent
          initialFocus={input}
          finalFocus={() => !jumped.current}
          className="bg-editor-panel"
        >
          <DrawerTitle className="sr-only">{label}</DrawerTitle>
          {content}
        </DrawerContent>
      </Drawer>
    ),
  };
}

function SearchResults({
  cues,
  currentTime,
  mobile,
  getPlaybackTime,
  getQuery,
  rememberQuery,
  input,
  onClose,
  onJump,
}: {
  cues: readonly SubtitleCue[];
  currentTime: number;
  mobile: boolean;
  getPlaybackTime: () => number;
  getQuery: () => string;
  rememberQuery: (value: string) => void;
  input: React.RefObject<HTMLInputElement | null>;
  onClose: () => void;
  onJump: (time: number) => void;
}) {
  const [origin, setOrigin] = useState(getPlaybackTime);
  const [query, setQuery] = useState(getQuery);
  useLayoutEffect(() => {
    if (!mobile) {
      input.current?.focus({ preventScroll: true });
    }
  }, [input, mobile]);
  function updateQuery(value: string) {
    setOrigin(getPlaybackTime());
    setQuery(value);
    rememberQuery(value);
    setSelection(null);
  }
  const transcript = !mobile && !query.trim();
  const track = useMemo(
    () => (transcript ? null : subtitleSearchText(cues)),
    [cues, transcript],
  );
  const results = useMemo(
    () =>
      track
        ? findSubtitleMatches(track, query)
        : cues.map((cue, index) => ({
            time: cue.startTime,
            firstCue: index,
            lastCue: index,
            before: cue.text,
            highlight: "",
            after: "",
          })),
    [cues, track, query],
  );
  const [following, setFollowing] = useState(true);
  const [selection, setSelection] = useState<number | null>(null);
  const current = useCurrentResult(cues, results, mobile ? null : currentTime);
  const active =
    selection !== null && results[selection]
      ? selection
      : (current ?? nearestResult(results, mobile ? origin : currentTime));
  const pageStart = Math.floor(active / PAGE_SIZE) * PAGE_SIZE;
  const pageEnd = Math.min(pageStart + PAGE_SIZE, results.length);
  const matchCount = transcript
    ? "Transcript"
    : `${results.length} ${results.length === 1 ? "match" : "matches"}`;
  const emptyMessage = query.trim()
    ? "No matches"
    : "Type a phrase to find a moment";
  const listId = useId();
  const selected = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (mobile) {
      selected.current?.scrollIntoView({ block: "nearest" });
    }
  }, [mobile, results, active]);
  function pauseFollowing() {
    setFollowing(false);
    setSelection(null);
  }
  function jumpTo(index: number) {
    setSelection(null);
    onJump(results[index].time);
  }
  function renderOption(
    index: number,
    measure?: React.Ref<HTMLDivElement>,
    start?: number,
  ) {
    const { time, before, highlight, after } = results[index];
    return (
      <div
        key={`${time}-${index}`}
        id={`${listId}-${index}`}
        ref={measure}
        data-index={index}
        style={
          start === undefined
            ? undefined
            : { transform: `translateY(${start}px)` }
        }
        aria-current={current === index ? "time" : undefined}
        role="option"
        aria-posinset={index + 1}
        aria-setsize={results.length}
        aria-selected={active === index}
        className={cn(
          "flex min-h-11 cursor-pointer items-baseline gap-3 px-3 py-2 text-sm hover:bg-editor-control-hover lg:absolute lg:inset-x-0 lg:top-0 lg:flex-col lg:gap-1 lg:border-b lg:border-editor-border lg:py-3",
          active === index && "bg-primary/10",
          current === index && "shadow-[inset_2px_0_var(--color-primary)]",
        )}
        onClick={() => jumpTo(index)}
      >
        <span
          className={cn(
            "flex items-center gap-1.5 font-mono text-xs text-muted-foreground",
            current === index && "text-primary",
          )}
        >
          {current === index && (
            <span
              aria-hidden="true"
              className="size-1.5 rounded-full bg-primary"
            />
          )}
          {formatTimecode(time)}
        </span>
        <span className="wrap-anywhere">
          {before}
          {highlight && (
            <mark className="bg-transparent font-semibold text-primary">
              {highlight}
            </mark>
          )}
          {after}
        </span>
      </div>
    );
  }
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-editor-border px-3 py-1 lg:mx-3 lg:mt-3 lg:rounded-md lg:border lg:bg-editor-workspace lg:py-0 lg:focus-within:border-primary">
        <Search className="size-4 text-muted-foreground" />
        <input
          ref={input}
          role="combobox"
          aria-label={label}
          placeholder={mobile ? label : "Search subtitles…"}
          aria-expanded={true}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            results.length > 0 ? `${listId}-${active}` : undefined
          }
          className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none lg:h-9 lg:text-sm"
          value={query}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            updateQuery(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) {
              return;
            }
            if (!mobile && event.key === "Escape") {
              event.preventDefault();
              onClose();
              return;
            }
            if (
              !mobile &&
              resolveEditorShortcutCommand(event) === "find-subtitles"
            ) {
              event.preventDefault();
              event.currentTarget.select();
              return;
            }
            if (results.length === 0) {
              return;
            }
            if (event.key === "Enter") {
              event.preventDefault();
              jumpTo(active);
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setSelection(
                (active +
                  (event.key === "ArrowDown" ? 1 : -1) +
                  results.length) %
                  results.length,
              );
            }
          }}
        />
        <button
          type="button"
          aria-label={mobile ? "Close subtitle search" : "Clear search"}
          disabled={!mobile && !query}
          onClick={() => {
            if (mobile) {
              onClose();
            } else {
              updateQuery("");
              input.current?.focus();
            }
          }}
          className={editorIconButtonClassName({
            variant: "ghost",
            className: "max-lg:size-11",
          })}
        >
          <X className="size-4" />
        </button>
      </div>
      <div className="flex items-center justify-between px-3 text-xs text-muted-foreground">
        <div role="status" className="py-2">
          {results.length > 0 ? matchCount : emptyMessage}
        </div>
        {!mobile && (
          <button
            type="button"
            aria-pressed={following}
            className="editor-control-focus inline-flex min-h-9 items-center gap-1.5 hover:text-foreground aria-pressed:text-primary"
            onClick={() => {
              setSelection(null);
              setFollowing(!following);
            }}
          >
            <LocateFixed className="size-3.5" />
            Follow playhead
          </button>
        )}
        {mobile && results.length > PAGE_SIZE && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="editor-control-focus min-h-11 disabled:opacity-40 lg:min-h-8"
              disabled={!pageStart}
              onClick={() => setSelection(pageStart - PAGE_SIZE)}
            >
              Previous
            </button>
            <span>
              {pageStart + 1}–{pageEnd}
            </span>
            <button
              type="button"
              className="editor-control-focus min-h-11 disabled:opacity-40 lg:min-h-8"
              disabled={pageEnd === results.length}
              onClick={() => setSelection(pageEnd)}
            >
              Next
            </button>
          </div>
        )}
      </div>
      {mobile ? (
        <div
          role="listbox"
          aria-label="Subtitle matches"
          id={listId}
          className="min-h-0 max-h-[min(40dvh,20rem)] overflow-y-auto overscroll-contain"
        >
          {results.slice(pageStart, pageEnd).map((_, offset) => {
            const index = pageStart + offset;
            return renderOption(index, active === index ? selected : undefined);
          })}
        </div>
      ) : (
        <Suspense fallback={<div className="flex-1" />}>
          <DesktopSubtitleList
            id={listId}
            label={transcript ? "Transcript" : "Subtitle matches"}
            count={results.length}
            active={active}
            follow={following || selection !== null}
            onManualScroll={pauseFollowing}
            renderOption={renderOption}
          />
        </Suspense>
      )}
      <div className="hidden border-t border-editor-border px-3 py-2 text-xs text-muted-foreground lg:block">
        ↑ ↓ Navigate · Enter Jump to line · Esc Close
      </div>
    </>
  );
}

function useCurrentResult(
  cues: readonly SubtitleCue[],
  results: ReturnType<typeof findSubtitleMatches>,
  time: number | null,
) {
  const read = useMemo(() => createSubtitleCueReader(cues), [cues]);
  const enabled = time !== null;
  const indices = useMemo(() => {
    const byCue = new Map<SubtitleCue, number>();
    if (enabled) {
      for (const [index, result] of results.entries()) {
        for (let cue = result.firstCue; cue <= result.lastCue; cue++) {
          byCue.set(cues[cue], index);
        }
      }
    }
    return byCue;
  }, [cues, results, enabled]);
  if (time !== null) {
    for (const cue of read(time)) {
      const index = indices.get(cue);
      if (index !== undefined) {
        return index;
      }
    }
  }
  return null;
}

// During a pause between lines, keep navigation near the playhead.
function nearestResult(
  results: ReturnType<typeof findSubtitleMatches>,
  time: number,
) {
  let low = 0;
  let high = results.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (results[middle].time < time) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  if (low === 0) {
    return 0;
  }
  if (
    low === results.length ||
    time - results[low - 1].time <= results[low].time - time
  ) {
    return low - 1;
  }
  return low;
}
