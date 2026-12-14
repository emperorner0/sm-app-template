import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ProductCosts } from "./costs";
import { formatPercent } from "@/lib/format";

it("warns about both missing and zero costs without treating an empty scope as zero coverage", () => {
  const render = (lines: bigint, missing: bigint, zero: bigint) =>
    renderToStaticMarkup(
      <ProductCosts
        diagnostic="cost"
        data={{ lines, missing_cost_lines: missing, zero_cost_lines: zero, ordered_units: null, refunded_units: null }}
      />,
    );
  const html = render(8n, 1n, 2n);
  expect(html).toContain(formatPercent(3 / 8));
  expect(html).toContain("Gross profit may be overstated");
  expect(render(8n, 0n, 0n)).not.toContain("overstated");
  expect(render(0n, 0n, 0n)).not.toContain("overstated");
});
