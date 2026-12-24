import React, { useEffect, useState } from "react";
import {
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Play,
  ArrowRight,
  Lock,
  Eye,
  Bug,
} from "lucide-react";
import { api, formatBytes, formatTimestamp } from "../services/api";
import StatusBadge from "../components/StatusBadge";
import InfoTooltip from "../components/InfoTooltip";
import RecordTable from "../components/RecordTable";
import FieldDiffTable from "../components/FieldDiffTable";

function StepPill({ num, label, state }) {
  const styles = {
    done: "bg-emerald-50 border-emerald-200 text-emerald-800",
    fail: "bg-rose-50 border-rose-200 text-rose-800",
    active: "bg-indigo-50 border-indigo-300 text-indigo-800",
    idle: "bg-white border-slate-200 text-slate-500",
  };
  return (
    <div className={`px-3 py-2 rounded-lg border text-xs font-medium ${styles[state] || styles.idle}`}>
      <div className="text-[10px] font-bold uppercase opacity-75">Step {num}</div>
      <div className="truncate">{label}</div>
    </div>
  );
}

export default function RecoveryPage({ preselectedBackup, appMode = "LOCAL" }) {
  const [datasets, setDatasets] = useState([]);
  const [backups, setBackups] = useState([]);
  const [selectedDataset, setSelectedDataset] = useState("");
  const [selectedBackupId, setSelectedBackupId] = useState("");

  const [checksumResult, setChecksumResult] = useState(null);
  const [restoreResult, setRestoreResult] = useState(null);
  const [report, setReport] = useState(null);
  const [testTableView, setTestTableView] = useState(null);

  const [busyStep, setBusyStep] = useState("");
  const [banner, setBanner] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const ds = await api.listDatasets();
        setDatasets(ds);
        if (preselectedBackup) {
          setSelectedDataset(preselectedBackup.dataset);
          setSelectedBackupId(preselectedBackup.backup_id);
        } else if (ds.length > 0) {
          setSelectedDataset(ds[0].dataset_name);
        }
      } catch (err) {
        setBanner({ type: "error", text: err.message });
      }
    })();
  }, [preselectedBackup]);

  useEffect(() => {
    if (!selectedDataset) {
      setBackups([]);
      return;
    }
    (async () => {
      try {
        const list = await api.listBackups(selectedDataset);
        setBackups(list);
        if (
          preselectedBackup &&
          preselectedBackup.dataset === selectedDataset &&
          list.some((b) => b.backup_id === preselectedBackup.backup_id)
        ) {
          setSelectedBackupId(preselectedBackup.backup_id);
        } else if (list.length > 0 && !list.some((b) => b.backup_id === selectedBackupId)) {
          setSelectedBackupId(list[0].backup_id);
        }
      } catch (err) {
        setBanner({ type: "error", text: err.message });
      }
    })();
  }, [selectedDataset]);

  const resetResults = () => {
    setChecksumResult(null);
    setRestoreResult(null);
    setReport(null);
    setBanner(null);
  };

  const handleStep3Verify = async () => {
    if (!selectedBackupId) return;
    setBusyStep("verify");
    setBanner(null);
    setRestoreResult(null);
    setReport(null);
    try {
      setChecksumResult(await api.verifyRecoveryChecksum(selectedBackupId));
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusyStep("");
    }
  };

  const handleStep4Restore = async () => {
    if (!selectedBackupId) return;
    setBusyStep("restore");
    setBanner(null);
    setReport(null);
    try {
      const res = await api.restoreBackup(selectedBackupId);
      setRestoreResult(res);
      if (res.checksum_status && !checksumResult) {
        setChecksumResult({
          status: res.checksum_status,
          details:
            res.checksum_status === "PASS"
              ? "SHA-256 fingerprint verified before restore."
              : res.error_message || "Checksum failed.",
        });
      }
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusyStep("");
    }
  };

  const handleStep5Validate = async () => {
    if (!selectedBackupId) return;
    setBusyStep("validate");
    setBanner(null);
    try {
      setReport(await api.validateRecovery(selectedBackupId));
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusyStep("");
    }
  };

  const handleRunAll = async () => {
    if (!selectedBackupId) return;
    setBusyStep("all");
    resetResults();
    try {
      const full = await api.runFullRecovery(selectedBackupId);
      setChecksumResult({
        status: full.checksum_status,
        details:
          full.checksum_status === "PASS"
            ? "SHA-256 fingerprint verified."
            : full.error_message || "Checksum verification failed.",
      });
      setRestoreResult({
        target_location: full.target_location,
        restore_status: full.restore_status,
        records_restored: full.records_recovered,
        restore_duration_seconds: full.restore_duration_seconds,
        error_message: full.error_message,
      });
      setReport(full);
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusyStep("");
    }
  };

  const handleInspectTestTable = async () => {
    if (!selectedDataset) return;
    try {
      setTestTableView(await api.inspectTestTable(selectedDataset, 30));
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    }
  };

  const handleDriftSimulation = async (mode) => {
    if (!selectedDataset || !selectedBackupId) return;
    setBusyStep("drift");
    setBanner(null);
    try {
      const res = await api.sandboxDriftTestTable(selectedDataset, mode);
      const reval = await api.validateRecovery(selectedBackupId);
      setReport(reval);
      setBanner({
        type: "error",
        text: `${res.message} Re-ran Step 5 Validation → caught Missing=${reval.missing_records}, Modified=${reval.mismatched_records}.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusyStep("");
    }
  };

  const stepStates = {
    s1: selectedDataset ? "done" : "active",
    s2: selectedBackupId ? "done" : selectedDataset ? "active" : "idle",
    s3: checksumResult ? (checksumResult.status === "PASS" ? "done" : "fail") : selectedBackupId ? "active" : "idle",
    s4: restoreResult ? (restoreResult.restore_status === "SUCCESS" ? "done" : "fail") : checksumResult?.status === "PASS" ? "active" : "idle",
    s5: report ? (report.validation_status === "PASS" ? "done" : "fail") : restoreResult?.restore_status === "SUCCESS" ? "active" : "idle",
    s6: report ? (report.overall_recovery_status === "PASS" ? "done" : "fail") : "idle",
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Guided Recovery Center</h2>
          <p className="text-sm text-slate-600">
            Test whether a saved backup can actually recover intact without touching production
            data.
          </p>
        </div>
        <button
          type="button"
          disabled={!selectedBackupId || Boolean(busyStep)}
          onClick={handleRunAll}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 shadow-sm"
        >
          <Play className="w-4 h-4" />
          {busyStep === "all" ? "Running Steps 3–6..." : "Run Steps 3–6 Automatically"}
        </button>
      </div>

      {/* Visual 6-Step Progress Bar */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <StepPill num={1} label="Select Dataset" state={stepStates.s1} />
        <StepPill num={2} label="Pick Backup" state={stepStates.s2} />
        <StepPill num={3} label="Check Tamper Seal" state={stepStates.s3} />
        <StepPill num={4} label="Isolated Restore" state={stepStates.s4} />
        <StepPill num={5} label="Validate Records" state={stepStates.s5} />
        <StepPill num={6} label="Recovery Speed" state={stepStates.s6} />
      </div>

      {/* Production Safety Guarantee */}
      <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center gap-3 text-xs text-emerald-900">
        <Lock className="w-4 h-4 shrink-0 text-emerald-700" />
        <span>
          <strong>Production Safety Guarantee:</strong> Recovery tests always write into an isolated
          test collection (<code className="font-mono">restore_test_{selectedDataset || "dataset"}</code>). Your live dataset is never modified or overwritten.
        </span>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-sm ${
            banner.type === "error"
              ? "bg-rose-50 border-rose-200 text-rose-700"
              : "bg-emerald-50 border-emerald-200 text-emerald-700"
          }`}
        >
          {banner.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-indigo-600">
            Step 1 of 6
          </div>
          <h3 className="text-sm font-semibold text-slate-900">Select Dataset</h3>
          <select
            value={selectedDataset}
            onChange={(e) => {
              setSelectedDataset(e.target.value);
              setSelectedBackupId("");
              resetResults();
            }}
            className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            {datasets.map((d) => (
              <option key={d.dataset_name} value={d.dataset_name}>
                {d.dataset_name} ({d.classification} • {d.record_count} live records)
              </option>
            ))}
          </select>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-indigo-600">
            Step 2 of 6
          </div>
          <h3 className="text-sm font-semibold text-slate-900">Select Backup Version</h3>
          <select
            value={selectedBackupId}
            onChange={(e) => {
              setSelectedBackupId(e.target.value);
              resetResults();
            }}
            className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            {backups.length === 0 ? (
              <option value="">No backups available for this dataset</option>
            ) : (
              backups.map((b) => (
                <option key={b.backup_id} value={b.backup_id}>
                  {b.backup_id} (v{b.version} • {b.record_count} rows • {formatBytes(b.file_size_bytes)} • {b.status})
                </option>
              ))
            )}
          </select>
        </div>
      </div>

      {/* Steps 3, 4, 5 */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-indigo-600">
              Step 3 of 6
            </div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center">
              Check Tamper Seal (SHA-256)
              <InfoTooltip text="Recalculates SHA-256 on the saved JSON file to prove it has not been corrupted or altered." />
            </h3>
            <p className="text-xs text-slate-500">
              Checks the snapshot&apos;s SHA-256 fingerprint before touching any database table.
            </p>
            {checksumResult && (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-medium">Tamper seal (SHA-256):</span>
                  <StatusBadge value={checksumResult.status} />
                </div>
                <p className="text-slate-600">{checksumResult.details}</p>
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={!selectedBackupId || Boolean(busyStep)}
            onClick={handleStep3Verify}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50"
          >
            {busyStep === "verify" ? "Verifying..." : "Verify SHA-256"}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-indigo-600">
              Step 4 of 6
            </div>
            <h3 className="text-sm font-semibold text-slate-900">
              Restore to Isolated Test Table
            </h3>
            <p className="text-xs text-slate-500">
              Copies records into <code className="font-mono bg-slate-100 px-1 rounded">restore_test_{selectedDataset || "dataset"}</code>.
              File restore alone does not prove row integrity—Step 5 verifies that separately.
            </p>
            {restoreResult && (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-medium">File Restore:</span>
                  <StatusBadge value={restoreResult.restore_status} />
                </div>
                <div>
                  Target: <span className="font-mono">{restoreResult.target_location}</span>
                </div>
                <div>Rows restored: {restoreResult.records_restored}</div>
                <div>Duration: {restoreResult.restore_duration_seconds?.toFixed(4)}s</div>
                {restoreResult.error_message && (
                  <p className="text-rose-600">{restoreResult.error_message}</p>
                )}
              </div>
            )}
          </div>
          <div className="space-y-2">
            <button
              type="button"
              disabled={!selectedBackupId || Boolean(busyStep)}
              onClick={handleStep4Restore}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50"
            >
              {busyStep === "restore" ? "Restoring..." : "Restore to Test Table"}
              <ArrowRight className="w-4 h-4" />
            </button>
            {restoreResult?.restore_status === "SUCCESS" && (
              <button
                type="button"
                onClick={handleInspectTestTable}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200"
              >
                <Eye className="w-3.5 h-3.5" />
                Inspect Test Table Rows
              </button>
            )}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-indigo-600">
              Step 5 of 6
            </div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center">
              Validate Restored Records
              <InfoTooltip text="Compares every restored record against expected backup data using canonical JSON so key order differences never trigger false alarms." />
            </h3>
            <p className="text-xs text-slate-500">
              Proves zero missing, extra, or modified records after restore.
            </p>
            {report && (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-medium">Data Validation:</span>
                  <StatusBadge value={report.validation_status} />
                </div>
                <div>
                  Matched: {report.records_recovered}/{report.records_expected}
                </div>
                <div>
                  Missing: {report.missing_records} • Extra: {report.additional_records} •
                  Modified: {report.mismatched_records}
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={!restoreResult || restoreResult.restore_status !== "SUCCESS" || Boolean(busyStep)}
            onClick={handleStep5Validate}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50"
          >
            {busyStep === "validate" ? "Validating..." : "Check every row & time it"}
            <ShieldCheck className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Live Fault-Detection Sandbox Drill (Local Only, Test Table Only) */}
      {appMode === "LOCAL" && restoreResult?.restore_status === "SUCCESS" && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Bug className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
            <div className="text-xs text-amber-950">
              <strong>Interactive Validation Proof (Local Sandbox Only):</strong> Modify or delete
              1 row in the isolated test table (<code className="font-mono">{restoreResult.target_location}</code>) to demonstrate live detection of missing or altered data. Production stays untouched.
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={Boolean(busyStep)}
              onClick={() => handleDriftSimulation("delete_one")}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-amber-300 text-amber-900 rounded-lg hover:bg-amber-100"
            >
              Simulate Missing Row
            </button>
            <button
              type="button"
              disabled={Boolean(busyStep)}
              onClick={() => handleDriftSimulation("modify_one")}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-amber-300 text-amber-900 rounded-lg hover:bg-amber-100"
            >
              Simulate Modified Row
            </button>
          </div>
        </div>
      )}

      {/* Step 6: Measured RTO & Recovery Report */}
      {report && (
        <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div className="flex items-center gap-3">
              {report.overall_recovery_status === "PASS" ? (
                <CheckCircle2 className="w-7 h-7 text-emerald-600" />
              ) : (
                <XCircle className="w-7 h-7 text-rose-600" />
              )}
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-indigo-600">
                  Step 6 of 6 — Measured Recovery Report ({report.report_id})
                </div>
                <h3 className="text-lg font-bold text-slate-900">
                  Final Recovery Status: <StatusBadge value={report.overall_recovery_status} />
                </h3>
              </div>
            </div>
            <div className="text-right">
              <div className="text-xs text-slate-500">Recovery Speed (RTO)</div>
              <div className="text-2xl font-bold font-mono text-slate-900">
                {report.total_rto_seconds.toFixed(4)}s
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-xs font-semibold text-slate-500 uppercase">Timing: Recovery Speed (RTO)</div>
              <div>Start: {formatTimestamp(report.restore_started_at)}</div>
              <div>Restored: {formatTimestamp(report.restore_completed_at)}</div>
              <div>Validated: {formatTimestamp(report.validation_completed_at)}</div>
              <div className="font-semibold pt-1">
                Restore: {report.restore_duration_seconds.toFixed(4)}s • Total RTO:{" "}
                {report.total_rto_seconds.toFixed(4)}s
              </div>
            </div>

            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
              <div className="text-xs font-semibold text-slate-500 uppercase">
                Stage Separation
              </div>
              <div className="flex justify-between">
                <span>1. Tamper seal (SHA-256):</span>
                <StatusBadge value={report.checksum_status} />
              </div>
              <div className="flex justify-between">
                <span>2. Isolated File Restore:</span>
                <StatusBadge value={report.restore_status} />
              </div>
              <div className="flex justify-between">
                <span>3. Row-by-row check:</span>
                <StatusBadge value={report.validation_status} />
              </div>
            </div>

            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-xs font-semibold text-slate-500 uppercase">
                Data Freshness (RPO) & Row Counts
              </div>
              <div className="text-xs text-slate-700">{report.estimated_rpo_window}</div>
              <div className="pt-1">
                Expected: <strong>{report.records_expected}</strong> • Recovered:{" "}
                <strong>{report.records_recovered}</strong>
              </div>
              <div>
                Missing: {report.missing_records} • Extra: {report.additional_records} •
                Modified: {report.mismatched_records}
              </div>
            </div>
          </div>

          {report.validation_diff?.missing_record_ids?.length > 0 && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
              <span className="font-semibold">Missing rows ({report.validation_diff.missing_record_ids.length}):</span>{" "}
              <span className="font-mono">{report.validation_diff.missing_record_ids.join(", ")}</span>
            </div>
          )}

          {report.validation_diff?.summary && (
            <div className="p-3.5 rounded-lg bg-slate-900 text-slate-100 text-xs font-mono">
              {report.validation_diff.summary}
            </div>
          )}

          {report.validation_diff?.modified_details?.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase text-amber-800">
                What changed, field by field
              </h4>
              <FieldDiffTable
                details={report.validation_diff.modified_details}
                expectedLabel="Correct value (backup)"
                actualLabel="Found in restored copy"
              />
            </div>
          )}
        </div>
      )}

      {testTableView && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-4xl w-full p-6 space-y-4 max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Isolated Test Table:{" "}
                  <span className="font-mono">{testTableView.target_collection}</span>
                </h3>
                <p className="text-xs text-slate-500">
                  {testTableView.record_count} restored record(s) currently in isolated test
                  storage.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTestTableView(null)}
                className="px-3 py-1.5 text-xs font-medium bg-slate-100 rounded-lg text-slate-700 hover:bg-slate-200"
              >
                Close
              </button>
            </div>
            <RecordTable
              records={testTableView.records}
              diffDetails={
                report?.dataset === selectedDataset
                  ? report?.validation_diff?.modified_details || []
                  : []
              }
              emptyText="No records in isolated test collection."
            />
          </div>
        </div>
      )}
    </div>
  );
}
