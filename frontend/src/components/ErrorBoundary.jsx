import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="p-6 bg-white rounded-xl border border-rose-200 shadow-sm space-y-3">
          <div className="flex items-center gap-2.5 text-rose-700 font-semibold">
            <AlertTriangle className="w-5 h-5" />
            <span>Something went wrong rendering this view</span>
          </div>
          <pre className="p-3 rounded-lg bg-rose-50 text-xs font-mono text-rose-900 overflow-auto">
            {this.state.error?.message || String(this.state.error)}
          </pre>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Retry View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
