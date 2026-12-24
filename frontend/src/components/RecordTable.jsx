import React, { useMemo, useState } from "react";

// Mirrors backend/app/utils/canonical_json.py ID_CANDIDATE_KEYS so highlights match the diff engine.
const ID_KEYS = ["record_id", "customer_id", "order_id", "transaction_id", "id", "_id"];

export function recordId(rec, idx) {
  for (const key of ID_KEYS) {
    const v = rec?.[key];
    if (v !== null && v !== undefined && String(v).trim() !== "") return String(v);
  }
  return `__row_${idx}`;
}

function formatValue(val) {
  if (val === null || val === undefined) return "—";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

const ROW_STATUS = {
  deleted: { row: "bg-rose-50 text-rose-900", tag: "bg-rose-600 text-white", label: "Deleted" },
  modified: { row: "bg-amber-50/70", tag: "bg-amber-500 text-white", label: "Changed" },
  added: { row: "bg-sky-50", tag: "bg-sky-600 text-white", label: "Extra" },
  ok: { row: "", tag: "bg-emerald-100 text-emerald-800", label: "OK" },
};

/**
 * Table/JSON record viewer with optional visual damage highlighting.
 *
 * - missingRecords: full rows that exist in the backup but not in this table (shown in red, struck through).
 * - diffDetails: [{ record_id, changes: [{ field, expected, actual }] }] (changed cells shown in amber,
 *   with the original backup value underneath).
 * - extraIds: ids present here but not in the backup (shown in blue).
 * - emptyAction: { label, onClick, disabled } renders a 1-click button inside the empty state.
 */
export default function RecordTable({
  records = [],
  emptyText = "No records to display.",
  emptyAction = null,
  missingRecords = [],
  diffDetails = [],
  extraIds = [],
}) {
  const [viewMode, setViewMode] = useState("table");
  const [onlyProblems, setOnlyProblems] = useState(false);

  const highlighting = missingRecords.length > 0 || diffDetails.length > 0 || extraIds.length > 0;

  const changesById = useMemo(() => {
    const map = {};
    for (const d of diffDetails || []) {
      map[String(d.record_id)] = Object.fromEntries((d.changes || []).map((c) => [c.field, c]));
    }
    return map;
  }, [diffDetails]);

  const rows = useMemo(() => {
    const extra = new Set((extraIds || []).map(String));
    const live = (records || []).map((rec, idx) => {
      const id = recordId(rec, idx);
      const status = changesById[id] ? "modified" : extra.has(id) ? "added" : "ok";
      return { id, rec, status };
    });
    const gone = (missingRecords || []).map((rec, idx) => ({
      id: recordId(rec, idx),
      rec,
      status: "deleted",
    }));
    return [...live, ...gone].sort((a, b) =>
      a.id.localeCompare(b.id, undefined, { numeric: true })
    );
  }, [records, missingRecords, extraIds, changesById]);

  if (rows.length === 0) {
    return (
      <div className="p-6 text-center text-sm text-slate-500 bg-slate-50 rounded-lg border border-dashed border-slate-300 space-y-3">
        <div>{emptyText}</div>
        {emptyAction && (
          <button
            type="button"
            onClick={emptyAction.onClick}
            disabled={emptyAction.disabled}
            className="px-3.5 py-1.5 text-xs font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50"
          >
            {emptyAction.label}
          </button>
        )}
      </div>
    );
  }

  const visibleRows = onlyProblems ? rows.filter((r) => r.status !== "ok") : rows;
  const columns = Array.from(
    rows.reduce((set, { rec }) => {
      Object.keys(rec || {}).forEach((k) => set.add(k));
      return set;
    }, new Set())
  );
  const counts = rows.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] || 0) + 1 }), {});

  return (
    <div className="space-y-2.5 flex-1 min-h-0 flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-slate-500">
          {records.length} row{records.length === 1 ? "" : "s"} in this table
          {counts.deleted ? ` • ${counts.deleted} deleted` : ""}
        </span>
        <div className="flex items-center gap-2">
          {highlighting && viewMode === "table" && (
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyProblems}
                onChange={(e) => setOnlyProblems(e.target.checked)}
                className="rounded border-slate-300"
              />
              Only show problems
            </label>
          )}
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
            {[
              ["table", "Table"],
              ["json", "Raw JSON"],
            ].map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={`px-2.5 py-1 rounded-md font-medium ${
                  viewMode === mode ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {highlighting && viewMode === "table" && (
        <div className="flex flex-wrap gap-3 text-[11px] text-slate-600">
          <span className="inline-flex items-center gap-1">
            <span className="w-3 h-3 rounded-sm bg-rose-200 border border-rose-300" /> Deleted row
            ({counts.deleted || 0})
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-3 h-3 rounded-sm bg-amber-200 border border-amber-300" /> Changed
            value ({counts.modified || 0})
          </span>
          {counts.added ? (
            <span className="inline-flex items-center gap-1">
              <span className="w-3 h-3 rounded-sm bg-sky-200 border border-sky-300" /> Extra row (
              {counts.added})
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1">
            <span className="w-3 h-3 rounded-sm bg-white border border-slate-300" /> Matches
            backup ({counts.ok || 0})
          </span>
        </div>
      )}

      {viewMode === "table" ? (
        <div className="overflow-auto border border-slate-200 rounded-lg flex-1">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase sticky top-0 z-10">
              <tr>
                {highlighting && <th className="px-3 py-2 font-semibold">Status</th>}
                {columns.map((col) => (
                  <th key={col} className="px-3 py-2 font-semibold whitespace-nowrap">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visibleRows.map(({ id, rec, status }) => {
                const style = ROW_STATUS[status];
                const changes = changesById[id] || {};
                return (
                  <tr key={`${status}-${id}`} className={style.row || "hover:bg-slate-50"}>
                    {highlighting && (
                      <td className="px-3 py-2">
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${style.tag}`}
                        >
                          {style.label}
                        </span>
                      </td>
                    )}
                    {columns.map((col) => {
                      const change = changes[col];
                      if (change) {
                        return (
                          <td
                            key={col}
                            className="px-3 py-1.5 font-mono whitespace-nowrap bg-amber-100 border-x border-amber-200"
                            title={`Backup value: ${formatValue(change.expected)}`}
                          >
                            <div className="text-amber-950 font-semibold">
                              {formatValue(change.actual)}
                            </div>
                            <div className="text-[10px] text-slate-500 line-through">
                              {formatValue(change.expected)}
                            </div>
                          </td>
                        );
                      }
                      return (
                        <td
                          key={col}
                          className={`px-3 py-2 font-mono whitespace-nowrap ${
                            status === "deleted" ? "line-through text-rose-800/80" : "text-slate-800"
                          }`}
                        >
                          {formatValue(rec[col])}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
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
