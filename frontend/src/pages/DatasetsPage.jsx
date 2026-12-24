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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Dataset Management</h2>
          <p className="text-sm text-slate-600">
            Business data tables protected by this platform. Set how critical each dataset is, how
            often it is backed up, and how long copies are retained.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 shadow-sm"
        >
          <Plus className="w-4 h-4" />
          Add Dataset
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

      {showAdd && (
        <form
          onSubmit={handleCreate}
          className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm grid grid-cols-1 md:grid-cols-3 gap-4"
        >
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Dataset Name (e.g. orders, transactions)
            </label>
            <input
              required
              value={newForm.dataset_name}
              onChange={(e) => setNewForm({ ...newForm, dataset_name: e.target.value })}
              placeholder="orders"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Business Criticality
            </label>
            <select
              value={newForm.classification}
              onChange={(e) => setNewForm({ ...newForm, classification: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            >
              <option value="Critical">Critical (Highest priority)</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Backup Schedule
            </label>
            <select
              value={newForm.backup_frequency}
              onChange={(e) => setNewForm({ ...newForm, backup_frequency: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            >
              <option value="hourly">Every Hour</option>
              <option value="every_6_hours">Every 6 Hours</option>
              <option value="daily">Once a Day</option>
              <option value="weekly">Once a Week</option>
              <option value="manual">Manual Only</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Retention Period (Days to keep backups)
            </label>
            <input
              type="number"
              min="1"
              max="3650"
              value={newForm.retention_days}
              onChange={(e) => setNewForm({ ...newForm, retention_days: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Generate Sample Records
            </label>
            <input
              type="number"
              min="0"
              max="5000"
              value={newForm.seed_count}
              onChange={(e) => setNewForm({ ...newForm, seed_count: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Description
            </label>
            <input
              value={newForm.description}
              onChange={(e) => setNewForm({ ...newForm, description: e.target.value })}
              placeholder="Customer purchase orders"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="md:col-span-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="px-4 py-2 text-sm border border-slate-300 rounded-lg text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
            >
              Create Dataset
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Dataset Name</th>
              <th className="px-4 py-3">
                <span className="inline-flex items-center">
                  Classification
                  <InfoTooltip text="Indicates business impact if this dataset is lost or corrupted." />
                </span>
              </th>
              <th className="px-4 py-3">Record Count</th>
              <th className="px-4 py-3">Backup Frequency</th>
              <th className="px-4 py-3">Retention Period</th>
              <th className="px-4 py-3">Last Backup</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                  Loading datasets...
                </td>
              </tr>
            ) : datasets.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                  <div>No datasets yet. A dataset is a table of business data you want protected.</div>
                  <button type="button" onClick={() => setShowAdd(true)} className="mt-3 px-3.5 py-1.5 text-xs font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50">
                    Add your first dataset
                  </button>
                </td>
              </tr>
            ) : (
              datasets.map((ds) => (
                <tr key={ds.dataset_name} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{ds.dataset_name}</div>
                    {ds.description && (
                      <div className="text-xs text-slate-500">{ds.description}</div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge value={ds.classification} />
                  </td>
                  <td className="px-4 py-3 font-mono">{ds.record_count}</td>
                  <td className="px-4 py-3">
                    {FREQ_LABELS[ds.backup_frequency] || ds.backup_frequency}
                  </td>
                  <td className="px-4 py-3">{ds.retention_days} days</td>
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {formatTimestamp(ds.last_backup_at)}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge value={ds.last_backup_status} />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={busyKey === `backup:${ds.dataset_name}`}
                        onClick={() => handleQuickBackup(ds.dataset_name)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-indigo-50 text-indigo-700 rounded-md hover:bg-indigo-100 disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5" />
                        {busyKey === `backup:${ds.dataset_name}` ? "Saving..." : "Backup"}
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `seed:${ds.dataset_name}`}
                        onClick={() => handleSeed(ds.dataset_name)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 text-slate-700 rounded-md hover:bg-slate-200 disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        +5 Rows
                      </button>
                      <button
                        type="button"
                        onClick={() => handleViewRecords(ds.dataset_name)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Rows
                      </button>
                      <button
                        type="button"
                        onClick={() => openPolicy(ds)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
                      >
                        <Sliders className="w-3.5 h-3.5" />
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

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleUpdatePolicy}
            className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-slate-900">
              Edit Backup Policy: <span className="font-mono">{editing.dataset_name}</span>
            </h3>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Classification
              </label>
              <select
                value={policyForm.classification}
                onChange={(e) => setPolicyForm({ ...policyForm, classification: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              >
                <option value="Critical">Critical</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Backup Frequency
              </label>
              <select
                value={policyForm.backup_frequency}
                onChange={(e) =>
                  setPolicyForm({ ...policyForm, backup_frequency: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              >
                <option value="hourly">Every Hour</option>
                <option value="every_6_hours">Every 6 Hours</option>
                <option value="daily">Once a Day</option>
                <option value="weekly">Once a Week</option>
                <option value="manual">Manual Only</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Retention Period (Days)
              </label>
              <input
                type="number"
                min="1"
                max="3650"
                value={policyForm.retention_days}
                onChange={(e) => setPolicyForm({ ...policyForm, retention_days: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 text-sm border border-slate-300 rounded-lg text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
              >
                Save Policy
              </button>
            </div>
          </form>
        </div>
      )}

      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-4xl w-full p-6 space-y-4 max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Live Production Records:{" "}
                  <span className="font-mono">{preview.metadata.dataset_name}</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Total stored records: {preview.metadata.record_count} (read-only view)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="px-3 py-1.5 text-xs font-medium bg-slate-100 rounded-lg text-slate-700 hover:bg-slate-200"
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
