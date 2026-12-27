// 静态站替代 @hatch/space-sdk/client 的 SafeAreaTopScrim：
// 几何与渐变与 SDK 实现一致（顶部安全区渐隐条，桌面高度为 0）。
import type { CSSProperties } from "react";

const HEIGHT =
  "calc(var(--twsa-safe-area-inset-top, 0px) + min(2rem, var(--twsa-safe-area-inset-top, 0px)))";
const MASK =
  "linear-gradient(to bottom, rgba(0, 0, 0, 1) 0%, rgba(0, 0, 0, 0.99) 10%, rgba(0, 0, 0, 0.96) 20%, rgba(0, 0, 0, 0.90) 30%, rgba(0, 0, 0, 0.80) 40%, rgba(0, 0, 0, 0.67) 50%, rgba(0, 0, 0, 0.52) 60%, rgba(0, 0, 0, 0.36) 70%, rgba(0, 0, 0, 0.20) 80%, rgba(0, 0, 0, 0.08) 90%, rgba(0, 0, 0, 0) 100%)";

export function SafeAreaTopScrim({
  backgroundColor,
  style,
}: {
  backgroundColor?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      aria-hidden
      style={{
        ...style,
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        zIndex: 40,
        pointerEvents: "none",
        height: HEIGHT,
        backgroundColor: backgroundColor ?? style?.backgroundColor ?? "var(--bg)",
        maskImage: MASK,
        WebkitMaskImage: MASK,
      }}
    />
  );
}
