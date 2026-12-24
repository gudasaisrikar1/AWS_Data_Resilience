import React, { useState } from "react";

export default function RecordTable({ records = [], emptyText = "No records to display." }) {
  const [viewMode, setViewMode] = useState("table");

  if (!records || records.length === 0) {
    return (
      <div className="rounded-[14px] border border-dashed border-line-strong bg-white/[0.02] p-6 text-center text-[12.5px] text-muted">
        {emptyText}
      </div>
    );
  }

  const columns = Array.from(
    records.reduce((set, rec) => {
      Object.keys(rec || {}).forEach((k) => set.add(k));
      return set;
    }, new Set())
  );

  return (
    <div className="space-y-2.5 flex-1 min-h-0 flex flex-col">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11.5px] text-faint">
          Showing {records.length} record{records.length === 1 ? "" : "s"}
        </span>
        <div className="segmented">
          <button
            type="button"
            data-active={viewMode === "table"}
            onClick={() => setViewMode("table")}
          >
            Table View
          </button>
          <button
            type="button"
            data-active={viewMode === "json"}
            onClick={() => setViewMode("json")}
          >
            Raw JSON
          </button>
        </div>
      </div>

      {viewMode === "table" ? (
        <div className="overflow-auto rounded-[14px] border border-line bg-bg/40 flex-1">
          <table className="w-full text-left text-[12px]">
            <thead className="sticky top-0 bg-surface-2/95 backdrop-blur border-b border-line text-faint uppercase">
              <tr>
                {columns.map((col) => (
                  <th
                    key={col}
                    className="px-3 py-2 text-[10.5px] font-medium tracking-[0.06em] whitespace-nowrap"
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {records.map((rec, idx) => (
                <tr
                  key={rec._id || rec.customer_id || rec.order_id || idx}
                  className="transition-colors hover:bg-white/[0.03]"
                >
                  {columns.map((col) => {
                    const val = rec[col];
                    const display =
                      val === null || val === undefined
                        ? "—"
                        : typeof val === "object"
                        ? JSON.stringify(val)
                        : String(val);
                    return (
                      <td
                        key={col}
                        className="px-3 py-2 font-mono text-[11.5px] text-fg/85 whitespace-nowrap"
                      >
                        {display}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <pre className="flex-1 overflow-auto rounded-[14px] border border-line bg-bg p-4 text-[11.5px] font-mono text-fg/85">
          {JSON.stringify(records, null, 2)}
        </pre>
      )}
    </div>
  );
}
