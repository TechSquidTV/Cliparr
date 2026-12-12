import { Popover } from "@base-ui/react/popover";
import { formatTimecode } from "@techsquidtv/canvas-timeline/utils";
import { Search, X } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import { editorIconButtonClassName } from "@/components/ui/control-styles";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { ControlTooltip } from "@/components/ui/tooltip";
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
  mobile,
  toolOpen,
  getPlaybackTime,
}: {
  cues: readonly SubtitleCue[];
  hasDuration: boolean;
  mobile: boolean;
  toolOpen: boolean;
  getPlaybackTime: () => number;
}) {
  const lastQuery = useRef("");
  const [session, setSession] = useState<{
    origin: number;
    initialQuery: string;
  } | null>(null);
  function onOpenChange(open: boolean) {
    setSession(
      open
        ? { origin: getPlaybackTime(), initialQuery: lastQuery.current }
        : null,
    );
  }
  function rememberQuery(query: string) {
    lastQuery.current = query;
  }
  const available = hasDuration && cues.length > 0 && !(mobile && toolOpen);
  return {
    open: available ? () => onOpenChange(true) : undefined,
    control: available
      ? { cues, mobile, session, onOpenChange, rememberQuery }
      : null,
  };
}

type SearchControl = NonNullable<
  ReturnType<typeof useSubtitleSearch>["control"]
>;

export function EditorSubtitleSearch({
  cues,
  mobile,
  session,
  onOpenChange,
  onJump,
  rememberQuery,
  workspace,
}: SearchControl & {
  workspace: HTMLDivElement | null;
  onJump: (time: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const open = session !== null;
  const jumped = useRef(false);
  function finalFocus() {
    return !jumped.current;
  }
  function onOpenChangeComplete(visible: boolean) {
    if (!visible && jumped.current) {
      workspace?.focus({ preventScroll: true });
    }
  }
  function changeOpen(visible: boolean) {
    jumped.current = false;
    onOpenChange(visible);
  }
  const trigger = (
    <button
      type="button"
      aria-label={label}
      className={editorIconButtonClassName(
        mobile ? { variant: "ghost", className: "h-11 w-11" } : {},
      )}
    >
      <Search className="size-4" />
    </button>
  );
  const content = open && (
    <SearchResults
      cues={cues}
      {...session}
      onQueryChange={rememberQuery}
      input={input}
      onClose={() => changeOpen(false)}
      onJump={(time) => {
        jumped.current = true;
        onOpenChange(false);
        onJump(time);
      }}
    />
  );

  if (mobile) {
    return (
      <Drawer
        open={open}
        onOpenChange={changeOpen}
        onOpenChangeComplete={onOpenChangeComplete}
      >
        <DrawerTrigger render={trigger} />
        <DrawerContent
          initialFocus={input}
          finalFocus={finalFocus}
          className="bg-editor-panel"
        >
          <DrawerTitle className="sr-only">{label}</DrawerTitle>
          {content}
        </DrawerContent>
      </Drawer>
    );
  }
  return (
    <Popover.Root
      open={open}
      onOpenChange={changeOpen}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <ControlTooltip label={label}>
        <Popover.Trigger render={trigger} />
      </ControlTooltip>
      <Popover.Portal>
        <Popover.Positioner
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={8}
          className="z-50"
        >
          <Popover.Popup
            initialFocus={input}
            finalFocus={finalFocus}
            className="flex max-h-(--available-height) w-96 max-w-[90vw] flex-col overflow-hidden rounded-md border border-editor-border bg-editor-panel text-foreground shadow-xl"
          >
            <Popover.Title className="sr-only">{label}</Popover.Title>
            {content}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function SearchResults({
  cues,
  origin,
  initialQuery,
  onQueryChange,
  input,
  onClose,
  onJump,
}: {
  cues: readonly SubtitleCue[];
  origin: number;
  initialQuery: string;
  onQueryChange: (query: string) => void;
  input: React.RefObject<HTMLInputElement | null>;
  onClose: () => void;
  onJump: (time: number) => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const track = useMemo(() => subtitleSearchText(cues), [cues]);
  const results = useMemo(
    () => findSubtitleMatches(track, query),
    [track, query],
  );
  const [selection, setSelection] = useState<number | null>(null);
  let active = selection ?? 0;
  if (selection === null || !results[active]) {
    active = 0;
    for (const [index, match] of results.entries()) {
      if (
        Math.abs(match.time - origin) < Math.abs(results[active].time - origin)
      ) {
        active = index;
      }
    }
  }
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
      <div className="flex shrink-0 items-center gap-2 border-b border-editor-border px-3 py-1">
        <Search className="size-4 text-muted-foreground" />
        <input
          ref={input}
          role="combobox"
          aria-label={label}
          placeholder={label}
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
            setQuery(event.target.value);
            onQueryChange(event.target.value);
            setSelection(null);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || results.length === 0) {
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
          aria-label="Close subtitle search"
          onClick={onClose}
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
        className="max-h-[min(40dvh,20rem)] overflow-y-auto overscroll-contain"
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
                  "flex min-h-11 cursor-pointer items-baseline gap-3 px-3 py-2 text-sm hover:bg-editor-control-hover",
                  active === index && "bg-primary/10",
                )}
                onClick={() => onJump(time)}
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
