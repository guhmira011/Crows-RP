import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode; onError?: (error: Error, info: ErrorInfo) => void };
type State = { hasError: boolean };

/**
 * Em caso de erro: oculta só a UI Crows — nunca cobre o jogo com overlay opaco.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[CROWS_UI] React error boundary", error.message, info.componentStack);
    this.props.onError?.(error, info);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}
