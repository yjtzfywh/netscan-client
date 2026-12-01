import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { SettingsProvider } from "./settings";
import "./index.css";

/** 渲染期错误兜底：避免整窗白屏，直接把错误显示出来便于定位 */
class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("[render error]", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (error) {
      return (
        <div
          style={{
            padding: 24,
            fontFamily: "Consolas, monospace",
            fontSize: 13,
            color: "#c0392b",
            whiteSpace: "pre-wrap",
            lineHeight: 1.6,
          }}
        >
          <strong>Application error</strong>
          {"\n\n"}
          {error.message}
          {"\n\n"}
          {error.stack ?? ""}
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <SettingsProvider>
        <App />
      </SettingsProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
