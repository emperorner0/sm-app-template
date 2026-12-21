/**
 * Links to a report's own sections, as one labeled row above them. Each `title` is the section's
 * title as the page shows it, so the link and its heading read the same.
 */
export function JumpLinks({
  report,
  sections,
  className,
}: {
  /** The report's name, for the row's accessible name. */
  report: string;
  sections: readonly { id: string; title: string }[];
  className?: string;
}) {
  return (
    <nav aria-label={`${report} report sections`} className={className}>
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm">
        <span className="text-muted-foreground">Jump to</span>
        {sections.map(({ id, title }) => (
          <a key={id} className="font-medium text-primary underline-offset-4 hover:underline" href={`#${id}`}>
            {title}
          </a>
        ))}
      </div>
    </nav>
  );
}
