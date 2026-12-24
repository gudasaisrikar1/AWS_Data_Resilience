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
    indigo: "bg-accent/15 text-accent",
    emerald: "bg-ok/15 text-ok",
    rose: "bg-accent-3/15 text-accent-3",
    amber: "bg-accent-2/15 text-accent-2",
    slate: "bg-white/[0.06] text-muted",
  };
  return (
    <div className="card card-hover p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center text-[11px] font-medium uppercase tracking-[0.1em] text-faint">
            <span>{title}</span>
            {tooltip && <InfoTooltip text={tooltip} />}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <span className="truncate text-[28px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-fg">
              {value}
            </span>
            {badge}
          </div>
          {subtitle && (
            <p className="mt-2 text-[12px] leading-relaxed text-muted">{subtitle}</p>
          )}
        </div>
        <div
          className={`grid size-10 shrink-0 place-items-center rounded-[12px] ${
            iconColors[accent] || iconColors.slate
          }`}
        >
          <Icon className="h-[18px] w-[18px]" />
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
    return <div className="p-8 text-[13px] text-muted">Loading resilience overview...</div>;
  }

  const lastBackup = data?.last_successful_backup;
  const latestReport = data?.latest_recovery_report;
  const recentReports = data?.recent_reports || [];
  const maxRto = Math.max(...recentReports.map((r) => r.total_rto_seconds || 0.001), 0.001);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Overview</p>
          <h2 className="page-title mt-2">
            Data <span className="text-gradient">Resilience</span> Overview
          </h2>
          <p className="page-sub">
            End-to-end proof that your critical datasets are backed up, uncorrupted, and fast to
            recover.
          </p>
        </div>
        <button type="button" onClick={load} className="btn btn-secondary">
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          Refresh Live Status
        </button>
      </div>

      {/* Plain-English Visual Pipeline */}
      <div className="card card-accent relative overflow-hidden p-5 sm:p-6">
        <div aria-hidden="true" className="grid-lines pointer-events-none absolute inset-0" />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <p className="eyebrow">How it works</p>
            <h3 className="mt-1.5 text-[18px] font-semibold tracking-[-0.02em] text-fg sm:text-[20px]">
              How This Platform Protects Your Data
            </h3>
            <p className="mt-2 text-[13px] leading-relaxed text-muted">
              Ordinary backups only copy files. We verify every snapshot fingerprint and prove
              every record restores intact into an isolated test table.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("recovery")}
            className="btn btn-primary shrink-0"
          >
            Launch Recovery Drill
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
        <div className="relative mt-5 grid grid-cols-2 gap-2.5 md:grid-cols-3 lg:grid-cols-6">
          {PIPELINE_STEPS.map((step) => (
            <button
              key={step.num}
              type="button"
              onClick={() => onNavigate(step.page)}
              className="depth tile-strong group p-3.5 text-left transition-colors hover:bg-white/[0.07] hover:[--depth-edge:rgba(255,236,224,0.24)]"
            >
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-accent">
                Step {step.num}
              </div>
              <div className="mt-1.5 text-[12.5px] font-medium text-fg">{step.title}</div>
              <div className="mt-0.5 text-[11px] leading-snug text-muted">{step.desc}</div>
            </button>
          ))}
        </div>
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

      {/* Key KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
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
      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h3 className="card-title">Dataset Protection Scorecard</h3>
            <p className="card-desc">
              Live backup and recovery-verification status for each protected dataset.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("datasets")}
            className="btn btn-ghost btn-sm"
          >
            Manage all datasets &amp; rules →
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Dataset</th>
                <th>Tier</th>
                <th>Rows</th>
                <th>Snapshots</th>
                <th>Last Backup</th>
                <th>Recovery Proof</th>
                <th>Measured RTO</th>
                <th className="text-right">1-Click Actions</th>
              </tr>
            </thead>
            <tbody>
              {(data?.datasets_health || []).map((ds) => (
                <tr key={ds.dataset_name}>
                  <td className="font-medium text-fg">{ds.dataset_name}</td>
                  <td>
                    <StatusBadge value={ds.classification} />
                  </td>
                  <td className="font-mono text-[12px]">{ds.record_count}</td>
                  <td className="font-mono text-[12px]">{ds.backup_count}</td>
                  <td>
                    <StatusBadge value={ds.last_backup_status} />
                  </td>
                  <td>
                    <StatusBadge
                      value={ds.latest_recovery_status}
                      label={
                        ds.latest_recovery_status === "UNTESTED"
                          ? "Not Verified Yet"
                          : ds.latest_recovery_status
                      }
                    />
                  </td>
                  <td className="font-mono text-[12px] text-muted">
                    {ds.latest_rto_seconds != null ? `${ds.latest_rto_seconds.toFixed(3)}s` : "—"}
                  </td>
                  <td>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={busyDataset === ds.dataset_name}
                        onClick={() => handleQuickBackup(ds.dataset_name)}
                        className="btn btn-secondary btn-sm"
                      >
                        Backup Now
                      </button>
                      <button
                        type="button"
                        disabled={busyDataset === ds.dataset_name}
                        onClick={() => handleQuickVerify(ds.dataset_name)}
                        className="btn btn-primary btn-sm"
                      >
                        <Play className="h-3.5 w-3.5" />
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
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="card space-y-5 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="card-title">Measured Recovery Speed (Real RTO)</h3>
              <p className="card-desc">
                Actual elapsed restore + validation times from recent recovery drills.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("reports")}
              className="btn btn-ghost btn-sm shrink-0"
            >
              All reports →
            </button>
          </div>
          {recentReports.length === 0 ? (
            <div className="tile space-y-3 border border-dashed border-line-strong p-8 text-center">
              <p className="text-[13px] text-muted">
                No recovery drills have been executed yet.
              </p>
              <button
                type="button"
                onClick={() => onNavigate("recovery")}
                className="btn btn-primary btn-sm"
              >
                Run First Recovery Drill
              </button>
            </div>
          ) : (
            <div className="space-y-3.5">
              {recentReports.map((rep) => {
                const widthPct = Math.max(8, Math.round((rep.total_rto_seconds / maxRto) * 100));
                return (
                  <div key={rep.report_id} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11.5px]">
                      <span className="truncate font-mono text-fg/75">
                        {rep.dataset} • {rep.backup_id}
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <StatusBadge value={rep.overall_recovery_status} />
                        <span className="font-mono font-medium text-fg">
                          {rep.total_rto_seconds.toFixed(4)}s
                        </span>
                      </span>
                    </div>
                    <div className="progress-track">
                      <div
                        style={{ width: `${widthPct}%` }}
                        className={`h-full rounded-full ${
                          rep.overall_recovery_status === "PASS" ? "bg-ok" : "bg-accent-3"
                        }`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="card overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
            <div>
              <h3 className="card-title">Recent Audit Activity</h3>
              <p className="card-desc">
                Real-time operational trail of backups, checksums, restores, and cleanup.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("config")}
              className="btn btn-ghost btn-sm shrink-0"
            >
              Full logs →
            </button>
          </div>
          <div className="max-h-80 divide-y divide-line overflow-y-auto">
            {(data?.recent_events || []).map((evt) => (
              <div key={evt.event_id} className="flex items-start justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <StatusBadge value={evt.severity} />
                    <span className="truncate font-mono text-[11px] text-muted">
                      {evt.event_type}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-fg/80">{evt.message}</p>
                </div>
                <span className="whitespace-nowrap text-[11px] text-faint">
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
