import { Component, type CSSProperties, type ReactNode } from 'react';

const DEMO_STORAGE_KEY = 'curbside:demo:v1';
const navy = '#172b3a';
const cream = '#fbf7ed';

function readDemoBackup(): string | null {
  try { return typeof window === 'undefined' ? null : window.localStorage.getItem(DEMO_STORAGE_KEY); }
  catch { return null; }
}

interface Props { children: ReactNode }
interface State { failed: boolean; hasDemoBackup: boolean; status: string }

const buttonStyle: CSSProperties = {
  minHeight: 44, padding: '11px 17px', borderRadius: 10, border: '1px solid #172b3a',
  background: navy, color: '#ffffff', font: 'inherit', fontWeight: 650, cursor: 'pointer'
};
const secondaryStyle: CSSProperties = { ...buttonStyle, background: '#ffffff', color: navy };

/** Last-resort recovery. Cloud account records are never cached or read here. */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, hasDemoBackup: false, status: '' };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch(): void {
    // A constant diagnostic code only: no exception text, component stack, or user data.
    console.error('CURBSIDE_RENDER_ERROR');
    this.setState({ hasDemoBackup: readDemoBackup() !== null });
  }

  private reload = (): void => { window.location.reload(); };

  private downloadDemo = (): void => {
    const backup = readDemoBackup();
    if (backup === null) {
      this.setState({ hasDemoBackup: false, status: 'No locally saved demo backup is available in this browser.' });
      return;
    }
    try {
      const blob = new Blob([backup], { type: 'application/json;charset=utf-8' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'curbside-demo-backup-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
      this.setState({ status: 'Demo backup download started. This file contains only the locally saved demo state.' });
    } catch {
      this.setState({ status: 'The demo backup could not be downloaded. Keep this browser tab open and try again.' });
    }
  };

  private restoreDemo = (): void => {
    const confirmed = window.confirm(
      'Restore the sample demo? This removes the demo data saved in this browser. Download a demo backup first if you want to keep your demo edits. Cloud account records are kept on the server.'
    );
    if (!confirmed) return;
    try {
      window.localStorage.removeItem(DEMO_STORAGE_KEY);
      window.location.reload();
    } catch {
      this.setState({ status: 'This browser blocked access to demo storage. Try reloading, or allow site storage in your browser settings.' });
    }
  };

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <main style={{ minHeight: '100dvh', boxSizing: 'border-box', padding: 'clamp(20px, 6vw, 72px)', background: cream, color: navy, fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', display: 'grid', placeItems: 'center' }}>
        <section aria-labelledby="curbside-recovery-title" style={{ width: '100%', maxWidth: 650, boxSizing: 'border-box', padding: 'clamp(24px, 5vw, 44px)', borderRadius: 20, border: '1px solid #d5d7cc', background: '#fffef9', boxShadow: '0 16px 44px #172b3a0a' }}>
          <p style={{ margin: '0 0 20px', fontWeight: 750, letterSpacing: '0.06em', fontSize: 13 }}>CURBSIDE</p>
          <h1 id="curbside-recovery-title" style={{ margin: '0 0 14px', fontSize: 'clamp(26px, 5vw, 36px)', lineHeight: 1.15 }}>Let’s get your workspace back on screen.</h1>
          <p role="alert" style={{ lineHeight: 1.65, margin: '0 0 16px' }}>Something interrupted this page. Reload to try opening it again.</p>
          <p style={{ lineHeight: 1.65, margin: '0 0 24px', color: '#425565' }}>If you were using your account, sign in again after reloading. Saved cloud records remain on the server. Changes that had not finished saving may need to be entered again.</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <button type="button" onClick={this.reload} style={buttonStyle}>Reload page</button>
            {this.state.hasDemoBackup && <button type="button" onClick={this.downloadDemo} style={secondaryStyle}>Download demo backup</button>}
          </div>
          <div style={{ marginTop: 28, paddingTop: 24, borderTop: '1px solid #e1e2d9' }}>
            <h2 style={{ fontSize: 17, margin: '0 0 8px' }}>Having trouble with the sample demo?</h2>
            <p style={{ fontSize: 14, lineHeight: 1.65, margin: '0 0 16px', color: '#425565' }}>You can restore its sample data. This clears only the demo saved in this browser. A demo backup contains demo data, not your cloud account records.</p>
            <button type="button" onClick={this.restoreDemo} style={secondaryStyle}>Restore sample demo…</button>
          </div>
          <p aria-live="polite" role="status" style={{ minHeight: '1.5em', margin: '20px 0 0', fontSize: 14, lineHeight: 1.5 }}>{this.state.status}</p>
        </section>
      </main>
    );
  }
}
