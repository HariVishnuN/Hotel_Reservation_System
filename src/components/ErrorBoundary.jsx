import { Component } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { deriveBoundaryErrorState } from '../utils/formatting.js';

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return deriveBoundaryErrorState(error);
  }

  componentDidCatch() {
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <div className="container" style={{ padding: '64px 20px' }}>
        <div
          className="card glass-panel empty-state"
          role="alert"
          style={{
            maxWidth: '520px',
            margin: '0 auto',
            padding: '42px 28px',
            background: 'linear-gradient(135deg, #ffffff 0%, #fff1f2 100%)'
          }}
        >
          <AlertTriangle size={40} color="#e11d48" />
          <h2 style={{ marginTop: '12px' }}>Something went wrong</h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', marginTop: '6px' }}>
            {this.state.message}
          </p>
          <div style={{ display: 'flex', gap: '10px', marginTop: '16px', flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
            >
              <RotateCcw size={14} />
              <span>Reload Workspace</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => this.setState({ hasError: false, message: '' })}
            >
              Try Recovering View
            </button>
          </div>
        </div>
      </div>
    );
  }
}
