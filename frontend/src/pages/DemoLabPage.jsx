import React, { useEffect, useState } from "react";
import {
  Database,
  Archive,
  Flame,
  ShieldCheck,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  SearchCode,
} from "lucide-react";
import { api } from "../services/api";
import StatusBadge from "../components/StatusBadge";
import RecordTable from "../components/RecordTable";
import ConfirmModal from "../components/ConfirmModal";

export default function DemoLabPage({ onNavigate }) {
  const [datasetName, setDatasetName] = useState("customers");
  const [liveDetails, setLiveDetails] = useState(null);
  const [backups, setBackups] = useState([]);
  const [selectedBackupId, setSelectedBackupId] = useState("");
  const [liveDiff, setLiveDiff] = useState(null);
  const [recoveryReport, setRecoveryReport] = useState(null);
  const [testTable, setTestTable] = useState(null);
  const [busy, setBusy] = useState("");
  const [banner, setBanner] = useState(null);
  const [pendingConfirm, setPendingConfirm] = useState(null);

  const loadState = async (ds = datasetName) => {
    try {
      const [bkpList, dsData, testData] = await Promise.all([
        api.listBackups(ds),
        api.getDatasetDetails(ds, 50).catch(() => null),
        api.inspectTestTable(ds, 50).catch(() => null),
      ]);
      setLiveDetails(dsData);
      setBackups(bkpList);
      setTestTable(testData);
      const valid = bkpList.find((b) => b.status !== "FAILED");
      if (valid && !bkpList.some((b) => b.backup_id === selectedBackupId)) {
        setSelectedBackupId(valid.backup_id);
      } else if (!bkpList.length) {
        setSelectedBackupId("");
      }
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    }
  };

  useEffect(() => {
    setLiveDiff(null);
    setRecoveryReport(null);
    loadState(datasetName);
  }, [datasetName]);

  const handleLoadHardcoded = async () => {
    setBusy("load");
    setBanner(null);
    setLiveDiff(null);
    try {
      const res = await api.demoLoadHardcoded(datasetName);
      setBanner({
        type: "success",
        text: `Loaded ${res.record_count} hardcoded clean records into '${res.dataset_name}'.`,
      });
      await loadState(datasetName);
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy("");
    }
  };

  const handleCreateBackup = async () => {
    setBusy("backup");
    setBanner(null);
    try {
      const bkp = await api.createBackup(datasetName);
      setSelectedBackupId(bkp.backup_id);
      setBanner({
        type: "success",
        text: `Created clean snapshot ${bkp.backup_id} (v${bkp.version}, ${bkp.record_count} records, SHA-256 sealed).`,
      });
      await loadState(datasetName);
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy("");
    }
  };

  const executeDisasterAction = async (action) => {
    setPendingConfirm(null);
    setBusy(action);
    setBanner(null);
    setRecoveryReport(null);
    try {
      if (action === "delete_rows") {
        const res = await api.demoSimulateDisaster(datasetName, "delete_rows", 5);
        setBanner({ type: "error", text: `DISASTER SIMULATED: ${res.message}` });
      } else if (action === "corrupt_rows") {
        const res = await api.demoSimulateDisaster(datasetName, "corrupt_rows", 3);
        setBanner({ type: "error", text: `CORRUPTION SIMULATED: ${res.message}` });
      } else if (action === "corrupt_backup" && selectedBackupId) {
        const res = await api.demoCorruptBackup(selectedBackupId);
        setBanner({ type: "error", text: `TAMPER SIMULATED: ${res.message}` });
      }
      await loadState(datasetName);
      if (selectedBackupId && action !== "corrupt_backup") {
        setLiveDiff(await api.demoCompareLive(selectedBackupId));
      }
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy("");
    }
  };

  const handleCompareLive = async () => {
    if (!selectedBackupId) return;
    setBusy("compare");
    setBanner(null);
    try {
      setLiveDiff(await api.demoCompareLive(selectedBackupId));
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy("");
    }
  };

  const handleRunRecovery = async () => {
    if (!selectedBackupId) return;
    setBusy("recover");
    setBanner(null);
    try {
      const rep = await api.runFullRecovery(selectedBackupId);
      setRecoveryReport(rep);
      setBanner({
        type: rep.overall_recovery_status === "PASS" ? "success" : "error",
        text:
          rep.overall_recovery_status === "PASS"
            ? `Recovery Proof PASSED: Restored ${rep.records_recovered}/${rep.records_expected} intact records into '${rep.target_location}' in ${rep.total_rto_seconds.toFixed(
                4
              )}s!`
            : `Safety Block Triggered [${rep.checksum_status}]: ${rep.error_message || "Integrity verification failed."}`,
      });
      await loadState(datasetName);
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy("");
    }
  };

  const liveCount = liveDetails?.metadata?.record_count ?? 0;
  const activeBackup = backups.find((b) => b.backup_id === selectedBackupId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Live Backup & Disaster Demo Lab</h2>
          <p className="text-sm text-slate-600">
            Load a rich 25-record hardcoded dataset, intentionally break it, and prove live how
            versioned backups, SHA-256 tamper detection, and isolated recovery work.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={datasetName}
            onChange={(e) => setDatasetName(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-medium"
          >
            <option value="customers">customers (25 hardcoded rows)</option>
            <option value="orders">orders (15 hardcoded rows)</option>
          </select>
          <button
            type="button"
            onClick={() => loadState(datasetName)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <RefreshCw className="w-4 h-4" />
            Refresh
          </button>
        </div>
      </div>

      {/* 3-Box Side-by-Side State Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-slate-500">
            <span>1. Live Dataset ({datasetName})</span>
            <Database className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-2xl font-bold text-slate-900">{liveCount} rows</span>
            {liveDiff && (
              <StatusBadge
                value={liveDiff.in_sync ? "PASS" : "FAIL"}
                label={liveDiff.in_sync ? "Matches Backup" : "Damaged / Out of Sync"}
              />
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Live table records visible to your application right now.
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-slate-500">
            <span>2. Selected Snapshot Backup</span>
            <Archive className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-lg font-bold font-mono text-slate-900">
              {activeBackup ? `${activeBackup.backup_id} (v${activeBackup.version})` : "None"}
            </span>
            {activeBackup && <StatusBadge value={activeBackup.checksum_status} />}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {activeBackup
              ? `${activeBackup.record_count} saved rows • ${activeBackup.status}`
              : "Create a backup in Step 2 below."}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-slate-500">
            <span>3. Isolated Recovery Table</span>
            <ShieldCheck className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-2xl font-bold text-slate-900">
              {testTable ? `${testTable.record_count} rows` : "0 rows"}
            </span>
            {recoveryReport && <StatusBadge value={recoveryReport.overall_recovery_status} />}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Target: <code className="font-mono">restore_test_{datasetName}</code>
          </p>
        </div>
      </div>

      {banner && (
        <div
          className={`p-4 rounded-xl border text-sm font-medium ${
            banner.type === "error"
              ? "bg-rose-50 border-rose-200 text-rose-800"
              : "bg-emerald-50 border-emerald-200 text-emerald-800"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* 4 Interactive Demo Action Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Step 1 */}
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between space-y-4">
          <div>
            <div className="text-xs font-bold uppercase text-indigo-600">Demo Step 1</div>
            <h3 className="text-sm font-semibold text-slate-900 mt-1">
              Load Clean Hardcoded Dataset
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Resets <code className="font-mono">{datasetName}</code> to clean deterministic rows
              (25 customers or 15 orders) so every demo starts cleanly.
            </p>
          </div>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={handleLoadHardcoded}
            className="w-full px-3.5 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50"
          >
            {busy === "load" ? "Loading..." : `Load Hardcoded ${datasetName}`}
          </button>
        </div>

        {/* Step 2 */}
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between space-y-4">
          <div>
            <div className="text-xs font-bold uppercase text-indigo-600">Demo Step 2</div>
            <h3 className="text-sm font-semibold text-slate-900 mt-1">
              Take Immutable Backup
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Exports all current rows to JSON, seals with SHA-256, and stores a new version
              without overwriting older backups.
            </p>
          </div>
          <button
            type="button"
            disabled={Boolean(busy) || liveCount === 0}
            onClick={handleCreateBackup}
            className="w-full px-3.5 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50"
          >
            {busy === "backup" ? "Backing up..." : "Create Clean Backup"}
          </button>
        </div>

        {/* Step 3 */}
        <div className="bg-rose-50/60 rounded-xl border border-rose-200 p-5 shadow-sm flex flex-col justify-between space-y-3">
          <div>
            <div className="text-xs font-bold uppercase text-rose-700 flex items-center gap-1">
              <Flame className="w-3.5 h-3.5" />
              Demo Step 3 — Break It
            </div>
            <h3 className="text-sm font-semibold text-slate-900 mt-1">
              Simulate Failure or Tampering
            </h3>
            <p className="text-xs text-slate-600 mt-1">
              Mess up the live table or tamper with the backup file to show how the system reacts.
            </p>
          </div>
          <div className="space-y-1.5">
            <button
              type="button"
              disabled={Boolean(busy) || liveCount === 0}
              onClick={() => setPendingConfirm("delete_rows")}
              className="w-full px-3 py-1.5 text-xs font-semibold bg-rose-600 text-white rounded-lg hover:bg-rose-700 disabled:opacity-50"
            >
              Delete 5 Live Rows (Data Loss)
            </button>
            <button
              type="button"
              disabled={Boolean(busy) || liveCount === 0}
              onClick={() => setPendingConfirm("corrupt_rows")}
              className="w-full px-3 py-1.5 text-xs font-semibold bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50"
            >
              Corrupt 3 Live Rows (Logical Fault)
            </button>
            <button
              type="button"
              disabled={Boolean(busy) || !selectedBackupId}
              onClick={() => setPendingConfirm("corrupt_backup")}
              className="w-full px-3 py-1.5 text-xs font-semibold bg-white border border-rose-300 text-rose-800 rounded-lg hover:bg-rose-100 disabled:opacity-50"
            >
              Tamper Backup File (Break SHA-256)
            </button>
          </div>
        </div>

        {/* Step 4 */}
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between space-y-3">
          <div>
            <div className="text-xs font-bold uppercase text-indigo-600">Demo Step 4 — Prove</div>
            <h3 className="text-sm font-semibold text-slate-900 mt-1">
              Detect Damage & Recover
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Compare damaged live rows against the clean backup, then run isolated recovery &
              measure real RTO.
            </p>
            {backups.length > 0 && (
              <select
                value={selectedBackupId}
                onChange={(e) => setSelectedBackupId(e.target.value)}
                className="w-full mt-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {backups.map((b) => (
                  <option key={b.backup_id} value={b.backup_id}>
                    {b.backup_id} (v{b.version} • {b.record_count} rows)
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="space-y-1.5">
            <button
              type="button"
              disabled={Boolean(busy) || !selectedBackupId}
              onClick={handleCompareLive}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-100 text-slate-800 rounded-lg hover:bg-slate-200 disabled:opacity-50"
            >
              <SearchCode className="w-3.5 h-3.5" />
              Compare Live vs. Backup
            </button>
            <button
              type="button"
              disabled={Boolean(busy) || !selectedBackupId}
              onClick={handleRunRecovery}
              className="w-full px-3 py-2 text-xs font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50"
            >
              {busy === "recover" ? "Recovering..." : "Verify SHA-256 & Recover"}
            </button>
          </div>
        </div>
      </div>

      {/* Live Damage Comparison Output */}
      {liveDiff && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              {liveDiff.in_sync ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-rose-600" />
              )}
              <h3 className="text-sm font-semibold text-slate-900">
                Live Table vs. Clean Backup ({liveDiff.backup_id})
              </h3>
            </div>
            <StatusBadge
              value={liveDiff.in_sync ? "PASS" : "FAIL"}
              label={liveDiff.in_sync ? "100% Intact" : "Discrepancy Detected"}
            />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs bg-slate-50 p-3.5 rounded-lg border border-slate-200">
            <div>Backup Expected: <strong>{liveDiff.backup_count}</strong></div>
            <div>Live Table Now: <strong>{liveDiff.live_count}</strong></div>
            <div className="text-rose-700">
              Missing in Live: <strong>{liveDiff.missing_in_live.length}</strong>
            </div>
            <div className="text-amber-800">
              Corrupted in Live: <strong>{liveDiff.corrupted_in_live.length}</strong>
            </div>
          </div>
          {liveDiff.missing_in_live.length > 0 && (
            <div className="text-xs text-rose-700 font-mono">
              Missing IDs: {liveDiff.missing_in_live.join(", ")}
            </div>
          )}
          {liveDiff.corrupted_details.length > 0 && (
            <pre className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs font-mono text-amber-950 overflow-auto max-h-48">
              {JSON.stringify(liveDiff.corrupted_details, null, 2)}
            </pre>
          )}
        </div>
      )}

      {/* Recovery Proof Summary */}
      {recoveryReport && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {recoveryReport.overall_recovery_status === "PASS" ? (
              <CheckCircle2 className="w-6 h-6 text-emerald-600" />
            ) : (
              <XCircle className="w-6 h-6 text-rose-600" />
            )}
            <div>
              <div className="text-sm font-semibold text-slate-900">
                Recovery Drill {recoveryReport.report_id}:{" "}
                <StatusBadge value={recoveryReport.overall_recovery_status} />
              </div>
              <div className="text-xs text-slate-600">
                Checksum: <strong>{recoveryReport.checksum_status}</strong> • Recovered{" "}
                <strong>
                  {recoveryReport.records_recovered}/{recoveryReport.records_expected}
                </strong>{" "}
                records in <strong>{recoveryReport.total_rto_seconds.toFixed(4)}s</strong> (RTO)
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("reports")}
            className="px-3.5 py-2 text-xs font-semibold bg-indigo-50 text-indigo-700 rounded-lg hover:bg-indigo-100"
          >
            View All Recovery Reports →
          </button>
        </div>
      )}

      {/* Live Records & Isolated Recovered Records Tabs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col max-h-[420px]">
          <h3 className="text-sm font-semibold text-slate-900 mb-2">
            Current Live Table: <span className="font-mono">{datasetName}</span> ({liveCount} rows)
          </h3>
          <RecordTable
            records={liveDetails?.records || []}
            emptyText="Live dataset is empty. Click 'Load Hardcoded' in Step 1."
          />
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col max-h-[420px]">
          <h3 className="text-sm font-semibold text-slate-900 mb-2">
            Isolated Recovery Table: <span className="font-mono">restore_test_{datasetName}</span>{" "}
            ({testTable?.record_count ?? 0} rows)
          </h3>
          <RecordTable
            records={testTable?.records || []}
            emptyText="Run Step 4 'Verify SHA-256 & Recover' to inspect intact restored records."
          />
        </div>
      </div>

      <ConfirmModal
        open={Boolean(pendingConfirm)}
        title="Confirm Controlled Disaster Simulation"
        message={
          pendingConfirm === "delete_rows"
            ? `This will delete 5 synthetic records from the live '${datasetName}' table so you can demonstrate data loss and backup recovery. You can reset all 25 rows anytime in Step 1.`
            : pendingConfirm === "corrupt_rows"
            ? `This will overwrite 3 synthetic records in '${datasetName}' with corrupted values so you can demonstrate field-level diff detection.`
            : `This will append 1 byte to snapshot ${selectedBackupId} so you can demonstrate SHA-256 tamper detection.`
        }
        confirmLabel="Run Simulation"
        onConfirm={() => executeDisasterAction(pendingConfirm)}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
}
