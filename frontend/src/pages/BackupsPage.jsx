import React, { useEffect, useState } from "react";
import { Archive, ShieldAlert, Eye, RotateCcw, Bug } from "lucide-react";
import { api, formatBytes, formatTimestamp } from "../services/api";
import { useToast } from "../components/Toast";
import StatusBadge from "../components/StatusBadge";
import InfoTooltip from "../components/InfoTooltip";
import RecordTable from "../components/RecordTable";
import ConfirmModal from "../components/ConfirmModal";

export default function BackupsPage({ onStartRestore, appMode = "LOCAL" }) {
  const toast = useToast();
  const [backups, setBackups] = useState([]);
  const [datasets, setDatasets] = useState([]);
  const [selectedDataset, setSelectedDataset] = useState("");
  const [createTarget, setCreateTarget] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [banner, setBanner] = useState(null);
  const [detail, setDetail] = useState(null);
  const [tamperTarget, setTamperTarget] = useState(null);

  const load = async (filterDataset = selectedDataset) => {
    setLoading(true);
    try {
      const [dsList, bkpList] = await Promise.all([
        api.listDatasets(),
        api.listBackups(filterDataset),
      ]);
      setDatasets(dsList);
      setBackups(bkpList);
      if (!createTarget && dsList.length > 0) {
        setCreateTarget(dsList[0].dataset_name);
      }
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(selectedDataset);
  }, [selectedDataset]);

  const handleCreateBackup = async () => {
    if (!createTarget) return;
    setBusyId("create");
    setBanner(null);
    try {
      const bkp = await toast.track(`Saving a backup of ${createTarget}...`, () => api.createBackup(createTarget), {
        success: (b) => (b.status === "FAILED" ? "Backup failed, see details" : `Backup ${b.backup_id} saved`),
      });
      setBanner({
        type: bkp.status === "FAILED" ? "error" : "success",
        text:
          bkp.status === "FAILED"
            ? `Backup ${bkp.backup_id} failed: ${bkp.error_message}`
            : `Backup ${bkp.backup_id} (v${bkp.version}) saved for '${bkp.dataset}' (${bkp.record_count} records, SHA-256 fingerprint sealed).`,
      });
      await load();
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusyId("");
    }
  };

  const handleVerify = async (backupId) => {
    setBusyId(backupId);
    setBanner(null);
    try {
      const res = await api.verifyBackupChecksum(backupId);
      setBanner({
        type: res.status === "PASS" ? "success" : "error",
        text: `Integrity Check [${res.status}] for ${res.backup_id}: ${res.details}`,
      });
      await load();
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusyId("");
    }
  };

  const handleSimulateTamper = async () => {
    const bid = tamperTarget;
    setTamperTarget(null);
    if (!bid) return;
    try {
      const res = await api.sandboxCorruptBackup(bid);
      setBanner({ type: "error", text: res.message });
      await load();
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    }
  };

  const handleViewDetails = async (backupId) => {
    try {
      setDetail(await api.getBackupDetails(backupId));
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Backup Management</h2>
          <p className="text-sm text-slate-600">
            Every backup creates an immutable numbered snapshot (v1, v2...) sealed with a SHA-256
            fingerprint. Older backups are never overwritten.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={createTarget}
            onChange={(e) => setCreateTarget(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            {datasets.map((d) => (
              <option key={d.dataset_name} value={d.dataset_name}>
                {d.dataset_name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleCreateBackup}
            disabled={!createTarget || busyId === "create"}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 shadow-sm"
          >
            <Archive className="w-4 h-4" />
            {busyId === "create" ? "Creating Backup..." : "Create Backup"}
          </button>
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

      <div className="flex items-center gap-3">
        <label className="text-xs font-semibold text-slate-600 uppercase">
          Filter by Dataset:
        </label>
        <select
          value={selectedDataset}
          onChange={(e) => setSelectedDataset(e.target.value)}
          className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="">All Datasets</option>
          {datasets.map((d) => (
            <option key={d.dataset_name} value={d.dataset_name}>
              {d.dataset_name}
            </option>
          ))}
        </select>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Backup ID</th>
              <th className="px-4 py-3">Dataset</th>
              <th className="px-4 py-3">
                <span className="inline-flex items-center">
                  Version
                  <InfoTooltip text="Backup version: Each backup creates a new numbered snapshot without overwriting older copies." />
                </span>
              </th>
              <th className="px-4 py-3">Created Date</th>
              <th className="px-4 py-3">File Size</th>
              <th className="px-4 py-3">
                <span className="inline-flex items-center">
                  Tamper Seal
                  <InfoTooltip text="Tamper Seal (SHA-256): a digital fingerprint taken when the backup was saved. If the file changes by even one byte, the seal no longer matches." />
                </span>
              </th>
              <th className="px-4 py-3">Backup Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                  Loading backup history...
                </td>
              </tr>
            ) : backups.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                  <div>No backups yet. A backup is a sealed, numbered copy of a dataset.</div>
                  <button type="button" disabled={!createTarget || Boolean(busyId)} onClick={handleCreateBackup} className="mt-3 px-3.5 py-1.5 text-xs font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50">
                    {createTarget ? `Back up ${createTarget} now` : "Pick a dataset above to back it up"}
                  </button>
                </td>
              </tr>
            ) : (
              backups.map((b) => (
                <tr key={b.backup_id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">
                    {b.backup_id}
                  </td>
                  <td className="px-4 py-3 font-medium">{b.dataset}</td>
                  <td className="px-4 py-3 font-mono">v{b.version}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {formatTimestamp(b.created_at)}
                  </td>
                  <td className="px-4 py-3">{formatBytes(b.file_size_bytes)}</td>
                  <td className="px-4 py-3">
                    <StatusBadge value={b.checksum_status} />
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge value={b.status} />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleViewDetails(b.backup_id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 text-slate-700 rounded-md hover:bg-slate-200"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Details
                      </button>
                      <button
                        type="button"
                        disabled={busyId === b.backup_id}
                        onClick={() => handleVerify(b.backup_id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-amber-50 text-amber-800 rounded-md hover:bg-amber-100 disabled:opacity-50"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        Verify
                      </button>
                      <button
                        type="button"
                        onClick={() => onStartRestore(b)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-indigo-50 text-indigo-700 rounded-md hover:bg-indigo-100"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Restore
                      </button>
                      {appMode === "LOCAL" && b.status !== "FAILED" && (
                        <button
                          type="button"
                          onClick={() => setTamperTarget(b.backup_id)}
                          title="Local Sandbox: Simulate 1-byte file corruption to test SHA-256 detection"
                          className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-md"
                        >
                          <Bug className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-4xl w-full p-6 space-y-4 max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Snapshot Details: <span className="font-mono">{detail.metadata.backup_id}</span>
              </h3>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="px-3 py-1.5 text-xs font-medium bg-slate-100 rounded-lg text-slate-700 hover:bg-slate-200"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs bg-slate-50 p-4 rounded-lg border border-slate-200">
              <div>
                <span className="text-slate-500">Dataset:</span>{" "}
                <span className="font-semibold">{detail.metadata.dataset}</span>
              </div>
              <div>
                <span className="text-slate-500">Version:</span> v{detail.metadata.version}
              </div>
              <div>
                <span className="text-slate-500">Records:</span> {detail.metadata.record_count}
              </div>
              <div>
                <span className="text-slate-500">Retention Expires:</span>{" "}
                {formatTimestamp(detail.metadata.retention_expires_at)}
              </div>
              <div className="col-span-2 md:col-span-4">
                <span className="text-slate-500">Tamper Seal (SHA-256):</span>{" "}
                <span className="font-mono break-all">{detail.metadata.checksum || "—"}</span>
              </div>
              <div className="col-span-2 md:col-span-4">
                <span className="text-slate-500">Storage Location:</span>{" "}
                <span className="font-mono break-all">
                  {detail.metadata.storage_location || "—"}
                </span>
              </div>
            </div>
            {detail.file_error && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {detail.file_error}
              </div>
            )}
            <RecordTable
              records={detail.records_preview}
              emptyText="Snapshot contains 0 records."
            />
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(tamperTarget)}
        title="Simulate Backup File Corruption (Local Drill)"
        message={`This local sandbox test appends 1 byte to snapshot ${tamperTarget} so you can demonstrate SHA-256 corruption detection and see Restore safely refuse to load corrupted data.`}
        confirmLabel="Simulate Corruption"
        onConfirm={handleSimulateTamper}
        onCancel={() => setTamperTarget(null)}
      />
    </div>
  );
}
