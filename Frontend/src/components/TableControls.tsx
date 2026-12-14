import React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export const PAGE_LIMIT_OPTIONS = [5, 10, 25, 50, 100];

export function paginateList<T>(items: T[], page: number, limit: number) {
  const safeLimit = Math.max(1, limit);
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safeLimit));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIdx = (safePage - 1) * safeLimit;
  return {
    rows: items.slice(startIdx, startIdx + safeLimit),
    page: safePage,
    totalPages,
    totalItems,
    startNum: totalItems === 0 ? 0 : startIdx + 1,
    endNum: Math.min(totalItems, startIdx + safeLimit),
  };
}

interface TablePaginationBarProps {
  page: number;
  totalPages: number;
  totalItems: number;
  startNum: number;
  endNum: number;
  onPageChange: (nextPage: number) => void;
  label?: string;
}

export const TablePaginationBar: React.FC<TablePaginationBarProps> = ({
  page,
  totalPages,
  totalItems,
  startNum,
  endNum,
  onPageChange,
  label = "items",
}) => {
  if (totalItems === 0) return null;
  return (
    <div className="bsg-pager">
      <span className="mono">
        Showing {startNum}–{endNum} of {totalItems.toLocaleString()} {label}
      </span>
      <div className="bsg-pager__btns">
        <button
          type="button"
          className="btn btn-outline btn-sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft size={13} aria-hidden="true" /> Prev
        </button>
        <span className="mono" style={{ minWidth: 52, textAlign: "center" }}>
          {page} / {totalPages}
        </span>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next <ChevronRight size={13} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};
