import React, { useEffect, useState } from "react";
import { Download, Eye } from "lucide-react";
import { api, formatTimestamp } from "../services/api";
import StatusBadge from "../components/StatusBadge";
import InfoTooltip from "../components/InfoTooltip";

export default function ReportsPage({ onNavigate }) {
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        setReports(await api.listReports());
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const totalTests = reports.length;
  const passedTests = reports.filter((r) => r.overall_recovery_status === "PASS").length;
  const avgRto =
    totalTests > 0
      ? reports.reduce((acc, r) => acc + (r.total_rto_seconds || 0), 0) / totalTests
      : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Recovery Reports</h2>
          <p className="text-sm text-slate-600">
            Auditable proof of recovery tests, measured recovery speed (RTO), and downloadable JSON/CSV
            reports.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => api.downloadAllReports("json").catch((e) => setError(e.message))}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium bg-white border border-slate-300 rounded-lg hover:bg-slate-50 text-slate-700"
          >
            <Download className="w-4 h-4" />
            Export All JSON
          </button>
          <button
            type="button"
            onClick={() => api.downloadAllReports("csv").catch((e) => setError(e.message))}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
          >
            <Download className="w-4 h-4" />
            Export All CSV
          </button>
        </div>
      </div>

      {/* Real summary metrics */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">Total Recovery Drills</div>
          <div className="mt-1 text-2xl font-bold text-slate-900">{totalTests}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">Verification Pass Rate</div>
          <div className="mt-1 text-2xl font-bold text-slate-900">
            {totalTests > 0 ? `${Math.round((passedTests / totalTests) * 100)}%` : "—"}
          </div>
          <div className="text-xs text-slate-500">
            {passedTests} passed / {totalTests - passedTests} failed
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">
            Average Recovery Speed (RTO)
          </div>
          <div className="mt-1 text-2xl font-bold font-mono text-slate-900">
            {avgRto !== null ? `${avgRto.toFixed(4)}s` : "—"}
          </div>
          <div className="text-xs text-slate-500">Restore + full data validation duration</div>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-700">
          {error}
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Backup ID</th>
              <th className="px-4 py-3">Dataset</th>
              <th className="px-4 py-3">
                <span className="inline-flex items-center">
                  Recovery Speed (RTO)
                  <InfoTooltip text="Recovery Speed (RTO): real seconds from the start of the restore until every row was checked. Shown as restore time / total time." />
                </span>
              </th>
              <th className="px-4 py-3">Validation</th>
              <th className="px-4 py-3">Expected</th>
              <th className="px-4 py-3">Recovered</th>
              <th className="px-4 py-3">Missing</th>
              <th className="px-4 py-3">Mismatched</th>
              <th className="px-4 py-3">Tamper Seal</th>
              <th className="px-4 py-3">Result</th>
              <th className="px-4 py-3 text-right">Download / View</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={11} className="px-4 py-8 text-center text-slate-500">
                  Loading recovery reports...
                </td>
              </tr>
            ) : reports.length === 0 ? (
              <tr>
                <td colSpan={11} className="px-4 py-8 text-center text-slate-500">
                  <div>No recovery reports yet. A report is saved every time a recovery drill runs.</div>
                  {onNavigate && (
                    <button type="button" onClick={() => onNavigate("demo")} className="mt-3 px-3.5 py-1.5 text-xs font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50">
                      Run a 4-click drill in the Demo Lab
                    </button>
                  )}
                </td>
              </tr>
            ) : (
              reports.map((r) => (
                <tr key={r.report_id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-mono text-xs font-semibold">{r.backup_id}</td>
                  <td className="px-4 py-3">{r.dataset}</td>
                  <td className="px-4 py-3 font-mono text-xs">
                    {r.restore_duration_seconds.toFixed(3)}s /{" "}
                    <strong>{r.total_rto_seconds.toFixed(3)}s</strong>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge value={r.validation_status} />
                  </td>
                  <td className="px-4 py-3 font-mono">{r.records_expected}</td>
                  <td className="px-4 py-3 font-mono">{r.records_recovered}</td>
                  <td className="px-4 py-3 font-mono">{r.missing_records}</td>
                  <td className="px-4 py-3 font-mono">{r.mismatched_records}</td>
                  <td className="px-4 py-3">
                    <StatusBadge value={r.checksum_status} />
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge value={r.overall_recovery_status} />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelected(r)}
                        className="p-1.5 rounded bg-slate-100 text-slate-700 hover:bg-slate-200"
                        title="View report JSON"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          api.downloadSingleReport(r.report_id, "json").catch((e) => setError(e.message))
                        }
                        className="px-2 py-1 text-xs font-medium rounded bg-slate-100 text-slate-700 hover:bg-slate-200"
                      >
                        JSON
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          api.downloadSingleReport(r.report_id, "csv").catch((e) => setError(e.message))
                        }
                        className="px-2 py-1 text-xs font-medium rounded bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                      >
                        CSV
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-3xl w-full p-6 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Report {selected.report_id}
                </h3>
                <p className="text-xs text-slate-500">
                  Executed {formatTimestamp(selected.restore_started_at)} •{" "}
                  {selected.estimated_rpo_window}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="px-3 py-1.5 text-xs font-medium bg-slate-100 rounded-lg text-slate-700 hover:bg-slate-200"
              >
                Close
              </button>
            </div>
            <pre className="flex-1 overflow-auto bg-slate-900 text-slate-100 p-4 rounded-lg text-xs font-mono">
              {JSON.stringify(selected, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
