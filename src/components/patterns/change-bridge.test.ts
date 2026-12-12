import { expect, it } from "vitest";
import { bridgeSteps } from "./change-bridge";
it("draws each contribution from the previous endpoint and the net from zero", () => {
  const result = bridgeSteps([60n, -100n, 30n]);
  expect(result.zero).toBe(40);
  expect(result.total).toBe(-10n);
  expect(result.steps.map(({ left, width }) => [left, width])).toEqual([
    [40, 60],
    [0, 100],
    [0, 30],
    [30, 10],
  ]);
});
it("retains the exact residual and never draws a minimum bar for zero", () => {
  const n = 10n ** 36n;
  expect(bridgeSteps([n, -n + 1n]).total).toBe(1n);
  expect(bridgeSteps([0n, 0n]).steps.every((s) => s.width === 0 && s.left === 50)).toBe(true);
});
