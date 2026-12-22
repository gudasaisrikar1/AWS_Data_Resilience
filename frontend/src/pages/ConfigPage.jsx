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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">
            System Configuration, Scheduler & Retention
          </h2>
          <p className="text-sm text-slate-600">
            Manage automated backup schedules, safely clean up expired copies, and inspect audit
            logs.
          </p>
        </div>
        <button
          type="button"
          onClick={loadAll}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
        >
          <RefreshCw className="w-4 h-4" />
          Refresh
        </button>
      </div>

      {message && (
        <div
          className={`p-3.5 rounded-xl border text-sm ${
            message.type === "error"
              ? "bg-rose-50 border-rose-200 text-rose-700"
              : "bg-emerald-50 border-emerald-200 text-emerald-700"
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              Runtime Architecture & Storage Mode
            </h3>
            {health && <StatusBadge value={health.status} />}
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="text-slate-500">Operating Mode:</div>
            <div className="font-mono font-semibold">{config?.app_mode}</div>
            <div className="text-slate-500">Database Engine:</div>
            <div>{config?.database_engine}</div>
            <div className="text-slate-500">Storage Engine:</div>
            <div>{config?.storage_engine}</div>
            <div className="text-slate-500">Database Name:</div>
            <div className="font-mono">{config?.database_name}</div>
            <div className="text-slate-500">Snapshot Location:</div>
            <div className="font-mono break-all">{config?.backup_location}</div>
            <div className="text-slate-500">Default Retention:</div>
            <div>{config?.default_retention_days} days</div>
          </div>
          <p className="text-xs text-slate-500 pt-1">
            Security guarantee: AWS access keys and database credentials are never exposed in the
            browser UI.
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              Automated Backup Scheduler
            </h3>
            <StatusBadge
              value={scheduler?.enabled ? "SUCCESS" : "PENDING"}
              label={scheduler?.enabled ? "Running" : "Paused"}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleScheduler}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg ${
                scheduler?.enabled
                  ? "bg-amber-100 text-amber-900 hover:bg-amber-200"
                  : "bg-emerald-600 text-white hover:bg-emerald-700"
              }`}
            >
              {scheduler?.enabled ? "Pause Auto-Scheduler" : "Enable Auto-Scheduler"}
            </button>
            <button
              type="button"
              onClick={() => runSchedulerNow(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
            >
              <Play className="w-3.5 h-3.5" />
              Run Due Backups Now
            </button>
            <button
              type="button"
              onClick={() => runSchedulerNow(true)}
              className="px-3.5 py-2 text-xs font-medium bg-indigo-50 text-indigo-700 rounded-lg hover:bg-indigo-100"
            >
              Force All Scheduled
            </button>
          </div>

          <div className="border-t border-slate-100 pt-3 space-y-1.5 text-xs">
            {(scheduler?.plan || []).map((p) => (
              <div key={p.dataset_name} className="flex items-center justify-between">
                <span className="font-mono font-semibold text-slate-800">{p.dataset_name}</span>
                <span className="text-slate-600">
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
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              Retention Rules & Latest-Backup Protection
            </h3>
            <p className="text-xs text-slate-500">
              Each dataset&apos;s newest valid backup is always protected so cleanup can never
              leave a dataset unprotected.
            </p>
          </div>
          <button
            type="button"
            disabled={eligibleCount === 0}
            onClick={() => setConfirmPurge(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-rose-600 text-white rounded-lg hover:bg-rose-700 disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Purge Eligible Expired ({eligibleCount})
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b border-slate-200 uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Backup ID</th>
                <th className="px-4 py-2.5">Dataset</th>
                <th className="px-4 py-2.5">Version</th>
                <th className="px-4 py-2.5">Size</th>
                <th className="px-4 py-2.5">Expires At</th>
                <th className="px-4 py-2.5">Protection / Eligibility</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {retention.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    No backups recorded yet.
                  </td>
                </tr>
              ) : (
                retention.map((item) => (
                  <tr key={item.backup_id}>
                    <td className="px-4 py-2.5 font-mono font-semibold">{item.backup_id}</td>
                    <td className="px-4 py-2.5">{item.dataset}</td>
                    <td className="px-4 py-2.5">v{item.version}</td>
                    <td className="px-4 py-2.5">{formatBytes(item.file_size_bytes)}</td>
                    <td className="px-4 py-2.5">{formatTimestamp(item.retention_expires_at)}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`inline-block px-2 py-0.5 rounded font-medium ${
                          item.eligible_for_deletion
                            ? "bg-rose-50 text-rose-700"
                            : item.is_latest_valid
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-slate-100 text-slate-700"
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
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Monitoring & Audit History</h3>
            <p className="text-xs text-slate-500">
              Structured local audit events (mirrors CloudWatch Logs in AWS deployment).
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-xs">
            {[
              { id: "ALL", label: "All" },
              { id: "BACKUPS", label: "Backups" },
              { id: "RECOVERY", label: "Checksums & Recovery" },
              { id: "ERRORS", label: "Warnings & Errors" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setAuditFilter(tab.id)}
                className={`px-2.5 py-1 rounded-md font-medium ${
                  auditFilter === tab.id
                    ? "bg-indigo-600 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
        <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
          {filteredAudit.map((evt) => (
            <div key={evt.event_id} className="px-5 py-2.5 flex items-start justify-between gap-4 text-xs">
              <div>
                <div className="flex items-center gap-2">
                  <StatusBadge value={evt.severity} />
                  <span className="font-mono font-semibold text-slate-800">{evt.event_type}</span>
                  {evt.dataset && <span className="text-slate-500">• {evt.dataset}</span>}
                </div>
                <p className="mt-1 text-slate-700">{evt.message}</p>
              </div>
              <span className="text-slate-400 whitespace-nowrap">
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
