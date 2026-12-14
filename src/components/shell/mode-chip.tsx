/**
 * Always visible. The worst outcome is someone presenting synthetic numbers
 * as real, so the sample chip is loud and the live chip is calm. On a touch
 * screen only its tap area grows, so the chip keeps its size.
 */
import { CircleCheck, FlaskConical } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";

export function ModeChip({ mode }: { mode: "sample" | "live" }) {
  const sample = mode === "sample";
  return (
    <Link
      prefetch={false}
      href="/connection"
      title="Connection details and diagnostics"
      data-testid="mode-chip"
      className={cn(
        "relative inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-1 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:px-3 pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2.5 max-sm:[&>svg]:hidden",
        sample ? "border-warning/50 bg-warning-soft text-warning" : "border-success/40 bg-success-soft text-success",
      )}
    >
      {sample ? <FlaskConical className="size-3.5" aria-hidden /> : <CircleCheck className="size-3.5" aria-hidden />}
      {sample ? "Sample data" : "Live data"}
    </Link>
  );
}
