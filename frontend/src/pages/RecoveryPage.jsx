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

function StepPill({ num, label, state }) {
  const styles = {
    done: "depth bg-ok/10 text-ok [--depth-edge:rgba(134,224,176,0.35)]",
    fail: "depth bg-accent-3/10 text-accent-3 [--depth-edge:rgba(255,77,109,0.35)]",
    active: "depth bg-accent/10 text-accent [--depth-edge:rgba(255,122,69,0.45)]",
    idle: "depth bg-white/[0.02] text-muted",
  };
  return (
    <div
      className={`rounded-[14px] px-3.5 py-2.5 text-[11.5px] font-medium ${
        styles[state] || styles.idle
      }`}
    >
      <div className="text-[10px] font-semibold uppercase tracking-[0.1em] opacity-70">
        Step {num}
      </div>
      <div className="mt-0.5 truncate">{label}</div>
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
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Recovery center</p>
          <h2 className="page-title mt-2">Guided Recovery Center</h2>
          <p className="page-sub">
            Test whether a saved backup can actually recover intact without touching production
            data.
          </p>
        </div>
        <button
          type="button"
          disabled={!selectedBackupId || Boolean(busyStep)}
          onClick={handleRunAll}
          className="btn btn-primary"
        >
          <Play className="h-4 w-4" />
          {busyStep === "all" ? "Running Steps 3–6..." : "Run Steps 3–6 Automatically"}
        </button>
      </div>

      {/* Visual 6-Step Progress Bar */}
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 lg:grid-cols-6">
        <StepPill num={1} label="Select Dataset" state={stepStates.s1} />
        <StepPill num={2} label="Pick Backup" state={stepStates.s2} />
        <StepPill num={3} label="Verify Checksum" state={stepStates.s3} />
        <StepPill num={4} label="Isolated Restore" state={stepStates.s4} />
        <StepPill num={5} label="Validate Records" state={stepStates.s5} />
        <StepPill num={6} label="RTO Report" state={stepStates.s6} />
      </div>

      {/* Production Safety Guarantee */}
      <div className="flex items-start gap-3 rounded-[14px] border border-ok/25 bg-ok/10 px-4 py-3.5 text-[12px] leading-relaxed text-ok">
        <Lock className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          <strong className="font-semibold">Production Safety Guarantee:</strong> Recovery tests
          always write into an isolated test collection (
          <code className="font-mono">
            restore_test_{selectedDataset || "dataset"}
          </code>
          ). Your live dataset is never modified or overwritten.
        </span>
      </div>

      {banner && (
        <div
          className={`rounded-[14px] border px-4 py-3 text-[13px] leading-relaxed ${
            banner.type === "error"
              ? "border-accent-3/30 bg-accent-3/10 text-accent-3"
              : "border-ok/30 bg-ok/10 text-ok"
          }`}
        >
          {banner.text}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="card space-y-2.5 p-5">
          <div className="section-eyebrow">Step 1 of 6</div>
          <h3 className="card-title">Select Dataset</h3>
          <select
            value={selectedDataset}
            onChange={(e) => {
              setSelectedDataset(e.target.value);
              setSelectedBackupId("");
              resetResults();
            }}
            className="input mt-1"
          >
            {datasets.map((d) => (
              <option key={d.dataset_name} value={d.dataset_name}>
                {d.dataset_name} ({d.classification} • {d.record_count} live records)
              </option>
            ))}
          </select>
        </div>

        <div className="card space-y-2.5 p-5">
          <div className="section-eyebrow">Step 2 of 6</div>
          <h3 className="card-title">Select Backup Version</h3>
          <select
            value={selectedBackupId}
            onChange={(e) => {
              setSelectedBackupId(e.target.value);
              resetResults();
            }}
            className="input mt-1"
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
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="card flex flex-col justify-between gap-4 p-5">
          <div className="space-y-2.5">
            <div className="section-eyebrow">Step 3 of 6</div>
            <h3 className="card-title flex items-center">
              Verify Checksum
              <InfoTooltip text="Recalculates SHA-256 on the saved JSON file to prove it has not been corrupted or altered." />
            </h3>
            <p className="text-[12px] leading-relaxed text-muted">
              Checks the snapshot&apos;s SHA-256 fingerprint before touching any database table.
            </p>
            {checksumResult && (
              <div className="tile space-y-1.5 p-3.5 text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-fg/90">Checksum Result:</span>
                  <StatusBadge value={checksumResult.status} />
                </div>
                <p className="leading-relaxed text-muted">{checksumResult.details}</p>
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={!selectedBackupId || Boolean(busyStep)}
            onClick={handleStep3Verify}
            className="btn btn-secondary w-full"
          >
            {busyStep === "verify" ? "Verifying..." : "Verify SHA-256"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>

        <div className="card flex flex-col justify-between gap-4 p-5">
          <div className="space-y-2.5">
            <div className="section-eyebrow">Step 4 of 6</div>
            <h3 className="card-title">Restore to Isolated Test Table</h3>
            <p className="text-[12px] leading-relaxed text-muted">
              Copies records into{" "}
              <code className="rounded-[6px] bg-white/[0.06] px-1.5 py-0.5 font-mono text-accent-2">
                restore_test_{selectedDataset || "dataset"}
              </code>
              . File restore alone does not prove row integrity—Step 5 verifies that separately.
            </p>
            {restoreResult && (
              <div className="tile space-y-1.5 p-3.5 text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-fg/90">File Restore:</span>
                  <StatusBadge value={restoreResult.restore_status} />
                </div>
                <div className="text-muted">
                  Target:{" "}
                  <span className="font-mono text-fg/85">{restoreResult.target_location}</span>
                </div>
                <div className="text-muted">
                  Rows restored: <span className="text-fg/85">{restoreResult.records_restored}</span>
                </div>
                <div className="text-muted">
                  Duration:{" "}
                  <span className="text-fg/85">
                    {restoreResult.restore_duration_seconds?.toFixed(4)}s
                  </span>
                </div>
                {restoreResult.error_message && (
                  <p className="text-accent-3">{restoreResult.error_message}</p>
                )}
              </div>
            )}
          </div>
          <div className="space-y-2">
            <button
              type="button"
              disabled={!selectedBackupId || Boolean(busyStep)}
              onClick={handleStep4Restore}
              className="btn btn-secondary w-full"
            >
              {busyStep === "restore" ? "Restoring..." : "Restore to Test Table"}
              <ArrowRight className="h-4 w-4" />
            </button>
            {restoreResult?.restore_status === "SUCCESS" && (
              <button
                type="button"
                onClick={handleInspectTestTable}
                className="btn btn-accent btn-sm w-full"
              >
                <Eye className="h-3.5 w-3.5" />
                Inspect Test Table Rows
              </button>
            )}
          </div>
        </div>

        <div className="card flex flex-col justify-between gap-4 p-5">
          <div className="space-y-2.5">
            <div className="section-eyebrow">Step 5 of 6</div>
            <h3 className="card-title flex items-center">
              Validate Restored Records
              <InfoTooltip text="Compares every restored record against expected backup data using canonical JSON so key order differences never trigger false alarms." />
            </h3>
            <p className="text-[12px] leading-relaxed text-muted">
              Proves zero missing, extra, or modified records after restore.
            </p>
            {report && (
              <div className="tile space-y-1.5 p-3.5 text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-fg/90">Data Validation:</span>
                  <StatusBadge value={report.validation_status} />
                </div>
                <div className="text-muted">
                  Matched:{" "}
                  <span className="text-fg/85">
                    {report.records_recovered}/{report.records_expected}
                  </span>
                </div>
                <div className="text-muted">
                  Missing: <span className="text-fg/85">{report.missing_records}</span> • Extra:{" "}
                  <span className="text-fg/85">{report.additional_records}</span> • Modified:{" "}
                  <span className="text-fg/85">{report.mismatched_records}</span>
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={!restoreResult || restoreResult.restore_status !== "SUCCESS" || Boolean(busyStep)}
            onClick={handleStep5Validate}
            className="btn btn-primary w-full"
          >
            {busyStep === "validate" ? "Validating..." : "Validate & Measure RTO"}
            <ShieldCheck className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Live Fault-Detection Sandbox Drill (Local Only, Test Table Only) */}
      {appMode === "LOCAL" && restoreResult?.restore_status === "SUCCESS" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-accent-2/25 bg-accent-2/10 p-4">
          <div className="flex items-start gap-2.5">
            <Bug className="mt-0.5 h-4 w-4 shrink-0 text-accent-2" />
            <div className="text-[12px] leading-relaxed text-fg/85">
              <strong className="font-semibold text-accent-2">
                Interactive Validation Proof (Local Sandbox Only):
              </strong>{" "}
              Modify or delete 1 row in the isolated test table (
              <code className="font-mono text-accent-2">{restoreResult.target_location}</code>) to
              demonstrate live detection of missing or altered data. Production stays untouched.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={Boolean(busyStep)}
              onClick={() => handleDriftSimulation("delete_one")}
              className="btn btn-secondary btn-sm"
            >
              Simulate Missing Row
            </button>
            <button
              type="button"
              disabled={Boolean(busyStep)}
              onClick={() => handleDriftSimulation("modify_one")}
              className="btn btn-secondary btn-sm"
            >
              Simulate Modified Row
            </button>
          </div>
        </div>
      )}

      {/* Step 6: Measured RTO & Recovery Report */}
      {report && (
        <div className="card space-y-5 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
            <div className="flex items-start gap-3.5">
              {report.overall_recovery_status === "PASS" ? (
                <CheckCircle2 className="mt-1 h-6 w-6 shrink-0 text-ok" />
              ) : (
                <XCircle className="mt-1 h-6 w-6 shrink-0 text-accent-3" />
              )}
              <div>
                <div className="section-eyebrow">
                  Step 6 of 6 — Measured Recovery Report ({report.report_id})
                </div>
                <h3 className="flex flex-wrap items-center gap-2 text-[18px] font-semibold tracking-[-0.02em] text-fg">
                  Final Recovery Status:{" "}
                  <StatusBadge value={report.overall_recovery_status} />
                </h3>
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] font-medium uppercase tracking-[0.1em] text-faint">
                Total Measured RTO
              </div>
              <div className="mt-1 font-mono text-[26px] font-semibold leading-none tracking-[-0.02em] text-fg">
                {report.total_rto_seconds.toFixed(4)}s
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 text-[12.5px] md:grid-cols-3">
            <div className="tile space-y-1.5 p-4">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-faint">
                Timing &amp; RTO
              </div>
              <div className="text-muted">
                Start: <span className="text-fg/85">{formatTimestamp(report.restore_started_at)}</span>
              </div>
              <div className="text-muted">
                Restored:{" "}
                <span className="text-fg/85">{formatTimestamp(report.restore_completed_at)}</span>
              </div>
              <div className="text-muted">
                Validated:{" "}
                <span className="text-fg/85">{formatTimestamp(report.validation_completed_at)}</span>
              </div>
              <div className="pt-1 font-medium text-fg">
                Restore: {report.restore_duration_seconds.toFixed(4)}s • Total RTO:{" "}
                {report.total_rto_seconds.toFixed(4)}s
              </div>
            </div>

            <div className="tile space-y-2 p-4">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-faint">
                Stage Separation
              </div>
              <div className="flex items-center justify-between gap-2 text-muted">
                <span>1. Checksum Seal:</span>
                <StatusBadge value={report.checksum_status} />
              </div>
              <div className="flex items-center justify-between gap-2 text-muted">
                <span>2. Isolated File Restore:</span>
                <StatusBadge value={report.restore_status} />
              </div>
              <div className="flex items-center justify-between gap-2 text-muted">
                <span>3. Record Integrity Check:</span>
                <StatusBadge value={report.validation_status} />
              </div>
            </div>

            <div className="tile space-y-1.5 p-4">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-faint">
                RPO Context &amp; Counts
              </div>
              <div className="text-[11.5px] leading-relaxed text-muted">
                {report.estimated_rpo_window}
              </div>
              <div className="pt-1 text-muted">
                Expected: <strong className="text-fg">{report.records_expected}</strong> •
                Recovered: <strong className="text-fg">{report.records_recovered}</strong>
              </div>
              <div className="text-muted">
                Missing: <span className="text-fg/85">{report.missing_records}</span> • Extra:{" "}
                <span className="text-fg/85">{report.additional_records}</span> • Modified:{" "}
                <span className="text-fg/85">{report.mismatched_records}</span>
              </div>
            </div>
          </div>

          {report.validation_diff?.summary && (
            <div className="rounded-[12px] border border-line bg-bg p-3.5 font-mono text-[11.5px] text-fg/85">
              {report.validation_diff.summary}
            </div>
          )}

          {report.validation_diff?.modified_details?.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-accent-3">
                Detected Field-Level Differences
              </h4>
              <pre className="max-h-48 overflow-auto rounded-[12px] border border-accent-3/25 bg-accent-3/10 p-3 text-[11.5px] font-mono text-accent-3">
                {JSON.stringify(report.validation_diff.modified_details, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}

      {testTableView && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="card flex max-h-[88vh] w-full max-w-4xl flex-col space-y-4 p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold tracking-[-0.01em] text-fg">
                  Isolated Test Table:{" "}
                  <span className="font-mono text-accent-2">
                    {testTableView.target_collection}
                  </span>
                </h3>
                <p className="mt-1 text-[12px] text-muted">
                  {testTableView.record_count} restored record(s) currently in isolated test
                  storage.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTestTableView(null)}
                className="btn btn-secondary btn-sm"
              >
                Close
              </button>
            </div>
            <RecordTable
              records={testTableView.records}
              emptyText="No records in isolated test collection."
            />
          </div>
        </div>
      )}
    </div>
  );
}
