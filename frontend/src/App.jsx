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
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <Sidebar activePage={activePage} onNavigate={setActivePage} health={health} />
      <main className="flex-1 min-w-0 p-6 lg:p-8 max-w-7xl mx-auto">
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
      </main>

      {authModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <form
            onSubmit={handleSaveToken}
            className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-lg bg-indigo-50 text-indigo-600">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  API Authentication Required
                </h3>
                <p className="text-xs text-slate-500">
                  Enter the <code className="font-mono">API_AUTH_TOKEN</code> configured on your
                  EC2 server.
                </p>
              </div>
            </div>
            <input
              type="password"
              required
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Paste API_AUTH_TOKEN"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="px-4 py-2 text-sm border border-slate-300 rounded-lg text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
              >
                Save & Connect
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
