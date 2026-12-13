"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
/** A hidden tab spends nothing on polling; returning to it refreshes once. */
export function LiveRefresh() {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    // Just past the 60s Live query cache TTL so automatic refreshes do not race cache expiry.
    const interval = window.setInterval(refresh, 62_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);
  return null;
}
