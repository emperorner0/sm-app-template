import { CommercePage } from "@/features/commerce/page";
import type { SearchParams } from "@/lib/filters";
export const metadata = { title: "Order journeys" };
export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return <CommercePage module="attribution" params={await searchParams} />;
}
