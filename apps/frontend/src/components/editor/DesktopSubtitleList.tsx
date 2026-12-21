import {
  defaultRangeExtractor,
  type Range,
  useVirtualizer,
} from "@tanstack/react-virtual";
import {
  type ReactNode,
  type Ref,
  useCallback,
  useLayoutEffect,
  useRef,
} from "react";

export default function DesktopSubtitleList({
  id,
  label,
  count,
  active,
  follow,
  onManualScroll,
  renderOption,
}: {
  id: string;
  label: string;
  count: number;
  active: number;
  follow: boolean;
  onManualScroll: () => void;
  renderOption: (
    index: number,
    measure: Ref<HTMLDivElement>,
    start: number,
  ) => ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  // Keep the combobox's active descendant mounted during manual scrolling.
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indices = defaultRangeExtractor(range);
      if (!indices.includes(active)) {
        if (active < indices[0]) {
          indices.unshift(active);
        } else {
          indices.push(active);
        }
      }
      return indices;
    },
    [active],
  );
  const virtual = useVirtualizer({
    count,
    getScrollElement: () => list.current,
    estimateSize: () => 65,
    overscan: 4,
    rangeExtractor,
  });
  useLayoutEffect(() => {
    if (follow && count > 0) {
      virtual.scrollToIndex(active, { align: "auto" });
    }
  }, [active, count, follow, virtual]);

  function pauseFollowing() {
    const element = list.current;
    if (element && element.scrollHeight > element.clientHeight) {
      onManualScroll();
    }
  }

  return (
    <div
      ref={list}
      role="listbox"
      aria-label={label}
      id={id}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      onWheel={pauseFollowing}
      onTouchMove={pauseFollowing}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          pauseFollowing();
        }
      }}
    >
      <div className="relative" style={{ height: virtual.getTotalSize() }}>
        {virtual
          .getVirtualItems()
          .map(({ index, start }) =>
            renderOption(index, virtual.measureElement, start),
          )}
      </div>
    </div>
  );
}
