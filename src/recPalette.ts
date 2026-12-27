import { useEffect, useState } from "react";

// 封面供色：从专辑封面采样，得到强调色（眉题/盘标/光晕）与背封印刷色（详情背面）。
// 采样失败（跨域/无封面）时回退到暖金与深棕，界面不闪白。

export interface Palette {
  accent: string;
  jacket: string;
  jacketInk: string;
  glow: string;
  /** 脊背/纸板边缘色：封面主色压深提纯，侧放时那条窄边靠它读出是哪张 */
  edge: string;
}

const FALLBACK: Palette = {
  accent: "#d9a441",
  jacket: "#3a2f22",
  jacketInk: "#f2ede3",
  glow: "rgba(217,164,65,0.14)",
  edge: "#8a6a48",
};

const cache = new Map<string, Palette>();

function hsl(h: number, s: number, l: number): string {
  return `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;
  return [h, s, l];
}

function sample(img: HTMLImageElement): Palette {
  const size = 56;
  const cv = document.createElement("canvas");
  cv.width = size;
  cv.height = size;
  const g = cv.getContext("2d", { willReadFrequently: true });
  if (!g) return FALLBACK;
  g.drawImage(img, 0, 0, size, size);
  const data = g.getImageData(0, 0, size, size).data;

  // 色相分桶找最有生命力的颜色作强调色；全图平均作背封色
  const buckets = new Map<number, { score: number; r: number; g: number; b: number; n: number }>();
  let ar = 0, ag = 0, ab = 0, total = 0;
  for (let i = 0; i < data.length; i += 16) {
    const r = data[i] ?? 0, gg = data[i + 1] ?? 0, b = data[i + 2] ?? 0;
    ar += r; ag += gg; ab += b; total += 1;
    const [h, s, l] = rgbToHsl(r, gg, b);
    if (s < 0.18 || l < 0.08 || l > 0.92) continue;
    const key = Math.floor(h / 15);
    const score = s * (1 - Math.abs(l - 0.5) * 1.2);
    const cur = buckets.get(key) ?? { score: 0, r: 0, g: 0, b: 0, n: 0 };
    cur.score += score; cur.r += r; cur.g += gg; cur.b += b; cur.n += 1;
    buckets.set(key, cur);
  }
  if (total === 0) return FALLBACK;

  const [ah, as, al] = rgbToHsl(ar / total, ag / total, ab / total);
  // 背封色：平均色压到中明度、略提饱和，像印刷纸面
  const jacketL = Math.min(0.42, Math.max(0.22, al));
  const jacket = hsl(ah, Math.min(0.38, as * 0.95 + 0.03), jacketL);
  const jacketInk = jacketL > 0.4 ? "#241c12" : "#f5efe2";

  let best: { score: number; r: number; g: number; b: number; n: number } | null = null;
  for (const v of buckets.values()) if (!best || v.score > best.score) best = v;
  if (!best || best.n < 6) {
    // 黑白封面：强调色用暖金，背封用平均灰调，边缘用平均色压深
    const edge = hsl(ah, Math.min(0.3, as + 0.04), Math.min(0.42, Math.max(0.2, al * 0.8)));
    return { accent: FALLBACK.accent, jacket, jacketInk, glow: FALLBACK.glow, edge };
  }
  const [bh, bs, bl] = rgbToHsl(best.r / best.n, best.g / best.n, best.b / best.n);
  const accentL = Math.min(0.7, Math.max(0.48, bl));
  const accent = hsl(bh, Math.min(0.85, Math.max(0.45, bs)), accentL);
  // 边缘色比强调色深一档、纯一档：窄脊背在黑底上要一眼可辨，又不能荧光
  const edge = hsl(bh, Math.min(0.82, Math.max(0.38, bs * 1.08)), Math.min(0.5, Math.max(0.3, bl * 0.88)));
  return {
    accent,
    jacket,
    jacketInk,
    glow: `hsla(${Math.round(bh)}, ${Math.round(Math.min(0.8, Math.max(0.4, bs)) * 100)}%, ${Math.round(accentL * 100)}%, 0.16)`,
    edge,
  };
}

function loadPalette(seedKey: string, artworkUrl: string): Promise<Palette> {
  const hit = cache.get(seedKey);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const p = sample(img);
        cache.set(seedKey, p);
        resolve(p);
      } catch {
        resolve(FALLBACK);
      }
    };
    img.onerror = () => resolve(FALLBACK);
    img.src = artworkUrl;
  });
}

export function usePalette(seedKey: string, artworkUrl: string | null): Palette {
  const [pal, setPal] = useState<Palette>(() => cache.get(seedKey) ?? FALLBACK);
  useEffect(() => {
    const hit = cache.get(seedKey);
    if (hit) { setPal(hit); return; }
    if (!artworkUrl) { setPal(FALLBACK); return; }
    let alive = true;
    void loadPalette(seedKey, artworkUrl).then((p) => { if (alive) setPal(p); });
    return () => { alive = false; };
  }, [seedKey, artworkUrl]);
  return pal;
}

/** 架上整排专辑的供色（脊背边缘色要十张都有，不能只采样当前张） */
export function usePalettes(
  albums: Array<{ seedKey: string; artworkUrl: string | null }>,
): Record<string, Palette> {
  const key = albums.map((a) => a.seedKey).join(",");
  const [map, setMap] = useState<Record<string, Palette>>(() => {
    const init: Record<string, Palette> = {};
    for (const a of albums) {
      const hit = cache.get(a.seedKey);
      if (hit) init[a.seedKey] = hit;
    }
    return init;
  });
  useEffect(() => {
    let alive = true;
    for (const a of albums) {
      if (!a.artworkUrl || cache.has(a.seedKey)) continue;
      void loadPalette(a.seedKey, a.artworkUrl).then((p) => {
        if (alive) setMap((prev) => (prev[a.seedKey] === p ? prev : { ...prev, [a.seedKey]: p }));
      });
    }
    // 缓存里已有的（换日回来）同步进来
    setMap((prev) => {
      let next = prev;
      for (const a of albums) {
        const hit = cache.get(a.seedKey);
        if (hit && next[a.seedKey] !== hit) next = { ...next, [a.seedKey]: hit };
      }
      return next;
    });
    return () => { alive = false; };
    // albums 身份随 query 变，以 seedKey 串为准
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return map;
}
