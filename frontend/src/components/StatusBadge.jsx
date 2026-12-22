import React from "react";

const STYLES = {
  SUCCESS: "bg-emerald-50 text-emerald-700 border-emerald-200",
  PASS: "bg-emerald-50 text-emerald-700 border-emerald-200",
  VERIFIED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  healthy: "bg-emerald-50 text-emerald-700 border-emerald-200",
  Critical: "bg-rose-50 text-rose-700 border-rose-200",
  High: "bg-amber-50 text-amber-800 border-amber-200",
  Medium: "bg-sky-50 text-sky-700 border-sky-200",
  Low: "bg-slate-100 text-slate-700 border-slate-200",
  FAILED: "bg-rose-50 text-rose-700 border-rose-200",
  FAIL: "bg-rose-50 text-rose-700 border-rose-200",
  MISMATCH: "bg-rose-50 text-rose-700 border-rose-200",
  ERROR: "bg-rose-50 text-rose-700 border-rose-200",
  degraded: "bg-rose-50 text-rose-700 border-rose-200",
  EMPTY: "bg-amber-50 text-amber-800 border-amber-200",
  WARNING: "bg-amber-50 text-amber-800 border-amber-200",
  PENDING: "bg-slate-100 text-slate-700 border-slate-200",
  UNCHECKED: "bg-slate-100 text-slate-600 border-slate-200",
  SKIPPED: "bg-slate-100 text-slate-600 border-slate-200",
  NEVER_RUN: "bg-slate-100 text-slate-600 border-slate-200",
  UNTESTED: "bg-slate-100 text-slate-600 border-slate-200",
  INFO: "bg-indigo-50 text-indigo-700 border-indigo-200",
};

export default function StatusBadge({ value, label }) {
  const style = STYLES[value] || "bg-slate-100 text-slate-700 border-slate-200";
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${style}`}
    >
      {label || value}
    </span>
  );
}
