import React from "react";

const TONE_OK = "bg-ok/15 text-ok";
const TONE_DANGER = "bg-accent-3/15 text-accent-3";
const TONE_WARN = "bg-accent-2/15 text-accent-2";
const TONE_ACCENT = "bg-accent/15 text-accent";
const TONE_MUTED = "bg-white/[0.06] text-muted";

const STYLES = {
  SUCCESS: TONE_OK,
  PASS: TONE_OK,
  VERIFIED: TONE_OK,
  healthy: TONE_OK,
  Critical: TONE_DANGER,
  High: TONE_WARN,
  Medium: TONE_ACCENT,
  Low: TONE_MUTED,
  FAILED: TONE_DANGER,
  FAIL: TONE_DANGER,
  MISMATCH: TONE_DANGER,
  ERROR: TONE_DANGER,
  degraded: TONE_DANGER,
  EMPTY: TONE_WARN,
  WARNING: TONE_WARN,
  PENDING: TONE_MUTED,
  UNCHECKED: TONE_MUTED,
  SKIPPED: TONE_MUTED,
  NEVER_RUN: TONE_MUTED,
  UNTESTED: TONE_MUTED,
  INFO: TONE_ACCENT,
};

export default function StatusBadge({ value, label }) {
  const style = STYLES[value] || TONE_MUTED;
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-[8px] px-2 py-1 text-[11px] font-medium ${style}`}
    >
      {label || value}
    </span>
  );
}
