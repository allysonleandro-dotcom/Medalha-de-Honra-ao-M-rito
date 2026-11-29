import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'Erro inesperado na aplicação.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Erro capturado pelo ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      let friendly = 'Ocorreu um erro de conexão ou permissão ao acessar os dados do evento.';
      try {
        const parsed = JSON.parse(this.state.message) as { error?: string };
        if (parsed?.error?.includes('Missing or insufficient permissions')) {
          friendly =
            'Permissão insuficiente para esta operação. Verifique se você entrou com a conta autorizada.';
        }
      } catch {
        // Use generic friendly message
      }

      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F4F6F5] p-6">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 text-center space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900">
              Não foi possível concluir a operação
            </h2>
            <p className="text-sm text-slate-600">{friendly}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-semibold bg-[#007A33] hover:bg-[#006128] text-white rounded-lg cursor-pointer"
            >
              Recarregar Aplicativo
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
