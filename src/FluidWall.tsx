// 流体墙背景：145 张合辑封面无缝拼贴成整面墙（零间距、直角
// 贴边，封面小而密），一行向右、一行向左交替缓缓流动，铺满
// 整个页面当背景。上面盖一层与当前背景同色的薄纱（音乐墙浅纱
// / 每日推荐黑纱），封面看得见、前景不打架。开关时整面墙交叉
// 淡入淡出；关掉动画暂停，不占性能。

import { useEffect, useMemo, useRef, useState } from "react";
import { ALBUMS } from "./data";

function shuffled<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function FluidWall({ on, dark }: { on: boolean; dark: boolean }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState(() => ({
    w: typeof window !== "undefined" ? window.innerWidth : 1200,
    h: typeof window !== "undefined" ? window.innerHeight : 800,
  }));

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setSize({ w: rect.width, h: rect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 本次打开洗一次牌，墙面排布会话内不变
  const covers = useMemo(() => shuffled(ALBUMS), []);

  // 封面压小排密：手机一屏约 5 列 × 11 行，桌面约 13 列 × 9 行
  const tile = size.w < 640 ? 80 : size.w < 1100 ? 96 : 112;
  // 多排一行：顶部负边距错开后，底部也不露底
  const rows = Math.max(3, Math.ceil(size.h / tile) + 1);
  const perRow = Math.max(4, Math.ceil(size.w / tile) + 1);
  const seqWidth = perRow * tile;

  return (
    <div
      ref={boxRef}
      aria-hidden
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
      style={{
        opacity: on ? 1 : 0,
        transition: "opacity 0.8s ease",
        visibility: on ? "visible" : undefined,
      }}
    >
      <div
        className="flex flex-col"
        style={{ marginTop: -Math.round(tile / 3) }}
      >
        {Array.from({ length: rows }, (_, r) => {
          // 每行从洗牌序列的不同位置取封面，相邻行不重样
          const seq = Array.from(
            { length: perRow },
            (_, i) => covers[(r * perRow + i) % covers.length]!,
          );
          const toRight = r % 2 === 0; // 第一行向右，之后左右交替
          // 每行速度略不同（26–40px/s），流动不呆板；相位错开，列不对齐
          const speed = 26 + ((r * 37) % 15);
          const duration = seqWidth / speed;
          const phase = -((r * 0.37) % 1) * duration;
          return (
            <div key={r} className="overflow-hidden" style={{ height: tile }}>
              <div
                className={toRight ? "fluid-row-right" : "fluid-row-left"}
                style={{
                  display: "flex",
                  // 零间距贴边，轨道宽正好是序列宽两倍，-50% 无缝
                  width: "max-content",
                  animationDuration: `${duration.toFixed(1)}s`,
                  animationDelay: `${phase.toFixed(1)}s`,
                  animationPlayState: on ? "running" : "paused",
                  willChange: "transform",
                }}
              >
                {/* 序列复制一份首尾相接，translateX 走完一半正好无缝循环 */}
                {[...seq, ...seq].map((album, i) => (
                  <img
                    key={`${album.slug}-${i}`}
                    src={album.cover}
                    alt=""
                    draggable={false}
                    loading="lazy"
                    decoding="async"
                    fetchPriority="low"
                    style={{
                      width: tile,
                      height: tile,
                      flexShrink: 0,
                      objectFit: "cover",
                      // 直角贴边不留缝；只留一道极细的内描边分开相邻封面
                      background: album.color,
                      boxShadow: "inset 0 0 0 1px rgba(0,0,0,0.06)",
                    }}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* 薄纱：与当前背景同色，前景文字与封面都读得清；
          中央再压一层柔光，焦点区更安静 */}
      <div
        className="absolute inset-0"
        style={{
          background: dark
            ? "radial-gradient(90% 70% at 50% 44%, rgba(7,7,8,0.86), rgba(7,7,8,0.72) 70%, rgba(7,7,8,0.8))"
            : "radial-gradient(90% 70% at 50% 44%, rgba(244,244,246,0.78), rgba(244,244,246,0.6) 70%, rgba(244,244,246,0.68))",
          transition: "background 0.7s ease",
        }}
      />
    </div>
  );
}
