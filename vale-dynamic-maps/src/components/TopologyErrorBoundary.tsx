import React from 'react';
import { PanelProps } from '@grafana/data';
import { TopologyPanelOptions } from '../types';
import { AlertTriangleIcon } from './icons/TopologyIcons';

interface TopologyErrorBoundaryProps {
  children: React.ReactNode;
  fallbackTitle?: string;
}

interface TopologyErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class TopologyErrorBoundary extends React.Component<
  TopologyErrorBoundaryProps,
  TopologyErrorBoundaryState
> {
  constructor(props: TopologyErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): TopologyErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Erro inesperado ao renderizar a topologia.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    // Mantém log estruturado no console do navegador para troubleshooting sem quebrar o Grafana
    console.error('[vale-topology-map-panel] Render error:', error, info?.componentStack);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        style={{
          width: '100%',
          height: '100%',
          minHeight: 160,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 10,
          padding: 24,
          boxSizing: 'border-box',
          background: '#0C141D',
          color: '#E2E8F0',
          border: '1px solid #334155',
          borderRadius: 8,
          fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
          textAlign: 'center',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#F2495C', fontWeight: 700, fontSize: 14 }}>
          <AlertTriangleIcon size={18} color="#F2495C" />
          <span>{this.props.fallbackTitle || 'Falha ao renderizar o painel de topologia'}</span>
        </div>
        <div
          style={{
            maxWidth: 520,
            fontSize: 12,
            color: '#94A3B8',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
            wordBreak: 'break-word',
          }}
        >
          {this.state.errorMessage}
        </div>
        <button
          type="button"
          onClick={this.handleReset}
          style={{
            marginTop: 4,
            padding: '6px 14px',
            borderRadius: 6,
            border: '1px solid #00B59B',
            background: 'rgba(0, 181, 155, 0.14)',
            color: '#00B59B',
            fontSize: 12,
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          Recarregar painel
        </button>
      </div>
    );
  }
}

export function withTopologyErrorBoundary(
  Component: React.ComponentType<PanelProps<TopologyPanelOptions>>
): React.FC<PanelProps<TopologyPanelOptions>> {
  const WrappedPanel: React.FC<PanelProps<TopologyPanelOptions>> = (props) => (
    <TopologyErrorBoundary>
      <Component {...props} />
    </TopologyErrorBoundary>
  );
  WrappedPanel.displayName = 'SafeTopologyPanel';
  return WrappedPanel;
}
