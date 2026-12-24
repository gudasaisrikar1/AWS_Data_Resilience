import React, { useEffect, useState } from "react";
import { Play, Trash2, RefreshCw, ShieldCheck } from "lucide-react";
import { api, formatBytes, formatTimestamp } from "../services/api";
import StatusBadge from "../components/StatusBadge";
import ConfirmModal from "../components/ConfirmModal";

export default function ConfigPage() {
  const [config, setConfig] = useState(null);
  const [health, setHealth] = useState(null);
  const [scheduler, setScheduler] = useState(null);
  const [retention, setRetention] = useState([]);
  const [audit, setAudit] = useState([]);
  const [auditFilter, setAuditFilter] = useState("ALL");
  const [message, setMessage] = useState(null);
  const [confirmPurge, setConfirmPurge] = useState(false);

  const loadAll = async () => {
    try {
      const [cfg, hlth, sched, ret, logs] = await Promise.all([
        api.getConfig(),
        api.getHealth(),
        api.getScheduler(),
        api.getRetention(),
        api.listAudit(80),
      ]);
      setConfig(cfg);
      setHealth(hlth);
      setScheduler(sched);
      setRetention(ret);
      setAudit(logs);
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const toggleScheduler = async () => {
    try {
      const updated = await api.configureScheduler({ enabled: !scheduler.enabled });
      setMessage({
        type: "success",
        text: `Local background scheduler ${updated.enabled ? "enabled" : "paused"}.`,
      });
      await loadAll();
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    }
  };

  const runSchedulerNow = async (force = false) => {
    try {
      const summary = await api.runSchedulerNow(force);
      setMessage({
        type: "success",
        text: `Scheduler pass finished: ${summary.triggered_count} backup(s) triggered, ${summary.skipped_count} skipped.`,
      });
      await loadAll();
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    }
  };

  const handlePurgeExpired = async () => {
    setConfirmPurge(false);
    try {
      const res = await api.purgeRetention({ dry_run: false });
      setMessage({
        type: "success",
        text: `Retention cleanup deleted ${res.deleted_count} expired backup(s). Protected latest valid backups skipped: ${res.skipped_protected.length}.`,
      });
      await loadAll();
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    }
  };

  const eligibleCount = retention.filter((r) => r.eligible_for_deletion).length;
  const filteredAudit = audit.filter((evt) => {
    if (auditFilter === "ALL") return true;
    if (auditFilter === "ERRORS") return evt.severity === "ERROR" || evt.severity === "WARNING";
    if (auditFilter === "BACKUPS") return evt.event_type.includes("BACKUP");
    if (auditFilter === "RECOVERY")
      return evt.event_type.includes("RESTORE") || evt.event_type.includes("VALIDATION") || evt.event_type.includes("CHECKSUM");
    return true;
  });

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">System config</p>
          <h2 className="page-title mt-2">
            Configuration, Scheduler &amp; Retention
          </h2>
          <p className="page-sub">
            Manage automated backup schedules, safely clean up expired copies, and inspect audit
            logs.
          </p>
        </div>
        <button type="button" onClick={loadAll} className="btn btn-secondary">
          <RefreshCw className="h-4 w-4" />
          Refresh
        </button>
      </div>

      {message && (
        <div
          className={`rounded-[14px] border px-4 py-3 text-[13px] leading-relaxed ${
            message.type === "error"
              ? "border-accent-3/30 bg-accent-3/10 text-accent-3"
              : "border-ok/30 bg-ok/10 text-ok"
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="card space-y-4 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h3 className="card-title">Runtime Architecture &amp; Storage Mode</h3>
            {health && <StatusBadge value={health.status} />}
          </div>
          <div className="tile grid grid-cols-1 gap-2.5 p-4 text-[12.5px] sm:grid-cols-2">
            <div className="text-faint">Operating Mode:</div>
            <div className="font-mono font-medium text-accent-2">{config?.app_mode}</div>
            <div className="text-faint">Database Engine:</div>
            <div className="text-fg/90">{config?.database_engine}</div>
            <div className="text-faint">Storage Engine:</div>
            <div className="text-fg/90">{config?.storage_engine}</div>
            <div className="text-faint">Database Name:</div>
            <div className="font-mono text-fg/90">{config?.database_name}</div>
            <div className="text-faint">Snapshot Location:</div>
            <div className="break-all font-mono text-fg/90">{config?.backup_location}</div>
            <div className="text-faint">Default Retention:</div>
            <div className="text-fg/90">{config?.default_retention_days} days</div>
          </div>
          <p className="text-[12px] leading-relaxed text-faint">
            Security guarantee: AWS access keys and database credentials are never exposed in the
            browser UI.
          </p>
        </div>

        <div className="card space-y-4 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h3 className="card-title">Automated Backup Scheduler</h3>
            <StatusBadge
              value={scheduler?.enabled ? "SUCCESS" : "PENDING"}
              label={scheduler?.enabled ? "Running" : "Paused"}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleScheduler}
              className={`btn btn-sm ${scheduler?.enabled ? "btn-warn" : "btn-ok"}`}
            >
              {scheduler?.enabled ? "Pause Auto-Scheduler" : "Enable Auto-Scheduler"}
            </button>
            <button
              type="button"
              onClick={() => runSchedulerNow(false)}
              className="btn btn-secondary btn-sm"
            >
              <Play className="h-3.5 w-3.5" />
              Run Due Backups Now
            </button>
            <button
              type="button"
              onClick={() => runSchedulerNow(true)}
              className="btn btn-accent btn-sm"
            >
              Force All Scheduled
            </button>
          </div>

          <div className="space-y-2 border-t border-line pt-4 text-[12px]">
            {(scheduler?.plan || []).map((p) => (
              <div key={p.dataset_name} className="flex items-center justify-between gap-3">
                <span className="font-mono font-medium text-fg/90">{p.dataset_name}</span>
                <span className="text-right text-muted">
                  {p.backup_frequency} •{" "}
                  {p.next_due_at
                    ? p.is_due_now
                      ? "Due now"
                      : `Next: ${formatTimestamp(p.next_due_at)}`
                    : "Manual only"}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Retention Management */}
      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h3 className="card-title flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-ok" />
              Retention Rules &amp; Latest-Backup Protection
            </h3>
            <p className="card-desc">
              Each dataset&apos;s newest valid backup is always protected so cleanup can never
              leave a dataset unprotected.
            </p>
          </div>
          <button
            type="button"
            disabled={eligibleCount === 0}
            onClick={() => setConfirmPurge(true)}
            className="btn btn-danger btn-sm"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Purge Eligible Expired ({eligibleCount})
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="data-table data-table-sm text-[12px]">
            <thead>
              <tr>
                <th>Backup ID</th>
                <th>Dataset</th>
                <th>Version</th>
                <th>Size</th>
                <th>Expires At</th>
                <th>Protection / Eligibility</th>
              </tr>
            </thead>
            <tbody>
              {retention.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted">
                    No backups recorded yet.
                  </td>
                </tr>
              ) : (
                retention.map((item) => (
                  <tr key={item.backup_id}>
                    <td className="font-mono font-medium text-fg">{item.backup_id}</td>
                    <td>{item.dataset}</td>
                    <td className="font-mono">v{item.version}</td>
                    <td>{formatBytes(item.file_size_bytes)}</td>
                    <td className="text-[11.5px] text-muted">
                      {formatTimestamp(item.retention_expires_at)}
                    </td>
                    <td>
                      <span
                        className={`inline-flex rounded-[8px] px-2 py-1 text-[11px] font-medium ${
                          item.eligible_for_deletion
                            ? "bg-accent-3/15 text-accent-3"
                            : item.is_latest_valid
                            ? "bg-ok/15 text-ok"
                            : "bg-white/[0.06] text-muted"
                        }`}
                      >
                        {item.reason}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit Trail */}
      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h3 className="card-title">Monitoring &amp; Audit History</h3>
            <p className="card-desc">
              Structured local audit events (mirrors CloudWatch Logs in AWS deployment).
            </p>
          </div>
          <div className="segmented flex-wrap">
            {[
              { id: "ALL", label: "All" },
              { id: "BACKUPS", label: "Backups" },
              { id: "RECOVERY", label: "Checksums & Recovery" },
              { id: "ERRORS", label: "Warnings & Errors" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                data-active={auditFilter === tab.id}
                onClick={() => setAuditFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
        <div className="max-h-80 divide-y divide-line overflow-y-auto">
          {filteredAudit.map((evt) => (
            <div
              key={evt.event_id}
              className="flex items-start justify-between gap-4 px-5 py-3 text-[12px]"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge value={evt.severity} />
                  <span className="font-mono font-medium text-fg/90">{evt.event_type}</span>
                  {evt.dataset && <span className="text-faint">• {evt.dataset}</span>}
                </div>
                <p className="mt-1.5 leading-relaxed text-fg/75">{evt.message}</p>
              </div>
              <span className="whitespace-nowrap text-[11px] text-faint">
                {formatTimestamp(evt.timestamp)}
              </span>
            </div>
          ))}
        </div>
      </div>

      <ConfirmModal
        open={confirmPurge}
        title="Confirm Retention Cleanup"
        message={`This will permanently delete ${eligibleCount} expired backup file(s) and their metadata records. Each dataset's latest valid backup remains protected.`}
        confirmLabel="Delete Expired Backups"
        onConfirm={handlePurgeExpired}
        onCancel={() => setConfirmPurge(false)}
      />
    </div>
  );
}
