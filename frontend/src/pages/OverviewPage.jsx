import React, { useEffect, useState } from "react";
import {
  Database,
  Archive,
  CheckCircle2,
  XCircle,
  HardDrive,
  Clock,
  ShieldCheck,
  RefreshCw,
  Play,
  ArrowRight,
  ShieldAlert,
} from "lucide-react";
import { api, formatBytes, formatTimestamp } from "../services/api";
import StatusBadge from "../components/StatusBadge";
import InfoTooltip from "../components/InfoTooltip";

function MetricCard({ title, value, subtitle, tooltip, icon: Icon, badge, accent = "slate" }) {
  const iconColors = {
    indigo: "bg-indigo-50 text-indigo-600",
    emerald: "bg-emerald-50 text-emerald-600",
    rose: "bg-rose-50 text-rose-600",
    amber: "bg-amber-50 text-amber-600",
    slate: "bg-slate-100 text-slate-700",
  };
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center text-xs font-semibold uppercase tracking-wider text-slate-500">
            <span>{title}</span>
            {tooltip && <InfoTooltip text={tooltip} />}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-2xl font-bold text-slate-900 truncate">{value}</span>
            {badge}
          </div>
          {subtitle && (
            <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">{subtitle}</p>
          )}
        </div>
        <div className={`p-2.5 rounded-xl shrink-0 ${iconColors[accent] || iconColors.slate}`}>
          <Icon className="w-5 h-5" />
        </div>
      </div>
    </div>
  );
}

const PIPELINE_STEPS = [
  { num: 1, title: "Classify Datasets", desc: "Assign risk tier & schedule", page: "datasets" },
  { num: 2, title: "Versioned Backup", desc: "Save immutable JSON copy", page: "backups" },
  { num: 3, title: "SHA-256 Seal", desc: "Fingerprint detects tampering", page: "backups" },
  { num: 4, title: "Isolated Restore", desc: "Test table, zero prod risk", page: "recovery" },
  { num: 5, title: "Verify Every Row", desc: "Detect missing or altered data", page: "recovery" },
  { num: 6, title: "Measure RTO", desc: "Prove actual recovery speed", page: "reports" },
];

export default function OverviewPage({ onNavigate }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyDataset, setBusyDataset] = useState("");
  const [banner, setBanner] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      setData(await api.getOverview());
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleQuickBackup = async (datasetName) => {
    setBusyDataset(datasetName);
    setBanner(null);
    try {
      const bkp = await api.createBackup(datasetName);
      setBanner({
        type: "success",
        text: `Saved snapshot ${bkp.backup_id} (v${bkp.version}, ${bkp.record_count} records) for '${datasetName}'.`,
      });
      await load();
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusyDataset("");
    }
  };

  const handleQuickVerify = async (datasetName) => {
    setBusyDataset(datasetName);
    setBanner(null);
    try {
      const backups = await api.listBackups(datasetName);
      const validBackup = backups.find((b) => b.status !== "FAILED");
      const target = validBackup || (await api.createBackup(datasetName));
      const rep = await api.runFullRecovery(target.backup_id);
      setBanner({
        type: rep.overall_recovery_status === "PASS" ? "success" : "error",
        text: `Recovery verification [${rep.overall_recovery_status}] for ${target.backup_id}: ${rep.records_recovered}/${rep.records_expected} records matched in ${rep.total_rto_seconds.toFixed(
          3
        )}s.`,
      });
      await load();
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusyDataset("");
    }
  };

  if (loading && !data) {
    return <div className="p-8 text-sm text-slate-500">Loading resilience overview...</div>;
  }

  const lastBackup = data?.last_successful_backup;
  const latestReport = data?.latest_recovery_report;
  const recentReports = data?.recent_reports || [];
  const maxRto = Math.max(...recentReports.map((r) => r.total_rto_seconds || 0.001), 0.001);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Data Resilience Overview</h2>
          <p className="text-sm text-slate-600">
            End-to-end proof that your critical datasets are backed up, uncorrupted, and fast to
            recover.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium bg-white border border-slate-300 rounded-lg hover:bg-slate-50 text-slate-700"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          Refresh Live Status
        </button>
      </div>

      {/* Plain-English Visual Pipeline */}
      <div className="bg-gradient-to-r from-slate-900 to-indigo-950 text-white rounded-2xl p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-sm font-semibold">How This Platform Protects Your Data</h3>
            <p className="text-xs text-slate-300">
              Ordinary backups only copy files. We verify every snapshot fingerprint and prove
              every record restores intact into an isolated test table.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("recovery")}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-indigo-500 hover:bg-indigo-400 text-white rounded-lg"
          >
            Launch Recovery Drill
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {PIPELINE_STEPS.map((step) => (
            <button
              key={step.num}
              type="button"
              onClick={() => onNavigate(step.page)}
              className="text-left p-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 transition-colors"
            >
              <div className="text-[11px] font-bold text-indigo-300">STEP {step.num}</div>
              <div className="text-xs font-semibold text-white mt-0.5">{step.title}</div>
              <div className="text-[11px] text-slate-300 mt-0.5">{step.desc}</div>
            </button>
          ))}
        </div>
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

      {/* Key KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard
          title="Total Datasets"
          value={data?.total_datasets ?? 0}
          subtitle="Collections actively tracked under backup & retention policies"
          icon={Database}
          accent="indigo"
        />
        <MetricCard
          title="Saved Backups"
          value={data?.total_backups ?? 0}
          subtitle={`${data?.successful_backups ?? 0} successful • ${
            data?.failed_backups ?? 0
          } failed`}
          tooltip="Backup version: Each snapshot saves a new numbered copy without overwriting older backups."
          icon={Archive}
          accent="emerald"
        />
        <MetricCard
          title="Integrity Alerts"
          value={(data?.checksum_failures ?? 0) + (data?.failed_backups ?? 0)}
          subtitle={
            (data?.checksum_failures ?? 0) > 0
              ? `${data.checksum_failures} snapshot(s) failed SHA-256 verification`
              : "Zero tampering or corruption detected across snapshots"
          }
          tooltip="Checksum: SHA-256 digital fingerprint checked before recovery to detect file corruption."
          icon={(data?.checksum_failures ?? 0) > 0 ? ShieldAlert : CheckCircle2}
          accent={(data?.checksum_failures ?? 0) > 0 ? "rose" : "emerald"}
        />
        <MetricCard
          title="Latest Measured RTO"
          value={latestReport ? `${latestReport.total_rto_seconds.toFixed(3)}s` : "Not Tested"}
          subtitle="RTO: Actual time measured to restore & verify all records"
          tooltip="RTO (Recovery Time Objective): Total seconds from restore start until data-integrity validation completed."
          icon={Clock}
          accent="indigo"
          badge={
            latestReport ? (
              <StatusBadge value={latestReport.overall_recovery_status} />
            ) : null
          }
        />
        <MetricCard
          title="Last Successful Backup"
          value={lastBackup ? lastBackup.backup_id : "None yet"}
          subtitle={
            lastBackup
              ? `${lastBackup.dataset} (v${lastBackup.version}) • ${formatTimestamp(
                  lastBackup.created_at
                )}`
              : "Click 'Backup Now' on any dataset below"
          }
          icon={Archive}
          badge={lastBackup ? <StatusBadge value={lastBackup.status} /> : null}
        />
        <MetricCard
          title="Backup Storage Used"
          value={formatBytes(data?.total_backup_storage_bytes ?? 0)}
          subtitle={`${data?.retention_eligible_count ?? 0} expired snapshot(s) eligible for cleanup`}
          icon={HardDrive}
        />
        <MetricCard
          title="Latest Data Validation"
          value={latestReport ? latestReport.validation_status : "Pending"}
          subtitle={
            latestReport
              ? `${latestReport.records_recovered}/${latestReport.records_expected} records matched in ${latestReport.target_location}`
              : "Verify a backup in Recovery Center to confirm row integrity"
          }
          tooltip="Validation: Compares every restored row against expected backup data using canonical JSON."
          icon={ShieldCheck}
          accent={latestReport?.validation_status === "FAIL" ? "rose" : "emerald"}
        />
        <MetricCard
          title="Failed Backups"
          value={data?.failed_backups ?? 0}
          subtitle="Backup runs that failed export or storage write"
          icon={XCircle}
          accent={(data?.failed_backups ?? 0) > 0 ? "rose" : "slate"}
        />
      </div>

      {/* Dataset Protection Scorecard */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Dataset Protection Scorecard
            </h3>
            <p className="text-xs text-slate-500">
              Live backup and recovery-verification status for each protected dataset.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("datasets")}
            className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
          >
            Manage all datasets & rules →
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Dataset</th>
                <th className="px-4 py-3">Tier</th>
                <th className="px-4 py-3">Rows</th>
                <th className="px-4 py-3">Snapshots</th>
                <th className="px-4 py-3">Last Backup</th>
                <th className="px-4 py-3">Recovery Proof</th>
                <th className="px-4 py-3">Measured RTO</th>
                <th className="px-4 py-3 text-right">1-Click Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.datasets_health || []).map((ds) => (
                <tr key={ds.dataset_name} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-semibold text-slate-900">{ds.dataset_name}</td>
                  <td className="px-4 py-3">
                    <StatusBadge value={ds.classification} />
                  </td>
                  <td className="px-4 py-3 font-mono">{ds.record_count}</td>
                  <td className="px-4 py-3 font-mono">{ds.backup_count}</td>
                  <td className="px-4 py-3">
                    <StatusBadge value={ds.last_backup_status} />
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge
                      value={ds.latest_recovery_status}
                      label={
                        ds.latest_recovery_status === "UNTESTED"
                          ? "Not Verified Yet"
                          : ds.latest_recovery_status
                      }
                    />
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">
                    {ds.latest_rto_seconds != null ? `${ds.latest_rto_seconds.toFixed(3)}s` : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={busyDataset === ds.dataset_name}
                        onClick={() => handleQuickBackup(ds.dataset_name)}
                        className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-md disabled:opacity-50"
                      >
                        Backup Now
                      </button>
                      <button
                        type="button"
                        disabled={busyDataset === ds.dataset_name}
                        onClick={() => handleQuickVerify(ds.dataset_name)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-md disabled:opacity-50"
                      >
                        <Play className="w-3 h-3" />
                        {busyDataset === ds.dataset_name ? "Running..." : "Verify Recovery"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Real Measured RTO History + Audit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Measured Recovery Speed (Real RTO)
              </h3>
              <p className="text-xs text-slate-500">
                Actual elapsed restore + validation times from recent recovery drills.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("reports")}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
            >
              All reports →
            </button>
          </div>
          {recentReports.length === 0 ? (
            <div className="p-6 text-center rounded-lg bg-slate-50 border border-slate-200 space-y-2">
              <p className="text-sm text-slate-600">No recovery drills have been executed yet.</p>
              <button
                type="button"
                onClick={() => onNavigate("recovery")}
                className="px-3.5 py-1.5 text-xs font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
              >
                Run First Recovery Drill
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {recentReports.map((rep) => {
                const widthPct = Math.max(8, Math.round((rep.total_rto_seconds / maxRto) * 100));
                return (
                  <div key={rep.report_id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono text-slate-700">
                        {rep.dataset} • {rep.backup_id}
                      </span>
                      <span className="flex items-center gap-2">
                        <StatusBadge value={rep.overall_recovery_status} />
                        <span className="font-mono font-semibold text-slate-900">
                          {rep.total_rto_seconds.toFixed(4)}s
                        </span>
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        style={{ width: `${widthPct}%` }}
                        className={`h-full rounded-full ${
                          rep.overall_recovery_status === "PASS"
                            ? "bg-emerald-500"
                            : "bg-rose-500"
                        }`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Recent Audit Activity</h3>
              <p className="text-xs text-slate-500">
                Real-time operational trail of backups, checksums, restores, and cleanup.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("config")}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
            >
              Full logs →
            </button>
          </div>
          <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {(data?.recent_events || []).map((evt) => (
              <div key={evt.event_id} className="px-5 py-3 flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <StatusBadge value={evt.severity} />
                    <span className="text-xs font-mono text-slate-700">{evt.event_type}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-700">{evt.message}</p>
                </div>
                <span className="text-[11px] text-slate-400 whitespace-nowrap">
                  {formatTimestamp(evt.timestamp)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
