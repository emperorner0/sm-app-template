"use client";

import { useId } from "react";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/hooks/use-hydrated";
import { useCopy } from "@/lib/use-copy";

const LABELS = { idle: "Copy request", copying: "Copying…", copied: "Copied", failed: "Copy failed" } as const;

/**
 * A ready-made request for SourceMedium about tags no channel rule matched, shown in full so it can be read
 * or selected by hand, with a button that copies it. It sends nothing.
 */
export function SupportRequest({ text }: { text: string }) {
  const { state, copy } = useCopy();
  const hydrated = useHydrated();
  const id = useId();
  return (
    <div className="flex flex-col gap-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={id} className="text-sm font-medium">
          Ask SourceMedium to review these tags
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hydrated || state === "copying"}
          onClick={() => void copy(text)}
          data-agent-target="Copy request"
        >
          {LABELS[state]}
        </Button>
      </div>
      <textarea
        aria-labelledby={id}
        readOnly
        value={text}
        rows={Math.min(12, text.split("\n").length + 1)}
        className="w-full resize-y rounded-md border bg-muted/40 p-2 font-mono text-xs"
      />
      <p className="sr-only" aria-live="polite">
        {state === "copied" ? "Request copied" : state === "failed" ? "Copy failed; select the text instead" : ""}
      </p>
    </div>
  );
}
