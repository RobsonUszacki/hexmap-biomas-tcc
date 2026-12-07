import type { FriendlyError } from "../domain/apiErrorMessage";

interface ErrorToastProps {
  error: FriendlyError;
  onDismiss: () => void;
  onRetry?: () => void;
}

/** Floats over the map because the sidebar collapses and scrolls. */
export function ErrorToast({ error, onDismiss, onRetry }: ErrorToastProps) {
  return (
    <div className="error-toast" role="alert">
      <div className="error-toast-head">
        <span className="error-toast-icon" aria-hidden="true">
          !
        </span>
        <strong className="error-toast-title">{error.title}</strong>
        <button
          type="button"
          className="error-toast-close"
          onClick={onDismiss}
          aria-label="Fechar aviso"
        >
          ×
        </button>
      </div>

      {error.advice && <p className="error-toast-advice">{error.advice}</p>}

      {error.detail && (
        <details className="error-toast-detail">
          <summary>Detalhes técnicos</summary>
          <code>{error.detail}</code>
        </details>
      )}

      {error.retryable && onRetry && (
        <button type="button" className="error-toast-retry" onClick={onRetry}>
          Tentar de novo
        </button>
      )}
    </div>
  );
}
