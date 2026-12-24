import React, { useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import Sidebar from "./components/Sidebar";
import OverviewPage from "./pages/OverviewPage";
import DemoLabPage from "./pages/DemoLabPage";
import DatasetsPage from "./pages/DatasetsPage";
import BackupsPage from "./pages/BackupsPage";
import RecoveryPage from "./pages/RecoveryPage";
import ReportsPage from "./pages/ReportsPage";
import ConfigPage from "./pages/ConfigPage";
import { api, getStoredApiToken, setStoredApiToken } from "./services/api";

export default function App() {
  const [activePage, setActivePage] = useState("overview");
  const [health, setHealth] = useState(null);
  const [restoreTarget, setRestoreTarget] = useState(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [tokenInput, setTokenInput] = useState(() => getStoredApiToken());

  const refreshHealth = async () => {
    try {
      setHealth(await api.getHealth());
    } catch {
      setHealth({ app_mode: "LOCAL", db_connected: false, status: "degraded" });
    }
  };

  useEffect(() => {
    refreshHealth();
  }, [activePage]);

  useEffect(() => {
    const onAuthRequired = () => setAuthModalOpen(true);
    window.addEventListener("resilience-auth-required", onAuthRequired);
    return () => window.removeEventListener("resilience-auth-required", onAuthRequired);
  }, []);

  const handleStartRestore = (backup) => {
    setRestoreTarget(backup);
    setActivePage("recovery");
  };

  const handleSaveToken = (e) => {
    e.preventDefault();
    setStoredApiToken(tokenInput);
    setAuthModalOpen(false);
    window.location.reload();
  };

  const appMode = health?.app_mode || "LOCAL";

  return (
    <div className="relative min-h-screen bg-bg text-fg">
      {/* Warm aurora glow + grid backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[620px] overflow-hidden"
      >
        <div className="absolute left-1/2 top-[-32%] h-[72%] w-[92%] -translate-x-1/2 animate-aurora-a rounded-full bg-[radial-gradient(closest-side,rgba(255,122,69,0.32),transparent)] blur-3xl" />
        <div className="absolute left-[8%] top-[-12%] h-[58%] w-[52%] animate-aurora-b rounded-full bg-[radial-gradient(closest-side,rgba(255,77,109,0.2),transparent)] blur-3xl" />
        <div className="absolute right-[4%] top-[-6%] h-[52%] w-[46%] animate-aurora-c rounded-full bg-[radial-gradient(closest-side,rgba(255,181,71,0.2),transparent)] blur-3xl" />
      </div>
      <div
        aria-hidden="true"
        className="grid-lines pointer-events-none absolute inset-x-0 top-0 h-[560px]"
      />
      <div
        aria-hidden="true"
        className="noise pointer-events-none absolute inset-x-0 top-0 h-[560px]"
      />

      <div className="relative flex min-h-screen">
        <Sidebar activePage={activePage} onNavigate={setActivePage} health={health} />
        <main className="min-w-0 flex-1">
          <div className="mx-auto w-full max-w-[1120px] px-4 pb-20 pt-24 sm:px-6 lg:px-8 lg:pt-8">
            {activePage === "overview" && (
              <OverviewPage onNavigate={setActivePage} onStartRestore={handleStartRestore} />
            )}
            {activePage === "demo" && <DemoLabPage onNavigate={setActivePage} />}
            {activePage === "datasets" && <DatasetsPage onBackupCreated={refreshHealth} />}
            {activePage === "backups" && (
              <BackupsPage onStartRestore={handleStartRestore} appMode={appMode} />
            )}
            {activePage === "recovery" && (
              <RecoveryPage preselectedBackup={restoreTarget} appMode={appMode} />
            )}
            {activePage === "reports" && <ReportsPage />}
            {activePage === "config" && <ConfigPage />}
          </div>
        </main>
      </div>

      {authModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form onSubmit={handleSaveToken} className="card w-full max-w-md space-y-5 p-6">
            <div className="flex items-center gap-3.5">
              <div className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-accent/15 text-accent">
                <KeyRound className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-[16px] font-semibold tracking-[-0.01em] text-fg">
                  API Authentication Required
                </h3>
                <p className="mt-0.5 text-[12px] leading-relaxed text-muted">
                  Enter the <code className="font-mono text-accent-2">API_AUTH_TOKEN</code>{" "}
                  configured on your EC2 server.
                </p>
              </div>
            </div>
            <input
              type="password"
              required
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Paste API_AUTH_TOKEN"
              className="input"
            />
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="btn btn-secondary"
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                Save &amp; Connect
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
