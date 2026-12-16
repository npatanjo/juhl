import { Component, type ReactNode } from "react";
import { LOG_PATH_MAC, logLine } from "../io/log";

/**
 * If the window hits an error while drawing, log it and offer a reload
 * instead of a blank window. Your work is autosaved and comes back.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    logLine("error", `Crash: ${error.name}: ${error.message}\n${error.stack ?? ""}\nIn:${info.componentStack ?? ""}`);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash">
        <h1>Something went wrong</h1>
        <p>Furniture hit an error and stopped drawing. Your design was autosaved and will be offered when it reopens.</p>
        <pre>{this.state.error.message}</pre>
        <p className="muted small">The details are in the log file: {LOG_PATH_MAC}</p>
        <button className="primary" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
