import React from "react";

function fmt(val) {
  if (val === null || val === undefined) return "(empty)";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

/** Readable "what changed" table for validation modified_details. */
export default function FieldDiffTable({ details = [], expectedLabel = "In backup", actualLabel = "Found now" }) {
  if (!details.length) return null;
  return (
    <div className="overflow-auto border border-amber-200 rounded-lg max-h-72">
      <table className="w-full text-xs text-left">
        <thead className="bg-amber-50 text-amber-900 uppercase sticky top-0">
          <tr>
            <th className="px-3 py-2 font-semibold">Record</th>
            <th className="px-3 py-2 font-semibold">Field</th>
            <th className="px-3 py-2 font-semibold">{expectedLabel}</th>
            <th className="px-3 py-2 font-semibold">{actualLabel}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-amber-100 bg-white">
          {details.flatMap((d) =>
            (d.changes || []).map((c, i) => (
              <tr key={`${d.record_id}-${c.field}`}>
                <td className="px-3 py-2 font-mono font-semibold text-slate-800">
                  {i === 0 ? d.record_id : ""}
                </td>
                <td className="px-3 py-2 font-mono text-slate-700">{c.field}</td>
                <td className="px-3 py-2 font-mono text-emerald-800 bg-emerald-50/60">{fmt(c.expected)}</td>
                <td className="px-3 py-2 font-mono text-amber-950 bg-amber-100/70 font-semibold">
                  {fmt(c.actual)}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
