import { describe, expect, it } from "vitest";
import { WarehouseError, classifyBigQueryError } from "./warehouse-error";

describe("classifyBigQueryError notFound table parsing", () => {
  const notFound = (message: string) =>
    classifyBigQueryError(404, { error: { code: 404, message, errors: [{ reason: "notFound", message }] } });

  it.each([
    [
      "standard project and table with location",
      "Not found: Table sm-demotenant:sm_transformed_v2.rpt_live_executive_summary_hourly was not found in location US",
      "sm-demotenant.sm_transformed_v2.rpt_live_executive_summary_hourly",
    ],
    [
      "domain-scoped project id",
      "Not found: Table example.com:my-project:sm_transformed_v2.rpt_live_executive_summary_hourly was not found in location US",
      "example.com:my-project.sm_transformed_v2.rpt_live_executive_summary_hourly",
    ],
    [
      "hyphenated table id",
      "Not found: Table sm-demotenant:sm_transformed_v2.rpt-live-hourly was not found in location US",
      "sm-demotenant.sm_transformed_v2.rpt-live-hourly",
    ],
    [
      "domain-scoped project id and hyphenated table id without location",
      "Not found: Table sub.example.com:my-proj_1:my_ds.my-table_2 was not found",
      "sub.example.com:my-proj_1.my_ds.my-table_2",
    ],
  ])("extracts qualified relation for %s", (_, message, relation) => {
    const error = notFound(message);
    expect(error.kind).toBe("not_found");
    expect(error.relation).toBe(relation);
    expect(WarehouseError.isMissingTable(error, `\`${relation}\``)).toBe(true);
    expect(WarehouseError.isMissingTable(error, "`other.ds.table`")).toBe(false);
  });

  it.each(["Not found: Dataset sm-demotenant:sm_transformed_v2", "Not found: Job sm-demotenant:US.job-123"])(
    "leaves relation null for non-table 404 (%s)",
    (message) => {
      const error = notFound(message);
      expect(error.kind).toBe("not_found");
      expect(error.relation).toBeNull();
      expect(WarehouseError.isMissingTable(error, "`sm-demotenant.sm_transformed_v2.t`")).toBe(false);
    },
  );
});
