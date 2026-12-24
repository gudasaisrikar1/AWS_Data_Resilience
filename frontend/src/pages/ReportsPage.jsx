import React, { useEffect, useState } from "react";
import { Download, Eye } from "lucide-react";
import { api, formatTimestamp } from "../services/api";
import StatusBadge from "../components/StatusBadge";
import InfoTooltip from "../components/InfoTooltip";

export default function ReportsPage() {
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
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Proof &amp; exports</p>
          <h2 className="page-title mt-2">Recovery Reports</h2>
          <p className="page-sub">
            Auditable proof of recovery tests, measured RTO speed, and downloadable JSON/CSV
            reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => api.downloadAllReports("json").catch((e) => setError(e.message))}
            className="btn btn-secondary"
          >
            <Download className="h-4 w-4" />
            Export All JSON
          </button>
          <button
            type="button"
            onClick={() => api.downloadAllReports("csv").catch((e) => setError(e.message))}
            className="btn btn-primary"
          >
            <Download className="h-4 w-4" />
            Export All CSV
          </button>
        </div>
      </div>

      {/* Real summary metrics */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="card card-hover p-5">
          <div className="text-[11px] font-medium uppercase tracking-[0.1em] text-faint">
            Total Recovery Drills
          </div>
          <div className="mt-2.5 text-[32px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-fg">
            {totalTests}
          </div>
        </div>
        <div className="card card-hover p-5">
          <div className="text-[11px] font-medium uppercase tracking-[0.1em] text-faint">
            Verification Pass Rate
          </div>
          <div className="mt-2.5 text-[32px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-fg">
            {totalTests > 0 ? `${Math.round((passedTests / totalTests) * 100)}%` : "—"}
          </div>
          <div className="mt-2 text-[12px] text-muted">
            {passedTests} passed / {totalTests - passedTests} failed
          </div>
        </div>
        <div className="card card-hover p-5">
          <div className="text-[11px] font-medium uppercase tracking-[0.1em] text-faint">
            Average Measured RTO
          </div>
          <div className="mt-2.5 text-[32px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-fg">
            {avgRto !== null ? `${avgRto.toFixed(4)}s` : "—"}
          </div>
          <div className="mt-2 text-[12px] text-muted">
            Restore + full data validation duration
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-[14px] border border-accent-3/30 bg-accent-3/10 px-4 py-3 text-[13px] text-accent-3">
          {error}
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Backup ID</th>
                <th>Dataset</th>
                <th>
                  <span className="inline-flex items-center">
                    Restore / Total RTO
                    <InfoTooltip text="RTO: Total elapsed seconds from restore start until record-level validation completed." />
                  </span>
                </th>
                <th>Validation</th>
                <th>Expected</th>
                <th>Recovered</th>
                <th>Missing</th>
                <th>Mismatched</th>
                <th>Checksum</th>
                <th>Result</th>
                <th className="text-right">Download / View</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={11} className="px-4 py-10 text-center text-muted">
                    Loading recovery reports...
                  </td>
                </tr>
              ) : reports.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-10 text-center text-muted">
                    No recovery reports yet. Run a test in Recovery Center to generate one.
                  </td>
                </tr>
              ) : (
                reports.map((r) => (
                  <tr key={r.report_id}>
                    <td className="font-mono text-[12px] font-medium text-fg">{r.backup_id}</td>
                    <td>{r.dataset}</td>
                    <td className="font-mono text-[12px]">
                      {r.restore_duration_seconds.toFixed(3)}s /{" "}
                      <strong className="font-semibold text-fg">
                        {r.total_rto_seconds.toFixed(3)}s
                      </strong>
                    </td>
                    <td>
                      <StatusBadge value={r.validation_status} />
                    </td>
                    <td className="font-mono text-[12px]">{r.records_expected}</td>
                    <td className="font-mono text-[12px]">{r.records_recovered}</td>
                    <td className="font-mono text-[12px]">{r.missing_records}</td>
                    <td className="font-mono text-[12px]">{r.mismatched_records}</td>
                    <td>
                      <StatusBadge value={r.checksum_status} />
                    </td>
                    <td>
                      <StatusBadge value={r.overall_recovery_status} />
                    </td>
                    <td>
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelected(r)}
                          className="btn btn-secondary btn-sm"
                          title="View report JSON"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            api
                              .downloadSingleReport(r.report_id, "json")
                              .catch((e) => setError(e.message))
                          }
                          className="btn btn-secondary btn-sm"
                        >
                          JSON
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            api
                              .downloadSingleReport(r.report_id, "csv")
                              .catch((e) => setError(e.message))
                          }
                          className="btn btn-accent btn-sm"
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
      </div>

      {selected && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="card flex max-h-[85vh] w-full max-w-3xl flex-col space-y-4 p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold tracking-[-0.01em] text-fg">
                  Report {selected.report_id}
                </h3>
                <p className="mt-1 text-[12px] text-muted">
                  Executed {formatTimestamp(selected.restore_started_at)} •{" "}
                  {selected.estimated_rpo_window}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="btn btn-secondary btn-sm"
              >
                Close
              </button>
            </div>
            <pre className="flex-1 overflow-auto rounded-[14px] border border-line bg-bg p-4 text-[11.5px] font-mono text-fg/85">
              {JSON.stringify(selected, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
