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
} from "lucide-react";

const NAV_ITEMS = [
  {
    id: "overview",
    label: "Overview",
    hint: "Health & status at a glance",
    icon: LayoutDashboard,
  },
  {
    id: "demo",
    label: "Live Demo Lab",
    hint: "25-row data & disaster drill",
    icon: FlaskConical,
  },
  {
    id: "datasets",
    label: "Datasets",
    hint: "Data & backup rules",
    icon: Database,
  },
  {
    id: "backups",
    label: "Backups",
    hint: "Saved snapshot versions",
    icon: Archive,
  },
  {
    id: "recovery",
    label: "Recovery Center",
    hint: "Guided restore & integrity check",
    icon: ShieldCheck,
  },
  {
    id: "reports",
    label: "Recovery Reports",
    hint: "RTO speed & proof exports",
    icon: FileBarChart2,
  },
  {
    id: "config",
    label: "System Config",
    hint: "Schedules, retention & logs",
    icon: Settings,
  },
];

export default function Sidebar({ activePage, onNavigate, health }) {
  return (
    <aside className="w-64 shrink-0 bg-slate-950 text-slate-100 flex flex-col min-h-screen border-r border-slate-800">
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
        </div>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1.5">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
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
          <span>Database</span>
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
  );
}
