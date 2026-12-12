import { formatTimecode } from "@techsquidtv/canvas-timeline/utils";
import { Search, X } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";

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
import type { SubtitleCue } from "@/lib/subtitles/types";

const PAGE_SIZE = 50;
const label = "Find in subtitles";

export function useSubtitleSearch({
  cues,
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
  mobile,
  getPlaybackTime,
  getQuery,
  rememberQuery,
  input,
  onClose,
  onJump,
}: {
  cues: readonly SubtitleCue[];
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
  const track = useMemo(() => subtitleSearchText(cues), [cues]);
  const results = useMemo(
    () => findSubtitleMatches(track, query),
    [track, query],
  );
  const [selection, setSelection] = useState<number | null>(null);
  const nearest = useMemo(() => {
    let closest = 0;
    for (const [index, match] of results.entries()) {
      if (
        Math.abs(match.time - origin) < Math.abs(results[closest].time - origin)
      ) {
        closest = index;
      }
    }
    return closest;
  }, [results, origin]);
  const active = selection !== null && results[selection] ? selection : nearest;
  const pageStart = Math.floor(active / PAGE_SIZE) * PAGE_SIZE;
  const pageEnd = Math.min(pageStart + PAGE_SIZE, results.length);
  const matchCount = `${results.length} ${results.length === 1 ? "match" : "matches"}`;
  const emptyMessage = query.trim()
    ? "No matches"
    : "Type a phrase to find a moment";
  const listId = useId();
  const selected = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest" });
  }, [active, results]);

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
              onJump(results[active].time);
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
        {results.length > PAGE_SIZE && (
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
      <div
        role="listbox"
        aria-label="Subtitle matches"
        id={listId}
        className="min-h-0 overflow-y-auto overscroll-contain max-lg:max-h-[min(40dvh,20rem)] lg:flex-1"
      >
        {results
          .slice(pageStart, pageEnd)
          .map(({ time, before, highlight, after }, offset) => {
            const index = pageStart + offset;
            return (
              <div
                key={`${time}-${index}`}
                id={`${listId}-${index}`}
                ref={active === index ? selected : undefined}
                role="option"
                aria-posinset={index + 1}
                aria-setsize={results.length}
                aria-selected={active === index}
                className={cn(
                  "flex min-h-11 cursor-pointer items-baseline gap-3 px-3 py-2 text-sm hover:bg-editor-control-hover lg:flex-col lg:gap-1 lg:border-b lg:border-editor-border lg:py-3",
                  active === index &&
                    "bg-primary/10 lg:shadow-[inset_2px_0_var(--color-primary)]",
                )}
                onClick={() => {
                  setSelection(index);
                  onJump(time);
                }}
              >
                <span className="font-mono text-xs text-muted-foreground">
                  {formatTimecode(time)}
                </span>
                <span className="wrap-anywhere">
                  {before}
                  <mark className="bg-transparent font-semibold text-primary">
                    {highlight}
                  </mark>
                  {after}
                </span>
              </div>
            );
          })}
      </div>
      <div className="hidden border-t border-editor-border px-3 py-2 text-xs text-muted-foreground lg:block">
        ↑ ↓ Navigate · Enter Jump to line · Esc Close
      </div>
    </>
  );
}
