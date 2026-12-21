import Link from "next/link";

/**
 * Links to the reports that answer the neighboring questions, as one short row under a report's
 * title. Each link says in a few words what that report answers: a phrase, never a sentence.
 * Build each `href` with `reportLink`, which keeps the store and dates.
 */
export function RelatedReports({ reports }: { reports: readonly { label: string; answers: string; href: string }[] }) {
  return (
    <nav aria-label="Related reports" className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm">
      <span className="text-muted-foreground">Related</span>
      {reports.map(({ label, answers, href }) => (
        <span key={href}>
          <Link prefetch={false} className="font-medium underline underline-offset-4" href={href}>
            {label}
          </Link>{" "}
          <span className="text-muted-foreground">{answers}</span>
        </span>
      ))}
    </nav>
  );
}
