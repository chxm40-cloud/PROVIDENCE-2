import { Component, type ErrorInfo, type ReactNode } from "react";
import { RotateCcw, TriangleAlert } from "lucide-react";

interface Props {
  children: ReactNode;
  /** Where this boundary sits, shown in the message ("this section", "this page"). */
  label?: string;
  compact?: boolean;
  /** Shown instead of the message (e.g. `null` for a background watcher). */
  fallback?: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Catches render errors below it so one broken view shows a message and a retry
 * button instead of unmounting the whole window (which looked like a blank app).
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Providence view crashed:", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    return (
      <div className={`crash ${this.props.compact ? "compact" : ""}`} role="alert">
        <TriangleAlert size={20} strokeWidth={1.6} />
        <div className="crash-text">
          <strong>Something went wrong in {this.props.label ?? "this view"}.</strong>
          <span className="mono muted">{error.message}</span>
        </div>
        <button className="btn ghost small" onClick={() => this.setState({ error: null })}>
          <RotateCcw size={13} /> Try again
        </button>
      </div>
    );
  }
}
