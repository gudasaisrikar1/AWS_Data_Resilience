const API_BASE = "/api";

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = await response.json();
      if (data?.detail) {
        message = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
      }
    } catch {
      // keep default status error
    }
    throw new Error(message);
  }

  return response.json();
}

export const api = {
  getHealth: () => request("/health"),
  getOverview: () => request("/overview"),
  getConfig: () => request("/config"),

  listDatasets: () => request("/datasets"),
  createDataset: (payload) =>
    request("/datasets", { method: "POST", body: JSON.stringify(payload) }),
  getDatasetDetails: (name, limit = 50) =>
    request(`/datasets/${encodeURIComponent(name)}?limit=${limit}`),
  updateDatasetPolicy: (name, payload) =>
    request(`/datasets/${encodeURIComponent(name)}/policy`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  seedDataset: (name, count) =>
    request(`/datasets/${encodeURIComponent(name)}/seed`, {
      method: "POST",
      body: JSON.stringify({ count }),
    }),

  listBackups: (dataset = "") =>
    request(dataset ? `/backups?dataset=${encodeURIComponent(dataset)}` : "/backups"),
  createBackup: (datasetName) =>
    request("/backups", {
      method: "POST",
      body: JSON.stringify({ dataset_name: datasetName }),
    }),
  getBackupDetails: (backupId) =>
    request(`/backups/${encodeURIComponent(backupId)}`),
  verifyBackupChecksum: (backupId) =>
    request(`/backups/${encodeURIComponent(backupId)}/verify`, { method: "POST" }),

  verifyRecoveryChecksum: (backupId) =>
    request("/recovery/verify-checksum", {
      method: "POST",
      body: JSON.stringify({ backup_id: backupId }),
    }),
  restoreBackup: (backupId) =>
    request("/recovery/restore", {
      method: "POST",
      body: JSON.stringify({ backup_id: backupId }),
    }),
  validateRecovery: (backupId) =>
    request("/recovery/validate", {
      method: "POST",
      body: JSON.stringify({ backup_id: backupId }),
    }),
  runFullRecovery: (backupId) =>
    request("/recovery/run", {
      method: "POST",
      body: JSON.stringify({ backup_id: backupId }),
    }),
  inspectTestTable: (datasetName, limit = 30) =>
    request(`/recovery/test-table/${encodeURIComponent(datasetName)}?limit=${limit}`),

  sandboxCorruptBackup: (backupId) =>
    request("/sandbox/corrupt-backup", {
      method: "POST",
      body: JSON.stringify({ backup_id: backupId }),
    }),
  sandboxDriftTestTable: (datasetName, mode = "modify_one") =>
    request("/sandbox/drift-test-table", {
      method: "POST",
      body: JSON.stringify({ dataset_name: datasetName, mode }),
    }),

  listReports: (dataset = "") =>
    request(dataset ? `/reports?dataset=${encodeURIComponent(dataset)}` : "/reports"),
  getReport: (reportId) => request(`/reports/${encodeURIComponent(reportId)}`),
  getExportAllUrl: (format) => `${API_BASE}/reports/export?format=${format}`,
  getExportSingleUrl: (reportId, format) =>
    `${API_BASE}/reports/${encodeURIComponent(reportId)}/export?format=${format}`,

  getScheduler: () => request("/scheduler"),
  configureScheduler: (payload) =>
    request("/scheduler", { method: "PUT", body: JSON.stringify(payload) }),
  runSchedulerNow: (force = false) =>
    request(`/scheduler/run-now?force=${force}`, { method: "POST" }),

  getRetention: () => request("/retention"),
  purgeRetention: (payload) =>
    request("/retention/purge", { method: "POST", body: JSON.stringify(payload) }),

  listAudit: (limit = 100) => request(`/audit?limit=${limit}`),
};

export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatTimestamp(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}
