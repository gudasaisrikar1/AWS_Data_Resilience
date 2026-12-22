import React, { useEffect, useState } from "react";
import Sidebar from "./components/Sidebar";
import OverviewPage from "./pages/OverviewPage";
import DatasetsPage from "./pages/DatasetsPage";
import BackupsPage from "./pages/BackupsPage";
import RecoveryPage from "./pages/RecoveryPage";
import ReportsPage from "./pages/ReportsPage";
import ConfigPage from "./pages/ConfigPage";
import { api } from "./services/api";

export default function App() {
  const [activePage, setActivePage] = useState("overview");
  const [health, setHealth] = useState(null);
  const [restoreTarget, setRestoreTarget] = useState(null);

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

  const handleStartRestore = (backup) => {
    setRestoreTarget(backup);
    setActivePage("recovery");
  };

  const appMode = health?.app_mode || "LOCAL";

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <Sidebar activePage={activePage} onNavigate={setActivePage} health={health} />
      <main className="flex-1 min-w-0 p-6 lg:p-8 max-w-7xl mx-auto">
        {activePage === "overview" && (
          <OverviewPage onNavigate={setActivePage} onStartRestore={handleStartRestore} />
        )}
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
    </div>
  );
}
