import React, { useEffect, useState } from "react";
import { Archive, ShieldAlert, Eye, RotateCcw, Bug } from "lucide-react";
import { api, formatBytes, formatTimestamp } from "../services/api";
import StatusBadge from "../components/StatusBadge";
import InfoTooltip from "../components/InfoTooltip";
import RecordTable from "../components/RecordTable";
import ConfirmModal from "../components/ConfirmModal";

export default function BackupsPage({ onStartRestore, appMode = "LOCAL" }) {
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
      const bkp = await api.createBackup(createTarget);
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
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Backups</p>
          <h2 className="page-title mt-2">Backup Management</h2>
          <p className="page-sub">
            Every backup creates an immutable numbered snapshot (v1, v2...) sealed with a SHA-256
            fingerprint. Older backups are never overwritten.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={createTarget}
            onChange={(e) => setCreateTarget(e.target.value)}
            className="input input-sm w-auto"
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
            className="btn btn-primary"
          >
            <Archive className="h-4 w-4" />
            {busyId === "create" ? "Creating Backup..." : "Create Backup"}
          </button>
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

      <div className="flex flex-wrap items-center gap-3">
        <label className="text-[11px] font-medium uppercase tracking-[0.1em] text-faint">
          Filter by Dataset:
        </label>
        <select
          value={selectedDataset}
          onChange={(e) => setSelectedDataset(e.target.value)}
          className="input input-sm w-auto"
        >
          <option value="">All Datasets</option>
          {datasets.map((d) => (
            <option key={d.dataset_name} value={d.dataset_name}>
              {d.dataset_name}
            </option>
          ))}
        </select>
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Backup ID</th>
                <th>Dataset</th>
                <th>
                  <span className="inline-flex items-center">
                    Version
                    <InfoTooltip text="Backup version: Each backup creates a new numbered snapshot without overwriting older copies." />
                  </span>
                </th>
                <th>Created Date</th>
                <th>File Size</th>
                <th>
                  <span className="inline-flex items-center">
                    Checksum
                    <InfoTooltip text="Checksum: A SHA-256 fingerprint used to detect accidental file modification or corruption." />
                  </span>
                </th>
                <th>Backup Status</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-muted">
                    Loading backup history...
                  </td>
                </tr>
              ) : backups.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-muted">
                    No backups found. Click &ldquo;Create Backup&rdquo; above to generate a
                    snapshot.
                  </td>
                </tr>
              ) : (
                backups.map((b) => (
                  <tr key={b.backup_id}>
                    <td className="font-mono text-[12px] font-medium text-fg">{b.backup_id}</td>
                    <td className="font-medium text-fg/90">{b.dataset}</td>
                    <td className="font-mono text-[12px]">v{b.version}</td>
                    <td className="text-[11.5px] text-muted">
                      {formatTimestamp(b.created_at)}
                    </td>
                    <td className="text-fg/85">{formatBytes(b.file_size_bytes)}</td>
                    <td>
                      <StatusBadge value={b.checksum_status} />
                    </td>
                    <td>
                      <StatusBadge value={b.status} />
                    </td>
                    <td>
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleViewDetails(b.backup_id)}
                          className="btn btn-secondary btn-sm"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Details
                        </button>
                        <button
                          type="button"
                          disabled={busyId === b.backup_id}
                          onClick={() => handleVerify(b.backup_id)}
                          className="btn btn-warn btn-sm"
                        >
                          <ShieldAlert className="h-3.5 w-3.5" />
                          Verify
                        </button>
                        <button
                          type="button"
                          onClick={() => onStartRestore(b)}
                          className="btn btn-accent btn-sm"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Restore
                        </button>
                        {appMode === "LOCAL" && b.status !== "FAILED" && (
                          <button
                            type="button"
                            onClick={() => setTamperTarget(b.backup_id)}
                            title="Local Sandbox: Simulate 1-byte file corruption to test SHA-256 detection"
                            className="btn btn-danger btn-sm"
                            aria-label="Simulate backup file corruption"
                          >
                            <Bug className="h-3.5 w-3.5" />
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
      </div>

      {detail && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="card flex max-h-[88vh] w-full max-w-4xl flex-col space-y-4 p-6">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-[16px] font-semibold tracking-[-0.01em] text-fg">
                Snapshot Details:{" "}
                <span className="font-mono text-accent-2">{detail.metadata.backup_id}</span>
              </h3>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="btn btn-secondary btn-sm"
              >
                Close
              </button>
            </div>
            <div className="tile grid grid-cols-1 gap-3 p-4 text-[12px] sm:grid-cols-2 md:grid-cols-4">
              <div>
                <span className="text-faint">Dataset:</span>{" "}
                <span className="font-medium text-fg">{detail.metadata.dataset}</span>
              </div>
              <div>
                <span className="text-faint">Version:</span>{" "}
                <span className="text-fg/90">v{detail.metadata.version}</span>
              </div>
              <div>
                <span className="text-faint">Records:</span>{" "}
                <span className="text-fg/90">{detail.metadata.record_count}</span>
              </div>
              <div>
                <span className="text-faint">Retention Expires:</span>{" "}
                <span className="text-fg/90">
                  {formatTimestamp(detail.metadata.retention_expires_at)}
                </span>
              </div>
              <div className="sm:col-span-2 md:col-span-4">
                <span className="text-faint">SHA-256 Checksum:</span>{" "}
                <span className="break-all font-mono text-[11.5px] text-fg/85">
                  {detail.metadata.checksum || "—"}
                </span>
              </div>
              <div className="sm:col-span-2 md:col-span-4">
                <span className="text-faint">Storage Location:</span>{" "}
                <span className="break-all font-mono text-[11.5px] text-fg/85">
                  {detail.metadata.storage_location || "—"}
                </span>
              </div>
            </div>
            {detail.file_error && (
              <div className="rounded-[12px] border border-accent-3/30 bg-accent-3/10 px-4 py-3 text-[12px] text-accent-3">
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
