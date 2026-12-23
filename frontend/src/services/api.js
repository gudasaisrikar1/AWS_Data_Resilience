const API_BASE = "/api";
const TOKEN_STORAGE_KEY = "resilience_api_token";

export function getStoredApiToken() {
  try {
    return sessionStorage.getItem(TOKEN_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function setStoredApiToken(token) {
  try {
    if (token) {
      sessionStorage.setItem(TOKEN_STORAGE_KEY, token.trim());
    } else {
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function buildAuthHeaders(extra = {}) {
  const token = getStoredApiToken();
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: buildAuthHeaders({
      "Content-Type": "application/json",
      ...(options.headers || {}),
    }),
  });

  if (response.status === 401) {
    window.dispatchEvent(new CustomEvent("resilience-auth-required"));
    throw new Error("API authentication required. Enter your API_AUTH_TOKEN.");
  }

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

export async function downloadWithAuth(path, fallbackFilename) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: buildAuthHeaders(),
  });
  if (response.status === 401) {
    window.dispatchEvent(new CustomEvent("resilience-auth-required"));
    throw new Error("API authentication required.");
  }
  if (!response.ok) {
    throw new Error(`Download failed (${response.status})`);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fallbackFilename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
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

  demoLoadHardcoded: (datasetName = "customers") =>
    request("/demo/load-hardcoded", {
      method: "POST",
      body: JSON.stringify({ dataset_name: datasetName }),
    }),
  demoSimulateDisaster: (datasetName = "customers", mode = "delete_rows", count = 5) =>
    request("/demo/disaster", {
      method: "POST",
      body: JSON.stringify({ dataset_name: datasetName, mode, count }),
    }),
  demoCompareLive: (backupId) =>
    request("/demo/compare-live", {
      method: "POST",
      body: JSON.stringify({ backup_id: backupId }),
    }),
  demoCorruptBackup: (backupId) =>
    request("/demo/corrupt-backup", {
      method: "POST",
      body: JSON.stringify({ backup_id: backupId }),
    }),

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
  downloadAllReports: (format) =>
    downloadWithAuth(`/reports/export?format=${format}`, `recovery_reports.${format}`),
  downloadSingleReport: (reportId, format) =>
    downloadWithAuth(
      `/reports/${encodeURIComponent(reportId)}/export?format=${format}`,
      `${reportId}.${format}`
    ),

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
