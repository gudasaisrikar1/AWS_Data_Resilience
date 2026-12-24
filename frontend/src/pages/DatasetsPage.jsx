import React, { useEffect, useState } from "react";
import { Plus, Play, Sliders, Sparkles, Eye } from "lucide-react";
import { api, formatTimestamp } from "../services/api";
import StatusBadge from "../components/StatusBadge";
import RecordTable from "../components/RecordTable";
import InfoTooltip from "../components/InfoTooltip";

const FREQ_LABELS = {
  manual: "Manual Only",
  hourly: "Every Hour",
  every_6_hours: "Every 6 Hours",
  daily: "Once a Day",
  weekly: "Once a Week",
};

export default function DatasetsPage({ onBackupCreated }) {
  const [datasets, setDatasets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState("");
  const [message, setMessage] = useState(null);

  const [showAdd, setShowAdd] = useState(false);
  const [newForm, setNewForm] = useState({
    dataset_name: "",
    description: "",
    classification: "High",
    backup_frequency: "daily",
    retention_days: 30,
    seed_count: 10,
  });

  const [editing, setEditing] = useState(null);
  const [policyForm, setPolicyForm] = useState({});
  const [preview, setPreview] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      setDatasets(await api.listDatasets());
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    setMessage(null);
    try {
      await api.createDataset({
        ...newForm,
        retention_days: Number(newForm.retention_days),
        seed_count: Number(newForm.seed_count),
      });
      setShowAdd(false);
      setNewForm({
        dataset_name: "",
        description: "",
        classification: "High",
        backup_frequency: "daily",
        retention_days: 30,
        seed_count: 10,
      });
      setMessage({ type: "success", text: "Dataset registered and ready for backup." });
      await load();
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    }
  };

  const openPolicy = (ds) => {
    setEditing(ds);
    setPolicyForm({
      description: ds.description || "",
      classification: ds.classification,
      backup_frequency: ds.backup_frequency,
      retention_days: ds.retention_days,
    });
  };

  const handleUpdatePolicy = async (e) => {
    e.preventDefault();
    try {
      await api.updateDatasetPolicy(editing.dataset_name, {
        ...policyForm,
        retention_days: Number(policyForm.retention_days),
      });
      setEditing(null);
      setMessage({ type: "success", text: `Updated policy for '${editing.dataset_name}'.` });
      await load();
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    }
  };

  const handleQuickBackup = async (name) => {
    setBusyKey(`backup:${name}`);
    setMessage(null);
    try {
      const bkp = await api.createBackup(name);
      setMessage({
        type: bkp.status === "FAILED" ? "error" : "success",
        text: `Created snapshot ${bkp.backup_id} (v${bkp.version}, ${bkp.record_count} records) for '${name}'.`,
      });
      await load();
      if (onBackupCreated) onBackupCreated();
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    } finally {
      setBusyKey("");
    }
  };

  const handleSeed = async (name) => {
    setBusyKey(`seed:${name}`);
    setMessage(null);
    try {
      const res = await api.seedDataset(name, 5);
      setMessage({
        type: "success",
        text: `Added ${res.inserted} synthetic records to '${name}' (total ${res.total_records}).`,
      });
      await load();
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    } finally {
      setBusyKey("");
    }
  };

  const handleViewRecords = async (name) => {
    try {
      setPreview(await api.getDatasetDetails(name, 50));
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Datasets</p>
          <h2 className="page-title mt-2">Dataset Management</h2>
          <p className="page-sub">
            Business collections protected by this platform. Set how critical each dataset is, how
            often it is backed up, and how long copies are retained.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className="btn btn-primary"
        >
          <Plus className="h-4 w-4" />
          Add Dataset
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

      {showAdd && (
        <form
          onSubmit={handleCreate}
          className="card grid grid-cols-1 gap-4 p-5 sm:p-6 md:grid-cols-3"
        >
          <div>
            <label className="field-label">
              Dataset Name (e.g. orders, transactions)
            </label>
            <input
              required
              value={newForm.dataset_name}
              onChange={(e) => setNewForm({ ...newForm, dataset_name: e.target.value })}
              placeholder="orders"
              className="input"
            />
          </div>
          <div>
            <label className="field-label">Business Criticality</label>
            <select
              value={newForm.classification}
              onChange={(e) => setNewForm({ ...newForm, classification: e.target.value })}
              className="input"
            >
              <option value="Critical">Critical (Highest priority)</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>
          <div>
            <label className="field-label">Backup Schedule</label>
            <select
              value={newForm.backup_frequency}
              onChange={(e) => setNewForm({ ...newForm, backup_frequency: e.target.value })}
              className="input"
            >
              <option value="hourly">Every Hour</option>
              <option value="every_6_hours">Every 6 Hours</option>
              <option value="daily">Once a Day</option>
              <option value="weekly">Once a Week</option>
              <option value="manual">Manual Only</option>
            </select>
          </div>
          <div>
            <label className="field-label">
              Retention Period (Days to keep backups)
            </label>
            <input
              type="number"
              min="1"
              max="3650"
              value={newForm.retention_days}
              onChange={(e) => setNewForm({ ...newForm, retention_days: e.target.value })}
              className="input"
            />
          </div>
          <div>
            <label className="field-label">Generate Sample Records</label>
            <input
              type="number"
              min="0"
              max="5000"
              value={newForm.seed_count}
              onChange={(e) => setNewForm({ ...newForm, seed_count: e.target.value })}
              className="input"
            />
          </div>
          <div>
            <label className="field-label">Description</label>
            <input
              value={newForm.description}
              onChange={(e) => setNewForm({ ...newForm, description: e.target.value })}
              placeholder="Customer purchase orders"
              className="input"
            />
          </div>
          <div className="flex justify-end gap-2.5 md:col-span-3">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Create Dataset
            </button>
          </div>
        </form>
      )}

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Dataset Name</th>
                <th>
                  <span className="inline-flex items-center">
                    Classification
                    <InfoTooltip text="Indicates business impact if this dataset is lost or corrupted." />
                  </span>
                </th>
                <th>Record Count</th>
                <th>Backup Frequency</th>
                <th>Retention Period</th>
                <th>Last Backup</th>
                <th>Status</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-muted">
                    Loading datasets...
                  </td>
                </tr>
              ) : datasets.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-muted">
                    No datasets registered yet. Click &ldquo;Add Dataset&rdquo; to begin.
                  </td>
                </tr>
              ) : (
                datasets.map((ds) => (
                  <tr key={ds.dataset_name}>
                    <td>
                      <div className="font-medium text-fg">{ds.dataset_name}</div>
                      {ds.description && (
                        <div className="mt-0.5 text-[11.5px] text-muted">{ds.description}</div>
                      )}
                    </td>
                    <td>
                      <StatusBadge value={ds.classification} />
                    </td>
                    <td className="font-mono text-[12px]">{ds.record_count}</td>
                    <td className="text-fg/85">
                      {FREQ_LABELS[ds.backup_frequency] || ds.backup_frequency}
                    </td>
                    <td className="text-fg/85">{ds.retention_days} days</td>
                    <td className="text-[11.5px] text-muted">
                      {formatTimestamp(ds.last_backup_at)}
                    </td>
                    <td>
                      <StatusBadge value={ds.last_backup_status} />
                    </td>
                    <td>
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={busyKey === `backup:${ds.dataset_name}`}
                          onClick={() => handleQuickBackup(ds.dataset_name)}
                          className="btn btn-accent btn-sm"
                        >
                          <Play className="h-3.5 w-3.5" />
                          {busyKey === `backup:${ds.dataset_name}` ? "Saving..." : "Backup"}
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `seed:${ds.dataset_name}`}
                          onClick={() => handleSeed(ds.dataset_name)}
                          className="btn btn-secondary btn-sm"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          +5 Rows
                        </button>
                        <button
                          type="button"
                          onClick={() => handleViewRecords(ds.dataset_name)}
                          className="btn btn-ghost btn-sm"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Rows
                        </button>
                        <button
                          type="button"
                          onClick={() => openPolicy(ds)}
                          className="btn btn-ghost btn-sm"
                        >
                          <Sliders className="h-3.5 w-3.5" />
                          Rules
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form onSubmit={handleUpdatePolicy} className="card w-full max-w-md space-y-4 p-6">
            <h3 className="text-[16px] font-semibold tracking-[-0.01em] text-fg">
              Edit Backup Policy:{" "}
              <span className="font-mono text-accent-2">{editing.dataset_name}</span>
            </h3>
            <div>
              <label className="field-label">Classification</label>
              <select
                value={policyForm.classification}
                onChange={(e) => setPolicyForm({ ...policyForm, classification: e.target.value })}
                className="input"
              >
                <option value="Critical">Critical</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </div>
            <div>
              <label className="field-label">Backup Frequency</label>
              <select
                value={policyForm.backup_frequency}
                onChange={(e) =>
                  setPolicyForm({ ...policyForm, backup_frequency: e.target.value })
                }
                className="input"
              >
                <option value="hourly">Every Hour</option>
                <option value="every_6_hours">Every 6 Hours</option>
                <option value="daily">Once a Day</option>
                <option value="weekly">Once a Week</option>
                <option value="manual">Manual Only</option>
              </select>
            </div>
            <div>
              <label className="field-label">Retention Period (Days)</label>
              <input
                type="number"
                min="1"
                max="3650"
                value={policyForm.retention_days}
                onChange={(e) => setPolicyForm({ ...policyForm, retention_days: e.target.value })}
                className="input"
              />
            </div>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="btn btn-secondary"
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                Save Policy
              </button>
            </div>
          </form>
        </div>
      )}

      {preview && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="card flex max-h-[88vh] w-full max-w-4xl flex-col space-y-4 p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold tracking-[-0.01em] text-fg">
                  Live Production Records:{" "}
                  <span className="font-mono text-accent-2">
                    {preview.metadata.dataset_name}
                  </span>
                </h3>
                <p className="mt-1 text-[12px] text-muted">
                  Total stored records: {preview.metadata.record_count} (read-only view)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="btn btn-secondary btn-sm"
              >
                Close
              </button>
            </div>
            <RecordTable
              records={preview.records}
              emptyText="This dataset currently has 0 records."
            />
          </div>
        </div>
      )}
    </div>
  );
}
