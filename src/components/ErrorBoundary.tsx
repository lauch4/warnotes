import { Component, type ReactNode } from "react";

/** Si un componente revienta, muestra el error en vez de dejar la ventana en blanco. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="welcome">
        <div className="welcome-card">
          <h1>Something broke</h1>
          <pre className="error-stack">{String(this.state.error.stack ?? this.state.error)}</pre>
          <button className="primary" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      </main>
    );
  }
}
