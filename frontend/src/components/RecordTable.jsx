import React, { useState } from "react";

export default function RecordTable({ records = [], emptyText = "No records to display." }) {
  const [viewMode, setViewMode] = useState("table");

  if (!records || records.length === 0) {
    return (
      <div className="p-6 text-center text-sm text-slate-500 bg-slate-50 rounded-lg border border-slate-200">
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
      <div className="flex items-center justify-between">
        <span className="text-xs text-slate-500">
          Showing {records.length} record{records.length === 1 ? "" : "s"}
        </span>
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setViewMode("table")}
            className={`px-2.5 py-1 rounded-md font-medium ${
              viewMode === "table" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
            }`}
          >
            Table View
          </button>
          <button
            type="button"
            onClick={() => setViewMode("json")}
            className={`px-2.5 py-1 rounded-md font-medium ${
              viewMode === "json" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
            }`}
          >
            Raw JSON
          </button>
        </div>
      </div>

      {viewMode === "table" ? (
        <div className="overflow-auto border border-slate-200 rounded-lg flex-1">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase sticky top-0">
              <tr>
                {columns.map((col) => (
                  <th key={col} className="px-3 py-2 font-semibold whitespace-nowrap">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {records.map((rec, idx) => (
                <tr key={rec._id || rec.customer_id || rec.order_id || idx} className="hover:bg-slate-50">
                  {columns.map((col) => {
                    const val = rec[col];
                    const display =
                      val === null || val === undefined
                        ? "—"
                        : typeof val === "object"
                        ? JSON.stringify(val)
                        : String(val);
                    return (
                      <td key={col} className="px-3 py-2 font-mono text-slate-800 whitespace-nowrap">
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
        <pre className="flex-1 overflow-auto bg-slate-900 text-slate-100 p-4 rounded-lg text-xs font-mono">
          {JSON.stringify(records, null, 2)}
        </pre>
      )}
    </div>
  );
}
