import { EvidenceHeading } from "./evidence-heading";
import { formatCount, formatLabel } from "@/lib/format";
import { orderAnswers, signalGroup, type Answer, type OrderAttribution } from "./attribution";

/** A channel with the source / medium behind it, or a dash for none. */
function AnswerValue({ answer }: { answer: Answer | null }) {
  if (!answer) return <dd>—</dd>;
  const tag = [answer.source, answer.medium].some((value) => value !== null)
    ? `${answer.source ?? "(none)"} / ${answer.medium ?? "(none)"}`
    : null;
  return (
    <dd className="break-words">
      <span className="font-medium">{formatLabel(answer.channel)}</span>
      {tag && <span className="block text-xs text-muted-foreground">{tag}</span>}
    </dd>
  );
}

/**
 * The order's two answers side by side: the one source it is attributed to, and the credit the
 * multi-touch models give its journey. They can differ, and neither replaces the other.
 */
function OrderAnswers({ data }: { data: OrderAttribution }) {
  const { source, journey } = orderAnswers(data);
  return (
    <div className="grid gap-3 sm:grid-cols-2" data-testid="order-answers">
      <section aria-labelledby="order-source-heading" className="space-y-2 rounded-md border p-3">
        <h4 id="order-source-heading" className="font-medium">
          Order source
        </h4>
        <p className="text-xs text-muted-foreground">The one source reports attribute this order to.</p>
        {source.state === "one" ? (
          <dl>
            <AnswerValue answer={source.winner} />
          </dl>
        ) : (
          <p>{source.state === "none" ? "No order source was published." : "Several order sources were published."}</p>
        )}
      </section>
      <section aria-labelledby="journey-credit-heading" className="space-y-2 rounded-md border p-3">
        <h4 id="journey-credit-heading" className="font-medium">
          Journey credit
        </h4>
        <p className="text-xs text-muted-foreground">What the multi-touch models credit for this order.</p>
        {journey.empty ? (
          <p>
            The models credit no marketing channel for this order: it has no tracked journey, or none of its touches is
            a creditable channel touch (email and SMS are not). The order source still applies.
          </p>
        ) : (
          <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-3 gap-y-2">
            <dt className="text-muted-foreground">First creditable touch</dt>
            <AnswerValue answer={journey.first} />
            <dt className="text-muted-foreground">Last creditable touch</dt>
            <AnswerValue answer={journey.last} />
          </dl>
        )}
      </section>
    </div>
  );
}

export function AttributionView({ data }: { data: OrderAttribution }) {
  return (
    <section aria-labelledby="order-attribution-heading" className="mt-6 space-y-4 text-sm">
      <EvidenceHeading>Why attributed here?</EvidenceHeading>
      <OrderAnswers data={data} />
      <h4 className="font-medium">All evidence</h4>
      <p>
        {data.winnerCount === 1n
          ? "One published priority-1 traffic winner."
          : data.winnerCount === 0n
            ? "No published priority-1 winner was found. Supporting evidence does not establish a winner."
            : `${formatCount(data.winnerCount)} priority-1 rows were published. The winner is ambiguous and requires source review.`}
      </p>
      <p className="text-muted-foreground">
        Priority is a per-order rank. A winning row need not have supplied every final UTM field. These rows carry
        evidence, not allocated order revenue. MTA, survey and discount-code context do not compete for primary credit.
      </p>
      {data.truncated && (
        <p role="status">
          Showing the first 100 signals. More signals exist; the winner count covers all matching signals.
        </p>
      )}
      <ol className="space-y-4">
        {data.signals.map((row, index) => (
          <li key={index} className="space-y-2 rounded-md border p-3">
            <p className="font-medium">{signalGroup(row)}</p>
            <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-3 gap-y-2">
              {[
                ["Evidence source", row.evidence_source],
                [
                  "Rank",
                  row.sm_utm_final_source_priority === null
                    ? "Not ranked"
                    : formatCount(row.sm_utm_final_source_priority),
                ],
                ["Marketing channel", row.sm_marketing_channel],
                ["Canonical source", row.sm_utm_source],
                ["Canonical medium", row.sm_utm_medium],
                ["Inference method", row.sm_attribution_inference_method],
              ].map(([label, value]) => (
                <div className="contents" key={label}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="break-words">{value ?? "Unavailable / not applicable"}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ol>
      <p>
        Raw identifiers, URLs and survey answers are excluded. Account attribution windows and model settings are
        unknown.
      </p>
      <p className="flex flex-wrap gap-3">
        <a
          className="underline"
          href="https://docs.sourcemedium.com/data-transformations/attribution-source-hierarchy"
          target="_blank"
          rel="noreferrer"
        >
          Attribution Source Hierarchy
        </a>
        <a
          className="underline"
          href="https://docs.sourcemedium.com/mta/mta-attribution-rules"
          target="_blank"
          rel="noreferrer"
        >
          MTA Attribution Rules
        </a>
      </p>
    </section>
  );
}
