import React, { useEffect, useState } from "react";
import { Check, ArrowRight, Sparkles, X } from "lucide-react";
import { api } from "../services/api";

const DEMO_DATASET = "customers";
const DISASTER_EVENTS = new Set(["DEMO_DISASTER_SIMULATED", "DEMO_BACKUP_CORRUPTED"]);

const ts = (iso) => (iso ? new Date(iso).getTime() : 0);

/**
 * First-run guide on the Overview page. Every tick is computed from real backend
 * state (dataset rows, backups, audit trail, recovery reports), never stored guesses.
 */
export default function NextActionChecklist({ datasetsHealth = [], onNavigate, refreshKey }) {
  const [events, setEvents] = useState([]);
  const [reports, setReports] = useState([]);
  const [hidden, setHidden] = useState(() => {
    try {
      return sessionStorage.getItem("resilience_hide_checklist") === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    let alive = true;
    Promise.all([
      api.listAudit(200).catch(() => []),
      api.listReports(DEMO_DATASET).catch(() => []),
    ]).then(([ev, reps]) => {
      if (!alive) return;
      setEvents(Array.isArray(ev) ? ev : []);
      setReports(Array.isArray(reps) ? reps : []);
    });
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  const ds = datasetsHealth.find((d) => d.dataset_name === DEMO_DATASET);
  const hasRows = (ds?.record_count ?? 0) > 0 || (ds?.backup_count ?? 0) > 0;
  const lastBackupAt = ts(ds?.last_backup_at);
  const hasBackup = (ds?.backup_count ?? 0) > 0;
  const lastDisasterAt = Math.max(
    0,
    ...events
      .filter((e) => DISASTER_EVENTS.has(e.event_type) && e.dataset === DEMO_DATASET)
      .map((e) => ts(e.timestamp))
  );
  const hasDisaster = hasBackup && lastDisasterAt > 0 && lastDisasterAt >= lastBackupAt;
  const lastRecoveryAt = Math.max(0, ...reports.map((r) => ts(r.restore_started_at)));
  const hasRecovered = hasDisaster && lastRecoveryAt >= lastDisasterAt;

  const steps = [
    { label: "Load 25 sample customers", done: hasRows, cta: "Open Demo Lab" },
    { label: "Create a backup", done: hasBackup, cta: "Back up now" },
    { label: "Simulate a failure", done: hasDisaster, cta: "Break something" },
    { label: "Recover & verify", done: hasRecovered, cta: "Recover now" },
  ];
  const nextIdx = steps.findIndex((s) => !s.done);
  const allDone = nextIdx === -1;

  if (hidden && !allDone) {
    return (
      <button
        type="button"
        onClick={() => {
          setHidden(false);
          try {
            sessionStorage.removeItem("resilience_hide_checklist");
          } catch {
            /* ignore */
          }
        }}
        className="text-xs font-semibold text-indigo-600 hover:underline"
      >
        Show the getting-started guide
      </button>
    );
  }
  if (hidden) return null;

  return (
    <div className="rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-50 to-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-indigo-600 text-white">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs font-bold uppercase text-indigo-700">
              {allDone ? "You've seen the whole flow" : "Next recommended action"}
            </div>
            <div className="text-base font-semibold text-slate-900">
              {allDone
                ? "Drill complete: data was broken, detected and recovered with proof."
                : `Step ${nextIdx + 1}: ${steps[nextIdx].label}`}
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              New here? These four steps show everything this platform does, in about a minute.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate(allDone ? "reports" : "demo")}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
          >
            {allDone ? "See the proof" : steps[nextIdx].cta}
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setHidden(true);
              try {
                sessionStorage.setItem("resilience_hide_checklist", "1");
              } catch {
                /* ignore */
              }
            }}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white"
            aria-label="Hide guide"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <ol className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        {steps.map((s, i) => {
          const active = i === nextIdx;
          return (
            <li
              key={s.label}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border text-sm ${
                s.done
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                  : active
                  ? "border-indigo-300 bg-white text-slate-900 font-semibold shadow-sm"
                  : "border-slate-200 bg-white/60 text-slate-500"
              }`}
            >
              <span
                className={`w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-xs font-bold ${
                  s.done
                    ? "bg-emerald-600 text-white"
                    : active
                    ? "bg-indigo-600 text-white"
                    : "bg-slate-200 text-slate-600"
                }`}
              >
                {s.done ? <Check className="w-3.5 h-3.5" /> : i + 1}
              </span>
              {s.label}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
