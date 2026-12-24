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
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Live demo lab</p>
          <h2 className="page-title mt-2">Live Backup &amp; Disaster Demo Lab</h2>
          <p className="page-sub">
            Load a rich 25-record hardcoded dataset, intentionally break it, and prove live how
            versioned backups, SHA-256 tamper detection, and isolated recovery work.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={datasetName}
            onChange={(e) => setDatasetName(e.target.value)}
            className="input input-sm w-auto font-medium"
          >
            <option value="customers">customers (25 hardcoded rows)</option>
            <option value="orders">orders (15 hardcoded rows)</option>
          </select>
          <button
            type="button"
            onClick={() => loadState(datasetName)}
            className="btn btn-secondary btn-sm"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* 3-Box Side-by-Side State Strip */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="card card-hover p-5">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-[0.1em] text-faint">
            <span>1. Live Dataset ({datasetName})</span>
            <Database className="h-4 w-4 text-accent" />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-[28px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-fg">
              {liveCount} rows
            </span>
            {liveDiff && (
              <StatusBadge
                value={liveDiff.in_sync ? "PASS" : "FAIL"}
                label={liveDiff.in_sync ? "Matches Backup" : "Damaged / Out of Sync"}
              />
            )}
          </div>
          <p className="mt-2 text-[12px] leading-relaxed text-muted">
            Live table records visible to your application right now.
          </p>
        </div>

        <div className="card card-hover p-5">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-[0.1em] text-faint">
            <span>2. Selected Snapshot Backup</span>
            <Archive className="h-4 w-4 text-ok" />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-[20px] font-semibold tracking-[-0.02em] text-fg">
              {activeBackup ? `${activeBackup.backup_id} (v${activeBackup.version})` : "None"}
            </span>
            {activeBackup && <StatusBadge value={activeBackup.checksum_status} />}
          </div>
          <p className="mt-2 text-[12px] leading-relaxed text-muted">
            {activeBackup
              ? `${activeBackup.record_count} saved rows • ${activeBackup.status}`
              : "Create a backup in Step 2 below."}
          </p>
        </div>

        <div className="card card-hover p-5">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-[0.1em] text-faint">
            <span>3. Isolated Recovery Table</span>
            <ShieldCheck className="h-4 w-4 text-accent" />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-[28px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-fg">
              {testTable ? `${testTable.record_count} rows` : "0 rows"}
            </span>
            {recoveryReport && <StatusBadge value={recoveryReport.overall_recovery_status} />}
          </div>
          <p className="mt-2 text-[12px] leading-relaxed text-muted">
            Target: <code className="font-mono text-accent-2">restore_test_{datasetName}</code>
          </p>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-[14px] border px-4 py-3 text-[13px] font-medium leading-relaxed ${
            banner.type === "error"
              ? "border-accent-3/30 bg-accent-3/10 text-accent-3"
              : "border-ok/30 bg-ok/10 text-ok"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* 4 Interactive Demo Action Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {/* Step 1 */}
        <div className="card flex flex-col justify-between gap-4 p-5">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-accent">
              Demo Step 1
            </div>
            <h3 className="mt-2 text-[14.5px] font-semibold tracking-[-0.01em] text-fg">
              Load Clean Hardcoded Dataset
            </h3>
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
              Resets <code className="font-mono text-accent-2">{datasetName}</code> to clean
              deterministic rows (25 customers or 15 orders) so every demo starts cleanly.
            </p>
          </div>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={handleLoadHardcoded}
            className="btn btn-secondary w-full"
          >
            {busy === "load" ? "Loading..." : `Load Hardcoded ${datasetName}`}
          </button>
        </div>

        {/* Step 2 */}
        <div className="card flex flex-col justify-between gap-4 p-5">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-accent">
              Demo Step 2
            </div>
            <h3 className="mt-2 text-[14.5px] font-semibold tracking-[-0.01em] text-fg">
              Take Immutable Backup
            </h3>
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
              Exports all current rows to JSON, seals with SHA-256, and stores a new version
              without overwriting older backups.
            </p>
          </div>
          <button
            type="button"
            disabled={Boolean(busy) || liveCount === 0}
            onClick={handleCreateBackup}
            className="btn btn-primary w-full"
          >
            {busy === "backup" ? "Backing up..." : "Create Clean Backup"}
          </button>
        </div>

        {/* Step 3 */}
        <div className="card flex flex-col justify-between gap-3 p-5 [--depth-edge:rgba(255,77,109,0.4)]">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-accent-3">
              <Flame className="h-3.5 w-3.5" />
              Demo Step 3 — Break It
            </div>
            <h3 className="mt-2 text-[14.5px] font-semibold tracking-[-0.01em] text-fg">
              Simulate Failure or Tampering
            </h3>
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
              Mess up the live table or tamper with the backup file to show how the system reacts.
            </p>
          </div>
          <div className="space-y-2">
            <button
              type="button"
              disabled={Boolean(busy) || liveCount === 0}
              onClick={() => setPendingConfirm("delete_rows")}
              className="btn btn-danger-solid btn-sm w-full"
            >
              Delete 5 Live Rows (Data Loss)
            </button>
            <button
              type="button"
              disabled={Boolean(busy) || liveCount === 0}
              onClick={() => setPendingConfirm("corrupt_rows")}
              className="btn btn-sm w-full bg-accent-2 text-bg hover:bg-[#ffc163]"
            >
              Corrupt 3 Live Rows (Logical Fault)
            </button>
            <button
              type="button"
              disabled={Boolean(busy) || !selectedBackupId}
              onClick={() => setPendingConfirm("corrupt_backup")}
              className="btn btn-danger btn-sm w-full"
            >
              Tamper Backup File (Break SHA-256)
            </button>
          </div>
        </div>

        {/* Step 4 */}
        <div className="card flex flex-col justify-between gap-3 p-5">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-accent">
              Demo Step 4 — Prove
            </div>
            <h3 className="mt-2 text-[14.5px] font-semibold tracking-[-0.01em] text-fg">
              Detect Damage &amp; Recover
            </h3>
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
              Compare damaged live rows against the clean backup, then run isolated recovery &amp;
              measure real RTO.
            </p>
            {backups.length > 0 && (
              <select
                value={selectedBackupId}
                onChange={(e) => setSelectedBackupId(e.target.value)}
                className="input input-sm mt-3"
              >
                {backups.map((b) => (
                  <option key={b.backup_id} value={b.backup_id}>
                    {b.backup_id} (v{b.version} • {b.record_count} rows)
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="space-y-2">
            <button
              type="button"
              disabled={Boolean(busy) || !selectedBackupId}
              onClick={handleCompareLive}
              className="btn btn-secondary btn-sm w-full"
            >
              <SearchCode className="h-3.5 w-3.5" />
              Compare Live vs. Backup
            </button>
            <button
              type="button"
              disabled={Boolean(busy) || !selectedBackupId}
              onClick={handleRunRecovery}
              className="btn btn-primary btn-sm w-full"
            >
              {busy === "recover" ? "Recovering..." : "Verify SHA-256 & Recover"}
            </button>
          </div>
        </div>
      </div>

      {/* Live Damage Comparison Output */}
      {liveDiff && (
        <div className="card space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {liveDiff.in_sync ? (
                <CheckCircle2 className="h-5 w-5 text-ok" />
              ) : (
                <AlertTriangle className="h-5 w-5 text-accent-3" />
              )}
              <h3 className="card-title">
                Live Table vs. Clean Backup ({liveDiff.backup_id})
              </h3>
            </div>
            <StatusBadge
              value={liveDiff.in_sync ? "PASS" : "FAIL"}
              label={liveDiff.in_sync ? "100% Intact" : "Discrepancy Detected"}
            />
          </div>
          <div className="tile grid grid-cols-2 gap-3 p-4 text-[12px] md:grid-cols-4">
            <div className="text-muted">
              Backup Expected: <strong className="text-fg">{liveDiff.backup_count}</strong>
            </div>
            <div className="text-muted">
              Live Table Now: <strong className="text-fg">{liveDiff.live_count}</strong>
            </div>
            <div className="text-accent-3">
              Missing in Live: <strong>{liveDiff.missing_in_live.length}</strong>
            </div>
            <div className="text-accent-2">
              Corrupted in Live: <strong>{liveDiff.corrupted_in_live.length}</strong>
            </div>
          </div>
          {liveDiff.missing_in_live.length > 0 && (
            <div className="font-mono text-[11.5px] text-accent-3">
              Missing IDs: {liveDiff.missing_in_live.join(", ")}
            </div>
          )}
          {liveDiff.corrupted_details.length > 0 && (
            <pre className="max-h-48 overflow-auto rounded-[12px] border border-accent-2/25 bg-accent-2/10 p-3 text-[11.5px] font-mono text-accent-2">
              {JSON.stringify(liveDiff.corrupted_details, null, 2)}
            </pre>
          )}
        </div>
      )}

      {/* Recovery Proof Summary */}
      {recoveryReport && (
        <div className="card flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
          <div className="flex items-center gap-3.5">
            {recoveryReport.overall_recovery_status === "PASS" ? (
              <CheckCircle2 className="h-6 w-6 shrink-0 text-ok" />
            ) : (
              <XCircle className="h-6 w-6 shrink-0 text-accent-3" />
            )}
            <div>
              <div className="flex flex-wrap items-center gap-2 text-[14px] font-semibold text-fg">
                Recovery Drill {recoveryReport.report_id}:
                <StatusBadge value={recoveryReport.overall_recovery_status} />
              </div>
              <div className="mt-1 text-[12px] leading-relaxed text-muted">
                Checksum: <strong className="text-fg/90">{recoveryReport.checksum_status}</strong>{" "}
                • Recovered{" "}
                <strong className="text-fg/90">
                  {recoveryReport.records_recovered}/{recoveryReport.records_expected}
                </strong>{" "}
                records in{" "}
                <strong className="text-fg/90">
                  {recoveryReport.total_rto_seconds.toFixed(4)}s
                </strong>{" "}
                (RTO)
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("reports")}
            className="btn btn-accent btn-sm"
          >
            View All Recovery Reports →
          </button>
        </div>
      )}

      {/* Live Records & Isolated Recovered Records Tabs */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="card flex max-h-[440px] flex-col p-5">
          <h3 className="card-title mb-3">
            Current Live Table: <span className="font-mono text-accent-2">{datasetName}</span> (
            {liveCount} rows)
          </h3>
          <RecordTable
            records={liveDetails?.records || []}
            emptyText="Live dataset is empty. Click 'Load Hardcoded' in Step 1."
          />
        </div>

        <div className="card flex max-h-[440px] flex-col p-5">
          <h3 className="card-title mb-3">
            Isolated Recovery Table:{" "}
            <span className="font-mono text-accent-2">restore_test_{datasetName}</span> (
            {testTable?.record_count ?? 0} rows)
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
