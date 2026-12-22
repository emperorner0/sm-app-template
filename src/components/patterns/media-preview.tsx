"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { AssetVideo, pauseVideosOutside } from "./asset-video";
import { CardImage } from "./card-image";

/** An image's `fallbackSrc` is another URL for the same image, tried before the slide is dropped. */
export type PreviewMedia =
  { kind: "image"; src: string; fallbackSrc?: string | null } | { kind: "video"; src: string; poster: string | null };

const mediaKey = (item: PreviewMedia) => item.kind + item.src;

/** A round arrow over the slide's edge; the slides loop, so both always show. */
const ARROW =
  "absolute top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-full border bg-background/90 text-foreground shadow-sm transition-opacity hover:bg-background focus-visible:outline-2 focus-visible:outline-ring";

/**
 * The creative's images and videos, one slide each. An image slide whose every
 * source fails is removed, and the counter and controls count only the slides
 * that remain; when none remain, the fallback shows once.
 */
export function MediaPreview({
  items,
  title,
  fallback,
  frameClassName,
}: {
  items: PreviewMedia[];
  title: string;
  fallback: React.ReactNode;
  frameClassName?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const id = useId();
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<readonly string[]>([]);
  const visible = items.filter((item) => !failed.includes(mediaKey(item)));
  const multiple = visible.length > 1;
  // A removed slide shifts the later ones down; the scroll offset then shows the slide now at this index.
  const shown = Math.max(0, Math.min(index, visible.length - 1));
  // The slides loop: before the first is the last, after the last is the first.
  function move(next: number) {
    const el = track.current;
    const count = visible.length;
    if (el) el.scrollTo({ left: el.clientWidth * (((next % count) + count) % count) });
  }
  return (
    <div role="group" aria-label={`${title} media`}>
      <div className="relative">
        <div
          id={id}
          ref={track}
          role="group"
          aria-label={multiple ? "Scrollable media" : undefined}
          // A scroll region takes keyboard focus so arrow keys can scroll it, as in ui/table.tsx.
          {...(multiple ? { tabIndex: 0 } : {})}
          className={cn(
            "flex aspect-[4/3] snap-x snap-mandatory [scrollbar-width:none] overflow-x-auto overscroll-x-contain bg-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring sm:aspect-square [&::-webkit-scrollbar]:hidden",
            frameClassName,
          )}
          onScroll={(event) => {
            const el = event.currentTarget;
            if (!el.clientWidth) return;
            const next = Math.max(0, Math.min(visible.length - 1, Math.round(el.scrollLeft / el.clientWidth)));
            setIndex(next);
            pauseVideosOutside(el, el.children[next]);
          }}
        >
          {visible.length === 0 && (
            <div className="flex min-w-full shrink-0 basis-full snap-start overflow-hidden">{fallback}</div>
          )}
          {visible.map((item, i) => (
            <div key={mediaKey(item)} className="flex min-w-full shrink-0 basis-full snap-start overflow-hidden">
              {item.kind === "video" ? (
                <AssetVideo
                  src={item.src}
                  poster={item.poster}
                  className="size-full bg-muted object-contain"
                  label={`${title}, video ${i + 1}`}
                  fallback={
                    <a href={item.src} target="_blank" rel="noreferrer" className="m-auto text-sm underline">
                      Open video (opens in a new tab)
                    </a>
                  }
                />
              ) : (
                <CardImage
                  src={item.src}
                  fallbackSrc={item.fallbackSrc}
                  alt={`${title}, image ${i + 1}`}
                  fallback={fallback}
                  className="size-full object-contain"
                  onUnavailable={() => setFailed((keys) => [...keys, mediaKey(item)])}
                />
              )}
            </div>
          ))}
        </div>
        {multiple && (
          <>
            <button
              type="button"
              aria-label="Previous media"
              aria-controls={id}
              onClick={() => move(shown - 1)}
              className={cn(ARROW, "left-2")}
            >
              <ChevronLeft size={18} aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Next media"
              aria-controls={id}
              onClick={() => move(shown + 1)}
              className={cn(ARROW, "right-2")}
            >
              <ChevronRight size={18} aria-hidden />
            </button>
            {/* At the top: a playing video keeps its controls along the bottom. */}
            <span
              aria-live="polite"
              className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded-full bg-background/85 px-2 py-0.5 text-xs text-foreground tabular-nums shadow-sm"
            >
              {visible[shown]?.kind === "video" ? "Video" : "Image"} {shown + 1} of {visible.length}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
