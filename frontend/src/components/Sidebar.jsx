import React, { useState } from "react";
import {
  LayoutDashboard,
  Database,
  Archive,
  ShieldCheck,
  FileBarChart2,
  Settings,
  Shield,
  FlaskConical,
  Menu,
  X,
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

function Brand() {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div className="grid size-9 shrink-0 place-items-center rounded-[12px] bg-gradient-to-br from-accent to-accent-2 text-bg shadow-[0_8px_24px_-8px_rgba(255,122,69,0.6)]">
        <Shield className="h-[18px] w-[18px]" />
      </div>
      <div className="min-w-0">
        <h1 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-fg">
          Cloud Resilience Plane
        </h1>
        <p className="truncate text-[11px] text-faint">Backup &amp; Recovery Verification</p>
      </div>
    </div>
  );
}

function NavList({ activePage, onNavigate, dense = false }) {
  return (
    <nav className={`flex-1 overflow-y-auto ${dense ? "px-1 py-2" : "px-2 py-3"}`}>
      <ul className="space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activePage === item.id;
          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => onNavigate(item.id)}
                title={item.hint}
                className={`flex w-full items-start gap-3 rounded-[12px] text-left transition-colors ${
                  dense ? "px-3 py-3" : "px-3 py-2.5"
                } ${
                  active
                    ? "depth bg-white/[0.07] text-fg [--depth-edge:rgba(255,122,69,0.35)]"
                    : "text-muted hover:bg-white/[0.04] hover:text-fg"
                }`}
              >
                <Icon
                  className={`mt-0.5 h-4 w-4 shrink-0 ${active ? "text-accent" : "text-faint"}`}
                />
                <span className="min-w-0">
                  <span
                    className={`block font-medium leading-tight ${
                      dense ? "text-[14.5px]" : "text-[13.5px]"
                    }`}
                  >
                    {item.label}
                  </span>
                  <span
                    className={`mt-0.5 block text-[11px] leading-snug ${
                      active ? "text-muted" : "text-faint"
                    }`}
                  >
                    {item.hint}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function HealthPanel({ health, compact = false }) {
  return (
    <div
      className={`border-t border-line text-[11.5px] ${
        compact ? "mt-1 px-3 py-3 space-y-1.5" : "px-4 py-4 space-y-2"
      }`}
    >
      <div className="flex items-center justify-between text-faint">
        <span>Operating Mode</span>
        <span className="rounded-[6px] bg-white/[0.06] px-2 py-0.5 font-mono text-[10.5px] font-medium text-accent-2">
          {health?.app_mode || "LOCAL"}
        </span>
      </div>
      <div className="flex items-center justify-between text-faint">
        <span>Database</span>
        <span
          className={`flex items-center gap-1.5 font-medium ${
            health?.db_connected ? "text-ok" : "text-accent-3"
          }`}
        >
          <span
            className={`size-1.5 rounded-full ${
              health?.db_connected ? "bg-ok" : "bg-accent-3"
            }`}
          />
          {health?.db_connected ? "Connected" : "Offline"}
        </span>
      </div>
      <div className="flex items-center justify-between text-faint">
        <span>Auto-Scheduler</span>
        <span
          className={`font-medium ${
            health?.scheduler_enabled ? "text-ok" : "text-muted"
          }`}
        >
          {health?.scheduler_enabled ? "Active" : "Manual / Paused"}
        </span>
      </div>
    </div>
  );
}

export default function Sidebar({ activePage, onNavigate, health }) {
  const [menuOpen, setMenuOpen] = useState(false);

  const navigate = (id) => {
    setMenuOpen(false);
    onNavigate(id);
  };

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden w-[288px] shrink-0 p-4 lg:block">
        <div className="card sticky top-4 flex max-h-[calc(100vh-2rem)] flex-col overflow-hidden">
          <div className="border-b border-line px-4 py-4">
            <Brand />
          </div>
          <NavList activePage={activePage} onNavigate={navigate} />
          <HealthPanel health={health} />
        </div>
      </aside>

      {/* Mobile top bar */}
      <div className="fixed inset-x-0 top-0 z-[60] flex justify-center px-4 pt-4 lg:hidden">
        <div className="depth flex h-14 w-full max-w-[1120px] items-center justify-between gap-3 rounded-control-lg bg-bg/70 px-3 pl-4 shadow-[0_10px_40px_-20px_rgba(0,0,0,0.8)] backdrop-blur-xl">
          <Brand />
          <button
            type="button"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
            className="grid size-9 shrink-0 place-items-center rounded-[12px] text-fg transition-colors hover:bg-white/[0.06]"
          >
            {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile menu sheet */}
      {menuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setMenuOpen(false)}
          />
          <div className="card absolute inset-x-4 top-[76px] mx-auto flex max-h-[calc(100vh-96px)] max-w-[1120px] flex-col overflow-hidden p-2">
            <NavList activePage={activePage} onNavigate={navigate} dense />
            <HealthPanel health={health} compact />
          </div>
        </div>
      )}
    </>
  );
}
