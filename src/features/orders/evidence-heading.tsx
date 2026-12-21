"use client";

import { useEffect, useRef } from "react";

/** Brought into view when it arrives: a report links here, and the drawer opens at the order's details above it. */
export function EvidenceHeading({ children }: { children: React.ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.scrollIntoView({ block: "start" }), []);
  return (
    <h3 ref={heading} id="order-attribution-heading" className="scroll-mt-4 font-semibold">
      {children}
    </h3>
  );
}
