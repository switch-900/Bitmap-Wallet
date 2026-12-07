import React, { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // In production, we avoid logging sensitive details.
    // Log only the component stack for debugging.
    console.error('ErrorBoundary caught:', error.message, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          padding: 24,
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 16,
          minHeight: '100vh',
          justifyContent: 'center',
        }}>
          <h2 style={{ margin: 0 }}>Something went wrong</h2>
          <p style={{ opacity: 0.7, fontSize: 14, margin: 0, maxWidth: 300 }}>
            An unexpected error occurred. Please try reloading the extension.
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              onClick={() => this.setState({ hasError: false, error: null })}
              style={{ padding: '10px 20px' }}
            >
              Try Again
            </button>
            <button
              className="btn-secondary"
              onClick={() => window.location.reload()}
              style={{ padding: '10px 20px' }}
            >
              Reload
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
