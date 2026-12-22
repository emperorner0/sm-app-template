"use client";

/**
 * The shadcn data-table pattern on TanStack Table: sortable columns, client
 * pagination over the rows the server sent, and a sticky header. Cells
 * arrive formatted from the server; `sort` carries the raw value to sort by.
 * When the query helper reported truncation, a footer says so, so a table is
 * never silently shorter than the data.
 */
import Link from "next/link";
import { Fragment, useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type CellContext,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, ExternalLink } from "lucide-react";
import { NativeSelect } from "@/components/ui/native-select";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { Disclosure } from "@/components/ui/disclosure";
import type { ChangeTone } from "@/lib/comparison";
import { CHANGE_TONE_CLASS } from "./change-tone";

export type DataTableColumn = {
  key: string;
  header: string;
  definition?: React.ReactNode;
  align?: "left" | "right";
  sortable?: boolean;
  /** Keep identifiers on one line on narrow screens. */
  nowrap?: boolean;
};
export type DataTableCell = {
  display: string;
  /** A change that is good or bad for its measure, colored like a KPI card's; see changeCell(). */
  tone?: ChangeTone;
  sort?: string | number | bigint | null;
  href?: string;
  onNavigate?: React.ComponentProps<typeof Link>["onNavigate"];
  /** `href` is a page in another system, such as a help desk: it opens in a new tab. */
  external?: boolean;
  leading?: React.ReactNode;
  /** An independent action below the cell value, outside its primary link. */
  secondary?: React.ReactNode;
  /**
   * A long name, such as an ad's: at most two lines, the full name on hover. Beside `leading`,
   * `secondary` sits under the name instead of under the whole cell. A `tone` cell is a short change, never clamped.
   */
  clamp?: boolean;
};
export type DataTableRow = { id: string; cells: Record<string, DataTableCell> };

/**
 * The cell's text; a clamped name breaks anywhere, since ad names rarely have spaces, and is capped
 * like the first column, so one long name in a later column cannot push the others off the table.
 */
function CellName({ cell }: { cell: DataTableCell }) {
  if (!cell.clamp) return cell.display;
  return (
    <span title={cell.display} className="line-clamp-2 max-w-40 wrap-anywhere whitespace-normal">
      {cell.display}
    </span>
  );
}

/** A stable component identity preserves focused links when rows or sorting update. */
function DataCell({ row, column }: CellContext<DataTableRow, unknown>) {
  const cell = row.original.cells[column.id];
  if (!cell) return null;
  const besideLeading = Boolean(cell.clamp && cell.leading && cell.secondary);
  // `leading` and `secondary` come from the server and can still be streaming here, when React warns that
  // an element beside a sibling has no key. Alone in a Fragment, each needs none.
  // A leading image belongs to the row's link: the picture opens the same detail as its name.
  const content = cell.leading ? (
    <div className="flex min-w-0 items-center gap-3">
      <Fragment>{cell.leading}</Fragment>
      {besideLeading ? (
        <span className="flex min-w-0 flex-col gap-1">
          <CellName cell={cell} />
          <Fragment>{cell.secondary}</Fragment>
        </span>
      ) : (
        <span className="min-w-0">
          <CellName cell={cell} />
        </span>
      )}
    </div>
  ) : cell.tone ? (
    <span className={cn("font-medium", CHANGE_TONE_CLASS[cell.tone])}>{cell.display}</span>
  ) : (
    <CellName cell={cell} />
  );
  const primary =
    cell.external && cell.href ? (
      <a
        href={cell.href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
      >
        {content}
        <ExternalLink aria-hidden className="size-3.5 shrink-0" />
      </a>
    ) : cell.href ? (
      <Link
        prefetch={false}
        href={cell.href}
        onNavigate={cell.onNavigate}
        scroll={false}
        className={cn("font-medium text-primary underline-offset-4 hover:underline", cell.leading && "block")}
      >
        {content}
      </Link>
    ) : (
      content
    );
  return cell.secondary && !besideLeading ? (
    // Under a right-aligned value in the wide table, the line beneath it aligns right too.
    <div className="flex flex-col items-start gap-1 sm:[.text-right>&]:items-end">
      {primary}
      <Fragment>{cell.secondary}</Fragment>
    </div>
  ) : (
    primary
  );
}

export function DataTable({
  caption,
  columns,
  rows,
  pageSize = 10,
  preservePageOnDataChange = false,
  paginate = true,
  stackOnMobile = false,
  mobileSort = true,
  mobilePairs = false,
  defaultSortLabel = "Default order",
  truncated = false,
  totals,
  totalsFirst = false,
  actions,
}: {
  caption: string;
  columns: DataTableColumn[];
  rows: DataTableRow[];
  pageSize?: number;
  /** For scope-keyed rankings that update row selection without changing the result set. */
  preservePageOnDataChange?: boolean;
  paginate?: boolean;
  /** Show each record as labelled rows on narrow screens. */
  stackOnMobile?: boolean;
  /** False for a short table in a fixed order, which needs no "Sort by" control above its stacked records. */
  mobileSort?: boolean;
  /** Stack each record's values two across, label over value, for a table of many short amounts. */
  mobilePairs?: boolean;
  defaultSortLabel?: string;
  truncated?: boolean;
  /** Full-query totals supplied by the server, never the visible page's sum. */
  totals?: DataTableRow;
  totalsFirst?: boolean;
  /** Footer controls beside the row count whenever page buttons are not shown, such as cursor links. */
  actions?: React.ReactNode;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const columnDefs: ColumnDef<DataTableRow>[] = columns.map((column) => ({
    id: column.key,
    header: column.header,
    accessorFn: (row) => {
      const cell = row.cells[column.key];
      return cell?.sort !== undefined ? (cell.sort ?? undefined) : cell?.display;
    },
    enableSorting: column.sortable ?? true,
    sortUndefined: "last",
    cell: DataCell,
  }));

  const table = useReactTable({
    data: rows,
    autoResetPageIndex: preservePageOnDataChange ? false : undefined,
    columns: columnDefs,
    state: { sorting },
    onSortingChange: (update) => {
      setSorting(update);
      if (preservePageOnDataChange) table.resetPageIndex();
    },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    ...(paginate ? { getPaginationRowModel: getPaginationRowModel(), initialState: { pagination: { pageSize } } } : {}),
  });
  const mobileSortColumns =
    stackOnMobile && mobileSort ? table.getAllLeafColumns().filter((column) => column.getCanSort()) : [];
  const paginated = paginate && table.getPageCount() > 1;
  const { pageIndex, pageSize: rowsPerPage } = table.getState().pagination;
  const firstVisible = pageIndex * rowsPerPage + 1;
  const lastVisible = Math.min(firstVisible + table.getRowModel().rows.length - 1, rows.length);

  const totalRow = totals && (
    <TableRow data-slot="query-total" className="bg-muted font-medium">
      {columns.map((column, index) =>
        index === 0 ? (
          <TableHead key={column.key} scope="row">
            {totals.cells[column.key]?.display}
          </TableHead>
        ) : (
          <TableCell
            key={column.key}
            data-mobile-label={stackOnMobile ? column.header : undefined}
            className={cn(column.align === "right" && "text-right tabular-nums")}
          >
            {totals.cells[column.key]?.display}
          </TableCell>
        ),
      )}
    </TableRow>
  );
  return (
    <div data-agent-target={caption} data-agent-component="DataTable" className="flex flex-col gap-3">
      {mobileSortColumns.length > 0 && (
        <label className="flex items-center gap-2 text-sm font-medium whitespace-nowrap sm:hidden">
          Sort by
          <NativeSelect
            aria-label={`Sort by column in ${caption}`}
            className="min-w-0 flex-1"
            value={sorting[0] ? (sorting[0].desc ? "-" : "+") + sorting[0].id : ""}
            onChange={(event) => {
              const value = event.target.value;
              table.setSorting(value ? [{ id: value.slice(1), desc: value.startsWith("-") }] : []);
            }}
          >
            <option value="">{defaultSortLabel}</option>
            {mobileSortColumns.flatMap((column) =>
              [false, true].map((desc) => (
                <option key={column.id + desc} value={(desc ? "-" : "+") + column.id}>
                  {column.columnDef.header?.toString()} ({desc ? "descending" : "ascending"})
                </option>
              )),
            )}
          </NativeSelect>
        </label>
      )}
      {/* Only a long table scrolls inside itself under a sticky header; a short one shows every row. */}
      <Table
        containerClassName={cn("rounded-xl border bg-card", table.getRowModel().rows.length > 12 && "max-h-[32rem]")}
        className={stackOnMobile ? cn("stacked-records", mobilePairs && "stacked-pairs") : undefined}
        regionLabel={caption}
      >
        <caption className="sr-only">{caption}</caption>
        <TableHeader className="sticky top-0 z-10 bg-muted">
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => {
                const column = columns.find((item) => item.key === header.column.id);
                const sorted = header.column.getIsSorted();
                const Icon = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ArrowUpDown;
                return (
                  <TableHead
                    key={header.id}
                    scope="col"
                    aria-label={column?.definition ? column.header : undefined}
                    className={cn("text-muted-foreground", column?.align === "right" && "text-right")}
                    aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                  >
                    {stackOnMobile && header.column.getCanSort() && <span className="sm:hidden">{column?.header}</span>}
                    {header.column.getCanSort() ? (
                      <button
                        type="button"
                        data-agent-element={`Sort by ${column?.header}`}
                        onClick={header.column.getToggleSortingHandler()}
                        className={cn(
                          "group/sort inline-flex min-h-9 items-center gap-2 rounded-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:min-h-11",
                          stackOnMobile && "max-sm:hidden",
                          column?.align === "right" ? "flex-row-reverse text-right" : "text-left",
                          sorted && "text-primary",
                        )}
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        {/* Only the sorted column shows its arrow; the others show theirs on hover or focus, in reserved space. */}
                        <Icon
                          aria-hidden
                          className={cn(
                            "size-3.5",
                            !sorted && "opacity-0 group-hover/sort:opacity-100 group-focus-visible/sort:opacity-100",
                          )}
                        />
                      </button>
                    ) : (
                      flexRender(header.column.columnDef.header, header.getContext())
                    )}
                    {column?.definition && (
                      <Disclosure summary="About this number" className="text-left font-normal whitespace-normal">
                        <div className="max-w-prose min-w-48 pb-1">{column.definition}</div>
                      </Disclosure>
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
          {totalsFirst && totalRow}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) => (
            <TableRow key={row.id}>
              {row.getVisibleCells().map((cell) => {
                const column = columns.find((item) => item.key === cell.column.id);
                return (
                  <TableCell
                    key={cell.id}
                    data-mobile-label={stackOnMobile ? column?.header : undefined}
                    className={cn(
                      column?.align === "right" && "text-right tabular-nums",
                      column?.nowrap && "max-w-none! whitespace-nowrap!",
                    )}
                  >
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
        {totalRow && !totalsFirst && <TableFooter>{totalRow}</TableFooter>}
      </Table>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground empty:hidden">
        {(paginated || truncated) && (
          <div className="flex flex-col gap-1">
            {paginated && (
              <span aria-live="polite" aria-atomic="true">
                {`${firstVisible}–${lastVisible} of ${rows.length} rows`}
              </span>
            )}
            {truncated && (
              <span>{`Showing the first ${rows.length} rows; more rows matched than this view loads.`}</span>
            )}
          </div>
        )}
        {paginated ? (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              data-agent-element="Previous page"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
            >
              Previous
            </Button>
            <span>
              Page {table.getState().pagination.pageIndex + 1} of {table.getPageCount()}
            </span>
            <Button
              variant="outline"
              size="sm"
              data-agent-element="Next page"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
            >
              Next
            </Button>
          </div>
        ) : (
          // A fragment makes server-built actions a single child here, not an unkeyed list item.
          <>{actions}</>
        )}
      </div>
    </div>
  );
}
