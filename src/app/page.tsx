import { notFound, redirect } from "next/navigation";
import { appConfig } from "@/app.config";
import { withParams, type SearchParams } from "@/lib/filters";

/**
 * The home page is the first navigation entry, so removing any one view never leaves "/" broken.
 * It sits outside the (app) group on purpose: there the shell resolves the viewer and the
 * navigation reads every report's availability before this redirect could leave, 3 to 4
 * seconds in production (2026-12); under the root layout alone it answers at once, and the
 * entry it opens runs the shell and its checks. A link's parameters (a store, campaign tags)
 * carry to the view it opens; the entry's own parameters win.
 */
export default async function Home({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const first = appConfig.nav[0];
  if (!first) notFound();
  const entry = new URL(first.href, "https://app.invalid");
  redirect(withParams(entry.pathname, await searchParams, Object.fromEntries(entry.searchParams)));
}
