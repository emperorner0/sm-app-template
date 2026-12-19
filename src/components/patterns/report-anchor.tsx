"use client";

import type { ComponentProps, MouseEvent } from "react";
import { usePresentationParams, writePresentationUrl } from "@/hooks/use-presentation-params";

/**
 * A fragment may also change a report filter while keeping the other applied URL choices.
 * `presentation` marks a query that only changes how loaded data shows, such as a chart's
 * measure: following it rewrites the URL in place and makes no request.
 */
export type ReportHref = string | { query: Record<string, string>; fragment: string; presentation?: boolean };
type AnchorProps = Omit<ComponentProps<"a">, "href">;

export function ReportAnchor({ href, children, ...props }: AnchorProps & { href: ReportHref }) {
  return typeof href === "string" ? (
    <a href={href} {...props}>
      {children}
    </a>
  ) : (
    <QueryAnchor {...href} {...props}>
      {children}
    </QueryAnchor>
  );
}

function QueryAnchor({
  query,
  fragment,
  presentation = false,
  children,
  ...props
}: AnchorProps & Exclude<ReportHref, string>) {
  const params = usePresentationParams();
  for (const [key, value] of Object.entries(query)) params.set(key, value);
  const href = `?${params}#${fragment}`;
  function followInPlace(event: MouseEvent<HTMLAnchorElement>) {
    props.onClick?.(event);
    // A new tab or window, or a click already handled, follows the link as usual.
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    writePresentationUrl(new URL(href, window.location.href));
    document.getElementById(fragment)?.scrollIntoView({ block: "start" });
  }
  return (
    <a href={href} {...props} onClick={presentation ? followInPlace : props.onClick}>
      {children}
    </a>
  );
}
