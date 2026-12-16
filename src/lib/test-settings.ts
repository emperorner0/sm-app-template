/**
 * The app.config.ts values the tests are written for, as the template ships them. Owners change
 * them; unit and browser tests keep these, so a locale or a date default never stops a deploy.
 * The app you deploy uses app.config.ts.
 */
export const TEST_SETTINGS = {
  locale: "en-US",
  currency: null,
  dateRange: { defaultDays: 28, maxDays: 92 },
  summaryMaxDays: 366,
  defaultSalesChannels: [],
};
