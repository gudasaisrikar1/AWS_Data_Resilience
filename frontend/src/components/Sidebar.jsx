import React from "react";
import {
  LayoutDashboard,
  Database,
  Archive,
  ShieldCheck,
  FileBarChart2,
  Settings,
  Shield,
  FlaskConical,
  X,
} from "lucide-react";

const NAV_ITEMS = [
  {
    id: "overview",
    label: "Overview",
    hint: "Health & next steps at a glance",
    icon: LayoutDashboard,
  },
  {
    id: "demo",
    label: "Live Demo Lab",
    hint: "Try a 4-click disaster drill",
    icon: FlaskConical,
  },
  {
    id: "datasets",
    label: "Datasets",
    hint: "Your data & how often it's saved",
    icon: Database,
  },
  {
    id: "backups",
    label: "Backups",
    hint: "Every saved copy, by version",
    icon: Archive,
  },
  {
    id: "recovery",
    label: "Recovery Center",
    hint: "Safely restore & check every row",
    icon: ShieldCheck,
  },
  {
    id: "reports",
    label: "Recovery Reports",
    hint: "Recovery speed & downloadable proof",
    icon: FileBarChart2,
  },
  {
    id: "config",
    label: "System Config",
    hint: "Schedules, cleanup & activity log",
    icon: Settings,
  },
];

export default function Sidebar({ activePage, onNavigate, health, mobileOpen = false, onClose }) {
  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/60 md:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}
    <aside
      className={`w-72 md:w-64 shrink-0 bg-slate-950 text-slate-100 flex flex-col h-screen border-r border-slate-800 fixed inset-y-0 left-0 z-50 transform transition-transform duration-200 md:sticky md:top-0 md:translate-x-0 ${
        mobileOpen ? "translate-x-0" : "-translate-x-full"
      }`}
    >
      <div className="px-5 py-5 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-indigo-600 text-white shadow-sm">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-white">
              Cloud Resilience Plane
            </h1>
            <p className="text-xs text-slate-400">Backup & Recovery Verification</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 md:hidden"
            aria-label="Close menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1.5">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onNavigate(item.id);
                onClose?.();
              }}
              className={`w-full flex items-start gap-3 px-3.5 py-2.5 rounded-xl text-left transition-colors ${
                active
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-slate-300 hover:bg-slate-900 hover:text-white"
              }`}
            >
              <Icon className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold leading-tight">{item.label}</div>
                <div
                  className={`text-[11px] mt-0.5 ${
                    active ? "text-indigo-100" : "text-slate-400"
                  }`}
                >
                  {item.hint}
                </div>
              </div>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-800 bg-slate-900/60 text-xs space-y-2">
        <div className="flex items-center justify-between text-slate-400">
          <span>Operating Mode</span>
          <span className="px-2 py-0.5 rounded bg-slate-800 text-indigo-300 font-mono font-semibold">
            {health?.app_mode || "LOCAL"}
          </span>
        </div>
        <div className="flex items-center justify-between text-slate-400">
          <span>Data store</span>
          <span
            className={`flex items-center gap-1.5 font-medium ${
              health?.db_connected ? "text-emerald-400" : "text-rose-400"
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                health?.db_connected ? "bg-emerald-400" : "bg-rose-400"
              }`}
            />
            {health?.db_connected ? "Connected" : "Offline"}
          </span>
        </div>
        <div className="flex items-center justify-between text-slate-400">
          <span>Auto-Scheduler</span>
          <span
            className={`font-medium ${
              health?.scheduler_enabled ? "text-emerald-400" : "text-slate-300"
            }`}
          >
            {health?.scheduler_enabled ? "Active" : "Manual / Paused"}
          </span>
        </div>
      </div>
    </aside>
    </>
  );
}
