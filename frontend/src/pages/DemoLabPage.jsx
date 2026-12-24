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
  ArrowRight,
  Check,
} from "lucide-react";
import { api } from "../services/api";
import StatusBadge from "../components/StatusBadge";
import RecordTable from "../components/RecordTable";
import FieldDiffTable from "../components/FieldDiffTable";
import ConfirmModal from "../components/ConfirmModal";
import InfoTooltip from "../components/InfoTooltip";
import { useToast } from "../components/Toast";

const DEMO_STEPS = [
  { num: 1, title: "Load sample data", desc: "Start from clean rows" },
  { num: 2, title: "Take a backup", desc: "Save a sealed copy" },
  { num: 3, title: "Break something", desc: "Delete, corrupt or tamper" },
  { num: 4, title: "Recover & prove it", desc: "Restore safely and check every row" },
];

function StoryCard({ label, sub, value, tone, icon: Icon, footer }) {
  const tones = {
    slate: "border-slate-200 bg-white",
    emerald: "border-emerald-200 bg-emerald-50/60",
    rose: "border-rose-200 bg-rose-50/70",
    indigo: "border-indigo-200 bg-indigo-50/60",
  };
  return (
    <div className={`rounded-xl border p-4 shadow-sm ${tones[tone] || tones.slate}`}>
      <div className="flex items-center justify-between">
        <div>
          <div className="text-xs font-bold uppercase text-slate-600">{label}</div>
          <div className="text-[11px] text-slate-500">{sub}</div>
        </div>
        <Icon className="w-5 h-5 text-slate-500" />
      </div>
      <div className="mt-2 text-3xl font-bold text-slate-900">{value}</div>
      <div className="mt-1 text-xs text-slate-600 min-h-[1rem]">{footer}</div>
    </div>
  );
}

export default function DemoLabPage({ onNavigate }) {
  const toast = useToast();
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
  const [tampered, setTampered] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const loadState = async (ds = datasetName, preferBackupId = selectedBackupId) => {
    try {
      const [bkpList, dsData, testData] = await Promise.all([
        api.listBackups(ds),
        api.getDatasetDetails(ds, 50).catch(() => null),
        api.inspectTestTable(ds, 50).catch(() => null),
      ]);
      setLiveDetails(dsData);
      setBackups(bkpList);
      setTestTable(testData);
      let target = preferBackupId;
      if (!bkpList.some((b) => b.backup_id === target)) {
        target = bkpList.find((b) => b.status !== "FAILED")?.backup_id || "";
      }
      setSelectedBackupId(target);
      // Keep the damage view in sync with reality after every refresh.
      if (target) {
        try {
          setLiveDiff(await api.demoCompareLive(target));
        } catch {
          setLiveDiff(null);
        }
      } else {
        setLiveDiff(null);
      }
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setLoaded(true);
    }
  };

  useEffect(() => {
    setLiveDiff(null);
    setRecoveryReport(null);
    setTampered(false);
    loadState(datasetName, "");
  }, [datasetName]);

  const run = async (key, loadingMsg, fn, successMsg) => {
    setBusy(key);
    setBanner(null);
    try {
      return await toast.track(loadingMsg, fn, { success: successMsg });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
      return null;
    } finally {
      setBusy("");
    }
  };

  const handleLoadHardcoded = async () => {
    const res = await run(
      "load",
      `Loading clean sample ${datasetName}...`,
      () => api.demoLoadHardcoded(datasetName),
      (r) => `Loaded ${r.record_count} clean rows into ${r.dataset_name}`
    );
    if (res) {
      setRecoveryReport(null);
      setTampered(false);
      await loadState(datasetName);
    }
  };

  const handleCreateBackup = async () => {
    const bkp = await run(
      "backup",
      "Saving a sealed backup copy...",
      () => api.createBackup(datasetName),
      (b) => `Backup ${b.backup_id} saved (${b.record_count} rows, tamper seal applied)`
    );
    if (bkp) {
      setRecoveryReport(null);
      setTampered(false);
      await loadState(datasetName, bkp.backup_id);
    }
  };

  const executeDisasterAction = async (action) => {
    setPendingConfirm(null);
    setRecoveryReport(null);
    const labels = {
      delete_rows: ["Deleting 5 live rows...", () => api.demoSimulateDisaster(datasetName, "delete_rows", 5)],
      corrupt_rows: ["Corrupting 3 live rows...", () => api.demoSimulateDisaster(datasetName, "corrupt_rows", 3)],
      corrupt_backup: ["Tampering with the backup file...", () => api.demoCorruptBackup(selectedBackupId)],
    };
    const [msg, fn] = labels[action];
    const res = await run(action, msg, fn, () => "Failure simulated. See what changed below.");
    if (!res) return;
    setBanner({ type: "warning", text: res.message });
    if (action === "corrupt_backup") setTampered(true);
    await loadState(datasetName);
  };

  const handleCompareLive = async () => {
    if (!selectedBackupId) return;
    const diff = await run(
      "compare",
      "Comparing live rows against the backup...",
      () => api.demoCompareLive(selectedBackupId),
      (d) => (d.in_sync ? "Live data matches the backup exactly" : "Differences found. Highlighted below.")
    );
    if (diff) setLiveDiff(diff);
  };

  const handleRunRecovery = async () => {
    if (!selectedBackupId) return;
    const rep = await run(
      "recover",
      "Checking the tamper seal and restoring into the safe test table...",
      () => api.runFullRecovery(selectedBackupId),
      (r) =>
        r.overall_recovery_status === "PASS"
          ? `Recovered ${r.records_recovered}/${r.records_expected} rows, all verified`
          : "Recovery blocked: the backup failed its integrity check"
    );
    if (!rep) return;
    setRecoveryReport(rep);
    setBanner({
      type: rep.overall_recovery_status === "PASS" ? "success" : "error",
      text:
        rep.overall_recovery_status === "PASS"
          ? `Recovery proven: ${rep.records_recovered}/${rep.records_expected} rows restored into the safe test table '${rep.target_location}' in ${rep.total_rto_seconds.toFixed(3)}s. Your live table was not touched.`
          : `Safety block: the backup's tamper seal does not match (${rep.checksum_status}). Nothing was restored, so no bad data could leak in. ${rep.error_message || ""}`,
    });
    await loadState(datasetName);
  };

  const liveCount = liveDetails?.metadata?.record_count ?? 0;
  const activeBackup = backups.find((b) => b.backup_id === selectedBackupId);
  const damaged = Boolean(liveDiff && !liveDiff.in_sync);
  const backupBroken = tampered || activeBackup?.checksum_status === "MISMATCH";

  // Where is the viewer in the story? Derived from real state, not guessed.
  const currentStep =
    liveCount === 0 && !backups.length
      ? 1
      : !backups.length
      ? 2
      : !damaged && !backupBroken && !recoveryReport
      ? 3
      : !recoveryReport
      ? 4
      : 5;

  const missingCount = liveDiff?.missing_in_live?.length ?? 0;
  const corruptedCount = liveDiff?.corrupted_in_live?.length ?? 0;
  const recoveredOk = recoveryReport?.overall_recovery_status === "PASS";

  const btnRing = (step) =>
    currentStep === step ? "ring-2 ring-offset-2 ring-indigo-500 animate-pulse" : "";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Live Demo Lab</h2>
          <p className="text-sm text-slate-600 max-w-3xl">
            Try a real disaster drill in four clicks: load sample data, back it up, break it on
            purpose, then watch the system spot the damage and recover every row without touching
            your live data.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={datasetName}
            onChange={(e) => setDatasetName(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-medium"
            aria-label="Choose sample dataset"
          >
            <option value="customers">Customers (25 sample rows)</option>
            <option value="orders">Orders (15 sample rows)</option>
          </select>
          <button
            type="button"
            onClick={() => loadState(datasetName)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <RefreshCw className="w-4 h-4" />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      {/* Progress stepper: always shows what to click next */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
        <ol className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {DEMO_STEPS.map((s) => {
            const done = currentStep > s.num;
            const active = currentStep === s.num;
            return (
              <li
                key={s.num}
                className={`flex items-start gap-3 p-3 rounded-lg border ${
                  active
                    ? "border-indigo-300 bg-indigo-50"
                    : done
                    ? "border-emerald-200 bg-emerald-50/50"
                    : "border-slate-200"
                }`}
              >
                <span
                  className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-xs font-bold ${
                    done
                      ? "bg-emerald-600 text-white"
                      : active
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-200 text-slate-600"
                  }`}
                >
                  {done ? <Check className="w-4 h-4" /> : s.num}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900">{s.title}</div>
                  <div className="text-xs text-slate-500">
                    {active ? <span className="text-indigo-700 font-medium">You are here: {s.desc}</span> : s.desc}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
        {currentStep === 5 && (
          <div className="mt-3 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2">
            <span>
              Drill complete. Load clean data again to replay it, or open Recovery Reports for the
              saved proof.
            </span>
            <button
              type="button"
              onClick={() => onNavigate("reports")}
              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 hover:underline"
            >
              View proof <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Before / After / Recovered story */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <StoryCard
          label="Before the disaster"
          sub="What the backup saved"
          icon={Archive}
          tone="emerald"
          value={activeBackup ? activeBackup.record_count : "—"}
          footer={
            activeBackup ? (
              <span>
                rows in backup <span className="font-mono">{activeBackup.backup_id}</span>{" "}
                {backupBroken ? (
                  <StatusBadge value="FAIL" label="Seal broken" />
                ) : (
                  <StatusBadge value="PASS" label="Sealed" />
                )}
              </span>
            ) : (
              "No backup yet, do Step 2"
            )
          }
        />
        <StoryCard
          label="After the disaster"
          sub="What the live table holds now"
          icon={damaged ? AlertTriangle : Database}
          tone={damaged ? "rose" : "slate"}
          value={liveCount}
          footer={
            !liveDiff
              ? "live rows"
              : liveDiff.in_sync
              ? "live rows, identical to the backup"
              : `live rows: ${missingCount} deleted, ${corruptedCount} changed`
          }
        />
        <StoryCard
          label="Recovered"
          sub="Restored into a safe test copy"
          icon={recoveryReport && !recoveredOk ? XCircle : ShieldCheck}
          tone={recoveryReport ? (recoveredOk ? "indigo" : "rose") : "slate"}
          value={
            recoveryReport
              ? `${recoveryReport.records_recovered}/${recoveryReport.records_expected}`
              : "—"
          }
          footer={
            recoveryReport
              ? recoveredOk
                ? `every row verified • ${recoveryReport.total_rto_seconds.toFixed(3)}s`
                : "blocked: backup failed its tamper check"
              : "Run Step 4 to recover"
          }
        />
      </div>

      {banner && (
        <div
          className={`p-4 rounded-xl border text-sm font-medium ${
            banner.type === "error"
              ? "bg-rose-50 border-rose-200 text-rose-800"
              : banner.type === "warning"
              ? "bg-amber-50 border-amber-200 text-amber-900"
              : "bg-emerald-50 border-emerald-200 text-emerald-800"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Action cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between gap-4">
          <div>
            <div className="text-xs font-bold uppercase text-indigo-600">Step 1</div>
            <h3 className="text-sm font-semibold text-slate-900 mt-1">Load clean sample data</h3>
            <p className="text-xs text-slate-500 mt-1">
              Resets the {datasetName} table to {datasetName === "customers" ? 25 : 15} known-good
              rows so every drill starts the same way.
            </p>
          </div>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={handleLoadHardcoded}
            className={`w-full px-3.5 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 ${btnRing(1)}`}
          >
            {busy === "load" ? "Loading..." : `Load ${datasetName === "customers" ? 25 : 15} clean rows`}
          </button>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between gap-4">
          <div>
            <div className="text-xs font-bold uppercase text-indigo-600">Step 2</div>
            <h3 className="text-sm font-semibold text-slate-900 mt-1 flex items-center">
              Take a backup
              <InfoTooltip text="A backup is a numbered copy of every row. Each one gets a tamper seal (a SHA-256 fingerprint), so any later change to the file, even one byte, is detected. Older backups are never overwritten." />
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Saves a new numbered copy of every row with a tamper seal (SHA-256).
            </p>
          </div>
          <button
            type="button"
            disabled={Boolean(busy) || liveCount === 0}
            onClick={handleCreateBackup}
            className={`w-full px-3.5 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 ${btnRing(2)}`}
          >
            {busy === "backup" ? "Saving backup..." : "Create backup"}
          </button>
        </div>

        <div className="bg-rose-50/60 rounded-xl border border-rose-200 p-5 shadow-sm flex flex-col justify-between gap-3">
          <div>
            <div className="text-xs font-bold uppercase text-rose-700 flex items-center gap-1">
              <Flame className="w-3.5 h-3.5" />
              Step 3: Break it
            </div>
            <h3 className="text-sm font-semibold text-slate-900 mt-1">Simulate a failure</h3>
            <p className="text-xs text-slate-600 mt-1">
              Pick one. Only the sample table or sample backup is affected.
            </p>
          </div>
          <div className={`space-y-1.5 rounded-lg ${btnRing(3)}`}>
            <button
              type="button"
              disabled={Boolean(busy) || liveCount === 0}
              onClick={() => setPendingConfirm("delete_rows")}
              className="w-full px-3 py-1.5 text-xs font-semibold bg-rose-600 text-white rounded-lg hover:bg-rose-700 disabled:opacity-50"
            >
              Delete 5 rows (data loss)
            </button>
            <button
              type="button"
              disabled={Boolean(busy) || liveCount === 0}
              onClick={() => setPendingConfirm("corrupt_rows")}
              className="w-full px-3 py-1.5 text-xs font-semibold bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50"
            >
              Corrupt 3 rows (bad values)
            </button>
            <button
              type="button"
              disabled={Boolean(busy) || !selectedBackupId}
              onClick={() => setPendingConfirm("corrupt_backup")}
              className="w-full px-3 py-1.5 text-xs font-semibold bg-white border border-rose-300 text-rose-800 rounded-lg hover:bg-rose-100 disabled:opacity-50"
            >
              Tamper with backup (break seal)
            </button>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between gap-3">
          <div>
            <div className="text-xs font-bold uppercase text-indigo-600">Step 4: Prove it</div>
            <h3 className="text-sm font-semibold text-slate-900 mt-1 flex items-center">
              Recover & verify
              <InfoTooltip text="Recovery first checks the backup's tamper seal. If it matches, every row is restored into a separate test table and compared field by field against the backup. The time taken is your measured Recovery Speed (RTO)." />
            </h3>
            {backups.length > 0 && (
              <select
                value={selectedBackupId}
                onChange={(e) => {
                  setSelectedBackupId(e.target.value);
                  setTampered(false);
                  setLiveDiff(null);
                }}
                className="w-full mt-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                aria-label="Backup to recover from"
              >
                {backups.map((b) => (
                  <option key={b.backup_id} value={b.backup_id}>
                    {b.backup_id} (v{b.version}, {b.record_count} rows)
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
              Show what changed
            </button>
            <button
              type="button"
              disabled={Boolean(busy) || !selectedBackupId}
              onClick={handleRunRecovery}
              className={`w-full px-3 py-2 text-xs font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 ${btnRing(4)}`}
            >
              {busy === "recover" ? "Recovering..." : "Recover & verify every row"}
            </button>
          </div>
        </div>
      </div>

      {/* Damage report */}
      {liveDiff && !liveDiff.in_sync && (
        <div className="bg-white rounded-xl border border-rose-200 p-5 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-rose-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Damage report: live table vs. backup {liveDiff.backup_id}
              </h3>
            </div>
            <StatusBadge value="FAIL" label="Differences found" />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              Rows in backup<div className="text-lg font-bold">{liveDiff.backup_count}</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              Rows live now<div className="text-lg font-bold">{liveDiff.live_count}</div>
            </div>
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800">
              Deleted rows<div className="text-lg font-bold">{missingCount}</div>
            </div>
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
              Rows with changed values<div className="text-lg font-bold">{corruptedCount}</div>
            </div>
          </div>
          {liveDiff.corrupted_details?.length > 0 && (
            <FieldDiffTable
              details={liveDiff.corrupted_details}
              expectedLabel="Correct value (backup)"
              actualLabel="Damaged value (live)"
            />
          )}
        </div>
      )}
      {liveDiff && liveDiff.in_sync && (
        <div className="flex items-center gap-2 p-3.5 rounded-xl border border-emerald-200 bg-emerald-50 text-sm text-emerald-800">
          <CheckCircle2 className="w-5 h-5" />
          Live table matches backup {liveDiff.backup_id} exactly: {liveDiff.live_count}/
          {liveDiff.backup_count} rows intact.
        </div>
      )}

      {recoveryReport && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {recoveredOk ? (
              <CheckCircle2 className="w-6 h-6 text-emerald-600" />
            ) : (
              <XCircle className="w-6 h-6 text-rose-600" />
            )}
            <div>
              <div className="text-sm font-semibold text-slate-900 flex flex-wrap items-center gap-2">
                Recovery drill {recoveryReport.report_id}
                <StatusBadge value={recoveryReport.overall_recovery_status} />
              </div>
              <div className="text-xs text-slate-600">
                Tamper seal: <strong>{recoveryReport.checksum_status}</strong> • Rows recovered:{" "}
                <strong>
                  {recoveryReport.records_recovered}/{recoveryReport.records_expected}
                </strong>{" "}
                • Recovery speed (RTO):{" "}
                <strong>{recoveryReport.total_rto_seconds.toFixed(3)}s</strong>
              </div>
              {recoveredOk && (
                <div className="text-xs text-slate-500 mt-1">
                  The live table stays as it was on purpose. The verified copy sits in the safe
                  test table on the right, ready to promote by an operator.
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("reports")}
            className="px-3.5 py-2 text-xs font-semibold bg-indigo-50 text-indigo-700 rounded-lg hover:bg-indigo-100"
          >
            View all recovery reports →
          </button>
        </div>
      )}

      {/* Tables */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col max-h-[520px]">
          <h3 className="text-sm font-semibold text-slate-900">
            Live table <span className="font-mono text-slate-500">({datasetName})</span>
          </h3>
          <p className="text-xs text-slate-500 mb-2">
            What your application sees right now
            {damaged ? ". Damage is highlighted against the backup." : "."}
          </p>
          <RecordTable
            records={liveDetails?.records || []}
            missingRecords={damaged ? liveDiff.missing_records || [] : []}
            diffDetails={damaged ? liveDiff.corrupted_details || [] : []}
            extraIds={damaged ? liveDiff.extra_in_live || [] : []}
            emptyText={loaded ? "The live table is empty." : "Loading..."}
            emptyAction={
              loaded
                ? { label: "Load clean sample rows", onClick: handleLoadHardcoded, disabled: Boolean(busy) }
                : null
            }
          />
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col max-h-[520px]">
          <h3 className="text-sm font-semibold text-slate-900">
            Safe test copy{" "}
            <span className="font-mono text-slate-500">(restore_test_{datasetName})</span>
          </h3>
          <p className="text-xs text-slate-500 mb-2">
            Where recovery restores data, so production is never overwritten.
          </p>
          <RecordTable
            records={testTable?.records || []}
            emptyText="Nothing recovered yet."
            emptyAction={
              selectedBackupId
                ? { label: "Recover & verify now", onClick: handleRunRecovery, disabled: Boolean(busy) }
                : null
            }
          />
        </div>
      </div>

      <ConfirmModal
        open={Boolean(pendingConfirm)}
        title="Run a practice disaster?"
        message={
          pendingConfirm === "delete_rows"
            ? `This deletes 5 sample rows from the live '${datasetName}' table. You can reload clean data anytime in Step 1.`
            : pendingConfirm === "corrupt_rows"
            ? `This writes bad values into 3 sample rows of '${datasetName}' so you can see field-by-field damage detection.`
            : `This adds 1 byte to backup ${selectedBackupId}. Recovery should then refuse to use it because the tamper seal no longer matches.`
        }
        confirmLabel="Run simulation"
        onConfirm={() => executeDisasterAction(pendingConfirm)}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
}
