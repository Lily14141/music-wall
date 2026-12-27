// 每日推荐（合并进音乐墙）：每天十张，书脊侧放横拖抽出，
// 点开进简洁详情——大封面/黑胶两态、荐曲播放、曲目试听、
// 一句推荐理由与介绍。详情里红心即加入音乐墙「红心」分类。
// 架子与物件沿用原「每日推荐」已验证实现；详情排版按
// 「简洁、一目了然」重排：去掉发行信息网格与艺人卡，
// 只留物件 → 专辑名 → 控制 → 曲目 → 介绍一条线。

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "./sdk-shim";
import { api, type ApiResponse } from "./api";
import { DetailObject } from "./RecDetailObject";
import { Rack, type RackHandle } from "./RecRack";
import { usePalette, usePalettes } from "./recPalette";
import { sfxFlip, sfxFriction, sfxNeedle } from "./sound";

type Day = ApiResponse<typeof api, "getDay">;
type RecAlbum = Day["albums"][number];
type Track = RecAlbum["tracks"][number];
type Tab = "cover" | "vinyl";
type Phase = "stage" | "detail";
/** 播放模式（音乐库同款）：顺序 / 单曲循环 / 随机，播完按模式推进 */
type PlayMode = "list" | "loop" | "shuffle";
const MODES: Array<[PlayMode, string]> = [["list", "顺序"], ["loop", "循环"], ["shuffle", "随机"]];
function loadMode(): PlayMode {
  try {
    const v = localStorage.getItem("yin-le-qiang-rec-play-mode");
    if (v === "loop" || v === "shuffle") return v;
  } catch { /* 忽略 */ }
  return "list";
}

const WEEK = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const TABS: Array<[Tab, string]> = [["cover", "封面"], ["vinyl", "黑胶"]];
/** 打开时停在架子中间，左右两端都看得见变暗消失 */
const START_INDEX = 4;
const GENRE_CN: Record<string, string> = {
  Pop: "流行", Rock: "摇滚", Alternative: "另类", Mandopop: "华语流行",
  "Chinese Pop": "华语流行", "Indie Rock": "独立摇滚", "獨立搖滾": "独立摇滚",
  "搖滾": "摇滚", "流行樂": "流行", "華語流行": "华语流行", "華語流行樂": "华语流行", "另類": "另类",
  "動漫": "动漫", Anime: "动漫", "J-Pop": "日系流行", "K-Pop": "韩系流行",
  Electronic: "电子", Folk: "民谣", Jazz: "爵士", "R&B/Soul": "节奏蓝调",
  "Hip-Hop/Rap": "嘻哈", Classical: "古典", Soundtrack: "原声",
  "民謠": "民谣", "日本流行樂": "日系流行", "另類音樂": "另类", "電子音樂": "电子",
  "爵士樂": "爵士", "古典樂": "古典", "原聲帶": "原声", "韓國流行樂": "韩系流行",
  "嘻哈/饒舌": "嘻哈", "節奏藍調": "节奏蓝调", "獨立音樂": "独立",
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
function genreCn(g: string | null): string | null {
  if (!g) return null;
  return GENRE_CN[g] ?? g;
}
function fmtDate(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00`);
  return `${d.getMonth() + 1}月${d.getDate()}日 · ${WEEK[d.getDay()] ?? ""}`;
}
function shiftDate(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T12:00:00`);
  d.setDate(d.getDate() + days);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function fmtDur(ms: number | null): string {
  if (ms == null) return "";
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
function pickTrack(album: RecAlbum): Track | undefined {
  return album.tracks.find((t) => t.isPick && t.previewUrl) ?? album.tracks.find((t) => t.previewUrl) ?? album.tracks[0];
}
function themeLabel(album: RecAlbum): string {
  const map: Record<string, string> = {
    ACG: "动漫原声", Taylor: "欧美流行", "本命 · 草东": "本命精选",
    "孙燕姿": "华语流行", "周杰伦": "华语流行", "陈绮贞": "独立女声",
    "莫文蔚": "华语流行", "告五人": "独立乐团", "万青": "独立摇滚", "痛仰": "华语摇滚",
  };
  const dir = map[album.direction] ?? album.direction;
  if (album.artist.includes(dir) || dir.includes(album.artist)) return genreCn(album.genre) ?? "今日精选";
  return dir;
}

export function DailyRec({
  onShowHearts,
}: {
  /** 红心后点浮条「去看看」：切回音乐墙并打开红心分类 */
  onShowHearts: () => void;
}) {
  const queryClient = useQueryClient();
  const [date, setDate] = useState<string | undefined>(undefined);
  const [index, setIndex] = useState(START_INDEX);
  const [phase, setPhase] = useState<Phase>("stage");
  const [tab, setTab] = useState<Tab>("cover");
  const [pull, setPull] = useState(0); // 0 封面（半露）→ 1 黑胶（整盘抽出）
  const [discRot, setDiscRot] = useState(0);
  const [dir, setDir] = useState(1);
  // 当前曲目与是否在播分开：暂停保留位置，继续从原处播（音乐库同款）
  const [current, setCurrent] = useState<{ seedKey: string; n: number } | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [mode, setMode] = useState<PlayMode>(loadMode);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(30);
  // 红心即时反馈：先本地翻转，落库成功后以服务端为准
  const [heartOverride, setHeartOverride] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<{ text: string; showHearts: boolean } | null>(null);
  const toastTimerRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const rackRef = useRef<RackHandle>(null);
  const indexRef = useRef(index);
  indexRef.current = index;
  const pullRef = useRef(0);
  const pullAnimRef = useRef(0);
  const discRotRef = useRef(0);
  const discRotAnimRef = useRef(0);
  const objDragRef = useRef<{
    mode: "slide" | "rotate"; x: number; y: number; lastX: number; lastT: number;
    vel: number; startPull: number; moved: boolean; t0: number;
    lastAng: number; angVel: number; cx: number; cy: number; w: number;
  } | null>(null);

  const day = useQuery({ queryKey: ["day", date ?? "today"], queryFn: () => api.getDay(date ? { date } : {}) });
  const data = day.data;
  const albums = data?.albums ?? [];
  const safeIndex = clamp(index, 0, Math.max(albums.length - 1, 0));
  const album = albums[safeIndex];
  const isToday = !data || data.date === data.today;
  const palette = usePalette(album?.seedKey ?? "", album?.artworkUrl ?? null);
  const palettes = usePalettes(albums);
  const accent = palette.accent;
  const playbackRef = useRef<{ album: RecAlbum | undefined; current: typeof current; mode: PlayMode }>({ album, current, mode });
  playbackRef.current = { album, current, mode };

  const refresh = useMutation({
    mutationFn: () => api.refreshDaily({}),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["day"] });
      void queryClient.invalidateQueries({ queryKey: ["hearts"] });
    },
  });
  const mark = useMutation({
    mutationFn: (args: { seedKey: string; wanted: boolean }) => api.toggleMark(args),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["day"] });
      void queryClient.invalidateQueries({ queryKey: ["hearts"] });
    },
    onError: (_e, args) => {
      // 落库失败：本地翻转撤回
      setHeartOverride((prev) => ({ ...prev, [args.seedKey]: !args.wanted }));
      showToast("没保存上，再点一次", false);
    },
  });

  // 池子还没上架（首次合并打开）：自动上架一次，不让用户对着空架子
  const autoRefreshRef = useRef(false);
  useEffect(() => {
    if (data && data.poolReady === 0 && !autoRefreshRef.current) {
      autoRefreshRef.current = true;
      refresh.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.poolReady]);

  const showToast = useCallback((text: string, showHearts: boolean) => {
    window.clearTimeout(toastTimerRef.current);
    setToast({ text, showHearts });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const wantedOf = useCallback(
    (al: RecAlbum) => heartOverride[al.seedKey] ?? al.wanted,
    [heartOverride],
  );

  const toggleHeart = useCallback(
    (al: RecAlbum) => {
      const next = !wantedOf(al);
      setHeartOverride((prev) => ({ ...prev, [al.seedKey]: next }));
      if (navigator.vibrate) navigator.vibrate(next ? [10, 40, 14] : 10);
      showToast(next ? "已加入音乐墙 · 红心" : "已从音乐墙红心移除", next);
      mark.mutate({ seedKey: al.seedKey, wanted: next });
    },
    [mark, showToast, wantedOf],
  );

  const stopAudio = useCallback(() => {
    const a = audioRef.current;
    if (a) { a.pause(); a.removeAttribute("src"); a.load(); }
    setCurrent(null); setIsPlaying(false); setProgress(0);
  }, []);

  const resetDisc = useCallback(() => {
    cancelAnimationFrame(pullAnimRef.current);
    cancelAnimationFrame(discRotAnimRef.current);
    pullRef.current = 0; setPull(0);
    discRotRef.current = 0; setDiscRot(0);
    setTab("cover");
  }, []);

  const select = useCallback((i: number) => {
    if (!albums.length) return;
    const next = clamp(i, 0, albums.length - 1);
    if (next === indexRef.current) return;
    setDir(next > indexRef.current ? 1 : -1);
    stopAudio();
    resetDisc();
    sfxFlip();
    indexRef.current = next;
    setIndex(next);
  }, [albums.length, resetDisc, stopAudio]);

  const openDetail = useCallback((targetIndex?: number) => {
    if (phase !== "stage" || albums.length === 0) return;
    const next = clamp(targetIndex ?? indexRef.current, 0, albums.length - 1);
    indexRef.current = next;
    setIndex(next);
    resetDisc();
    setDir(1);
    sfxFriction();
    setPhase("detail");
  }, [phase, albums.length, resetDisc]);

  const closeDetail = useCallback(() => {
    if (phase !== "detail") return;
    stopAudio();
    setPhase("stage");
  }, [phase, stopAudio]);

  const startTrack = useCallback((al: RecAlbum, track: Track) => {
    const a = audioRef.current;
    if (!a || !track.previewUrl) return;
    a.src = track.previewUrl;
    setCurrent({ seedKey: al.seedKey, n: track.n });
    setProgress(0); setDuration(30);
    setIsPlaying(true);
    sfxNeedle();
    void a.play().catch(() => setIsPlaying(false));
  }, []);

  const playTrack = useCallback((al: RecAlbum, track: Track | undefined) => {
    const a = audioRef.current;
    if (!a || !track?.previewUrl) return;
    if (current?.seedKey === al.seedKey && current.n === track.n) {
      if (isPlaying) { a.pause(); setIsPlaying(false); return; }
      if (a.ended) a.currentTime = 0;
      setIsPlaying(true);
      sfxNeedle();
      void a.play().catch(() => setIsPlaying(false));
      return;
    }
    startTrack(al, track);
  }, [current, isPlaying, startTrack]);

  const advanceTrack = useCallback((d: 1 | -1, auto = false) => {
    const { album: al, current: cur, mode: m } = playbackRef.current;
    if (!al) return;
    const playable = al.tracks.filter((t) => t.previewUrl);
    if (playable.length === 0) return;
    const curTrack = cur?.seedKey === al.seedKey ? al.tracks.find((t) => t.n === cur.n) : undefined;
    if (auto && m === "loop" && curTrack) { startTrack(al, curTrack); return; }
    if (auto && m === "shuffle" && playable.length > 1) {
      const pool = playable.filter((t) => t.n !== cur?.n);
      const next = pool[Math.floor(Math.random() * pool.length)];
      if (next) startTrack(al, next);
      return;
    }
    const pos = curTrack ? playable.findIndex((t) => t.n === curTrack.n) : -1;
    const next = playable[pos + d];
    if (next) { startTrack(al, next); return; }
    if (auto) { setIsPlaying(false); setProgress(0); }
  }, [startTrack]);

  const cycleMode = useCallback(() => {
    setMode((prev) => {
      const order: PlayMode[] = ["list", "loop", "shuffle"];
      const next = order[(order.indexOf(prev) + 1) % order.length] ?? "list";
      try { localStorage.setItem("yin-le-qiang-rec-play-mode", next); } catch { /* 忽略 */ }
      return next;
    });
  }, []);

  const seekTo = useCallback((ratio: number) => {
    const a = audioRef.current;
    if (!a || !Number.isFinite(a.duration) || a.duration <= 0) return;
    a.currentTime = clamp(ratio, 0, 1) * a.duration;
    setProgress(clamp(ratio, 0, 1));
  }, []);

  const changeDate = useCallback((next: string | undefined) => {
    stopAudio(); sfxFlip();
    indexRef.current = START_INDEX;
    setIndex(START_INDEX); setPhase("stage"); setDate(next);
  }, [stopAudio]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (phase === "stage") {
        if (e.key === "ArrowRight") rackRef.current?.step(1);
        if (e.key === "ArrowLeft") rackRef.current?.step(-1);
        if (e.key === "Enter") openDetail();
      } else if (phase === "detail") {
        if (e.key === "ArrowRight") select(indexRef.current + 1);
        if (e.key === "ArrowLeft") select(indexRef.current - 1);
        if (e.key === "Escape") closeDetail();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, select, closeDetail, openDetail]);

  // 详情物件：封套与黑胶同侧，黑胶从封套右侧滑动抽出——不翻转。
  const setPullBoth = useCallback((v: number) => { pullRef.current = v; setPull(v); }, []);
  const setDiscRotBoth = useCallback((v: number) => { discRotRef.current = v; setDiscRot(v); }, []);
  const animatePullTo = useCallback((target: number) => {
    cancelAnimationFrame(pullAnimRef.current);
    const from = pullRef.current;
    const dist = Math.abs(target - from);
    if (dist < 0.001) { setPullBoth(target); return; }
    const dur = 280 + dist * 300;
    const start = performance.now();
    let done = false;
    const finish = () => { if (!done) { done = true; setPullBoth(target); } };
    const tick = (now: number) => {
      if (done) return;
      const t = clamp((now - start) / dur, 0, 1);
      const e = 1 - Math.pow(1 - t, 4);
      setPullBoth(from + (target - from) * e);
      if (t < 1) pullAnimRef.current = requestAnimationFrame(tick);
      else finish();
    };
    pullAnimRef.current = requestAnimationFrame(tick);
    window.setTimeout(finish, dur + 150);
  }, [setPullBoth]);
  const goTab = useCallback((t: Tab) => {
    setTab(t);
    sfxFriction();
    animatePullTo(t === "vinyl" ? 1 : 0);
  }, [animatePullTo]);
  const detailDrag = {
    onPointerDown: (e: React.PointerEvent) => {
      cancelAnimationFrame(pullAnimRef.current);
      cancelAnimationFrame(discRotAnimRef.current);
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const r = Math.hypot(e.clientX - cx, e.clientY - cy);
      const dragMode = pullRef.current > 0.85 && r > 42 && r < Math.min(rect.width, rect.height) * 0.48 ? "rotate" : "slide";
      objDragRef.current = {
        mode: dragMode, x: e.clientX, y: e.clientY, lastX: e.clientX, lastT: performance.now(),
        vel: 0, startPull: pullRef.current, moved: false, t0: performance.now(),
        lastAng: Math.atan2(e.clientY - cy, e.clientX - cx), angVel: 0, cx, cy, w: rect.width,
      };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const d = objDragRef.current; if (!d) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) d.moved = true;
      if (!d.moved) return;
      const now = performance.now();
      const dt = Math.max(now - d.lastT, 1) / 1000;
      if (d.mode === "rotate") {
        const ang = Math.atan2(e.clientY - d.cy, e.clientX - d.cx);
        let delta = ((ang - d.lastAng) * 180) / Math.PI;
        if (delta > 180) delta -= 360;
        if (delta < -180) delta += 360;
        d.angVel = 0.65 * d.angVel + 0.35 * (delta / dt);
        d.lastAng = ang; d.lastT = now;
        setDiscRotBoth(discRotRef.current + delta);
      } else {
        const next = clamp(d.startPull + (e.clientX - d.x) / (d.w * 0.42), -0.05, 1.05);
        d.vel = 0.65 * d.vel + 0.35 * ((next - pullRef.current) / dt);
        d.lastX = e.clientX; d.lastT = now;
        setPullBoth(next);
      }
    },
    onPointerUp: () => {
      const d = objDragRef.current; objDragRef.current = null;
      if (!d) return;
      if (!d.moved && performance.now() - d.t0 < 350) {
        goTab(pullRef.current > 0.5 ? "cover" : "vinyl");
        return;
      }
      if (d.mode === "rotate") {
        let vel = clamp(d.angVel, -900, 900);
        let last = performance.now();
        const tick = (now: number) => {
          const dt = clamp((now - last) / 1000, 0, 0.032);
          last = now;
          setDiscRotBoth(discRotRef.current + vel * dt);
          vel *= Math.exp(-dt * 1.6);
          if (Math.abs(vel) > 8) discRotAnimRef.current = requestAnimationFrame(tick);
        };
        discRotAnimRef.current = requestAnimationFrame(tick);
        return;
      }
      const target = pullRef.current + d.vel * 0.16 > 0.5 ? 1 : 0;
      setTab(target === 1 ? "vinyl" : "cover");
      if (Math.abs(target - pullRef.current) > 0.04) sfxFriction();
      animatePullTo(target);
    },
    onPointerCancel: () => {
      const d = objDragRef.current; objDragRef.current = null;
      if (d?.mode === "slide") animatePullTo(pullRef.current > 0.5 ? 1 : 0);
    },
  };

  const audioEl = (
    <audio ref={audioRef} preload="auto"
      onEnded={() => advanceTrack(1, true)}
      onLoadedMetadata={(e) => { const a = e.currentTarget; if (Number.isFinite(a.duration) && a.duration > 0) setDuration(a.duration); }}
      onError={() => setIsPlaying(false)}
      onTimeUpdate={(e) => { const a = e.currentTarget; if (a.duration > 0) setProgress(a.currentTime / a.duration); }} />
  );

  const toastEl = toast && createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-safe-offset-6 z-50 flex justify-center px-4">
    <div
      role="status"
      className="anim-rec-toast pointer-events-auto flex items-center gap-3 whitespace-nowrap rounded-full bg-white py-2 pl-4 pr-2 text-[13px] font-medium text-black shadow-[0_12px_36px_rgba(0,0,0,0.45)]"
    >
      <span>{toast.text}</span>
      {toast.showHearts && (
        <button
          type="button"
          className="rounded-full bg-black px-3 py-1 text-[12px] font-semibold text-white active:scale-95"
          onClick={() => { setToast(null); onShowHearts(); }}
        >
          去看看
        </button>
      )}
    </div>
    </div>,
    document.body,
  );

  if (!album) {
    return (
      <div className="rec-dark relative flex min-h-0 flex-1 flex-col">
        {audioEl}
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
          {day.isPending && <p className="text-sm text-white/45">正在架上找今天的十张…</p>}
          {day.isError && (<>
            <p className="text-sm text-white/45">架子没打开，再试一次。</p>
            <button type="button" className="rounded-full bg-white px-5 py-2 text-sm font-medium text-black" onClick={() => day.refetch()}>重新加载</button>
          </>)}
          {data && albums.length === 0 && (<>
            <p className="font-serif-cn text-2xl">每日十张</p>
            <p className="max-w-xs text-sm leading-relaxed text-white/45">
              {refresh.isPending ? "正在把专辑、封面和曲目搬上架，大约一分钟…" : "第一次打开需要把专辑、封面和曲目搬上架，大约一分钟。"}
            </p>
            {!refresh.isPending && (
              <button type="button" className="rounded-full bg-white px-6 py-2.5 text-sm font-medium text-black" onClick={() => refresh.mutate()}>
                开始上架
              </button>
            )}
            {refresh.isError && <p className="text-sm text-[#e05545]">上架没成功，稍后再试。</p>}
          </>)}
        </div>
        {toastEl}
      </div>
    );
  }

  const pick = pickTrack(album);
  const currentTrack = current?.seedKey === album.seedKey
    ? album.tracks.find((t) => t.n === current.n)
    : undefined;
  const isPlayingAlbum = Boolean(currentTrack) && isPlaying;
  const mainTrack = currentTrack ?? pick;
  const genre = genreCn(album.genre);
  const wanted = wantedOf(album);

  if (phase === "detail") {
    return createPortal(
      <div className="rec-dark anim-rec-detail fixed inset-0 z-40 overflow-y-auto overscroll-contain bg-[#070708]">
        <SafeAreaTopScrim backgroundColor="#070708" />
        {audioEl}
        {album.artworkUrl && (
          <img key={`amb-${album.seedKey}`} src={album.artworkUrl} alt="" aria-hidden className="anim-rec-fade pointer-events-none fixed inset-0 h-full w-full scale-105 object-cover opacity-[0.30] blur-[1px] saturate-[0.85]" />
        )}
        <div aria-hidden className="pointer-events-none fixed inset-0" style={{ background: `radial-gradient(ellipse 80% 46% at 32% 30%, ${palette.glow}, transparent 62%), linear-gradient(180deg, rgba(0,0,0,0.55), rgba(0,0,0,0.35) 45%, #070708)` }} />
        <div className="relative pb-safe lg:grid lg:grid-cols-[1.05fr_1fr]">
          {/* 左：物件（桌面吸顶，手机在上） */}
          <section className="lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
            <header className="flex items-center justify-between px-4 pt-safe sm:px-5">
              <button type="button" aria-label="返回唱片架" className="mt-3 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-lg backdrop-blur transition hover:bg-white/20 active:scale-95" onClick={closeDetail}>←</button>
              <span className="tnum mt-3 text-xs tracking-[0.25em] text-white/50">{String(safeIndex + 1).padStart(2, "0")} / {String(albums.length).padStart(2, "0")}</span>
              <div className="mt-3 flex gap-2">
                <button type="button" aria-label="上一张" disabled={safeIndex === 0} className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 backdrop-blur transition hover:bg-white/20 active:scale-95 disabled:opacity-30" onClick={() => select(safeIndex - 1)}>‹</button>
                <button type="button" aria-label="下一张" disabled={safeIndex === albums.length - 1} className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 backdrop-blur transition hover:bg-white/20 active:scale-95 disabled:opacity-30" onClick={() => select(safeIndex + 1)}>›</button>
              </div>
            </header>
            <div key={`obj-${album.seedKey}`} role="img" aria-label="唱片物件，横向拖动抽出或收回黑胶，轻点切换封面与黑胶"
              className="relative h-[42dvh] touch-none select-none sm:h-[48dvh] lg:h-auto lg:flex-1"
              style={{ cursor: "grab" }} {...detailDrag}>
              <DetailObject artworkUrl={album.artworkUrl} artist={album.artist} title={album.title}
                accent={accent} pull={pull} discRot={discRot} spinning={isPlayingAlbum}
                progress={currentTrack ? progress : 0} />
            </div>
            <div className="flex justify-center px-5 pb-2 lg:pb-8">
              <div role="tablist" aria-label="唱片视图" className="flex rounded-full bg-white/10 p-1 backdrop-blur">
                {TABS.map(([t, label]) => (
                  <button key={t} type="button" role="tab" aria-selected={tab === t}
                    className={`rounded-full px-7 py-1.5 text-sm transition-all duration-300 ${tab === t ? "bg-white font-medium text-black" : "text-white/65 hover:text-white"}`}
                    onClick={() => { if (t !== tab) goTab(t); }}>{label}</button>
                ))}
              </div>
            </div>
          </section>

          {/* 右：信息一条线——专辑名、控制、曲目、介绍 */}
          <main key={`panel-${album.seedKey}`} className="anim-rec-panel mx-auto w-full max-w-2xl px-5 pb-12 pt-4 lg:px-10 lg:pt-16"
            style={{ "--dir": dir } as React.CSSProperties}>
            <p className="text-xs font-semibold tracking-[0.35em]" style={{ color: accent }}>{album.artist}</p>
            <h2 className="font-serif-cn mt-2 break-words text-[34px] font-bold leading-[1.12] sm:text-5xl">{album.title}</h2>
            <p className="mt-2.5 text-[14px] text-white/55">
              {themeLabel(album)}
              {album.year ? <span className="tnum"> · {album.year}</span> : null}
              {genre ? <span> · {genre}</span> : null}
              <span> · {album.tracks.length} 首</span>
            </p>
            <p className="font-serif-cn mt-4 text-[15px] leading-relaxed text-white/85">{album.reason}</p>

            {/* 控制行：上一首 / 播放荐曲 / 下一首 / 模式 / 红心 */}
            <div className="mt-6 flex flex-wrap items-center gap-2">
              <button type="button" aria-label="上一首" disabled={!currentTrack}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 backdrop-blur transition hover:bg-white/20 active:scale-95 disabled:opacity-30"
                onClick={() => advanceTrack(-1)}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M7 5h2v14H7zM20 5v14L10 12z" /></svg>
              </button>
              <button type="button" disabled={!mainTrack?.previewUrl}
                aria-label={isPlayingAlbum ? "暂停" : currentTrack ? "继续播放" : `播放荐曲${pick ? ` ${pick.name}` : ""}`}
                className="flex shrink-0 items-center gap-2 rounded-full bg-white px-6 py-3 text-[15px] font-semibold text-black transition active:scale-[0.98] disabled:opacity-40"
                onClick={() => playTrack(album, mainTrack)}>
                {isPlayingAlbum ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /></svg>
                ) : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M8 5v14l11-7z" /></svg>
                )}
                {isPlayingAlbum ? "暂停" : currentTrack ? "继续" : "转起来"}
              </button>
              <button type="button" aria-label="下一首" disabled={!currentTrack}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 backdrop-blur transition hover:bg-white/20 active:scale-95 disabled:opacity-30"
                onClick={() => advanceTrack(1)}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M15 5h2v14h-2zM4 5v14l10-7z" /></svg>
              </button>
              <button type="button" aria-label={`播放模式：${MODES.find(([m]) => m === mode)?.[1] ?? "顺序"}，点按切换`}
                className="shrink-0 rounded-full border border-white/25 px-3.5 py-2.5 text-[13px] text-white/80 transition hover:bg-white/10 active:scale-95"
                onClick={cycleMode}>
                {MODES.find(([m]) => m === mode)?.[1] ?? "顺序"}
              </button>
              <button type="button" aria-pressed={wanted}
                aria-label={wanted ? "取消红心，从音乐墙移除" : "红心，加入音乐墙"}
                title={wanted ? "已在音乐墙" : "加入音乐墙"}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition active:scale-95 ${
                  wanted
                    ? "border-transparent bg-[#e5484d] text-white"
                    : "border-white/25 text-white/85 hover:bg-white/10"
                }`}
                onClick={() => toggleHeart(album)}>
                <span key={String(wanted)} aria-hidden className={wanted ? "heart-pop inline-block text-[19px] leading-none" : "inline-block text-[19px] leading-none"}>
                  {wanted ? "♥" : "♡"}
                </span>
              </button>
              {isPlayingAlbum && (
                <span aria-hidden className="eq" style={{ color: accent }}><span /><span /><span /></span>
              )}
            </div>

            {/* 进度 */}
            <div className="mt-3 flex items-center gap-3">
              <span className="tnum w-9 shrink-0 text-right text-[11px] text-white/45">
                {fmtDur(Math.round(progress * duration * 1000))}
              </span>
              <input type="range" aria-label="播放进度" min={0} max={1000}
                value={Math.round((currentTrack ? progress : 0) * 1000)}
                disabled={!currentTrack}
                className="h-6 min-w-0 flex-1 cursor-pointer disabled:cursor-default disabled:opacity-35"
                style={{ accentColor: accent }}
                onChange={(e) => seekTo(Number(e.currentTarget.value) / 1000)} />
              <span className="tnum w-9 shrink-0 text-[11px] text-white/45">
                {fmtDur(Math.round(duration * 1000))}
              </span>
            </div>
            <p className="mt-1 h-5 truncate text-[13px] text-white/50">
              {currentTrack
                ? `${isPlaying ? "正在播放" : "已暂停"} · ${currentTrack.name}`
                : pick ? `荐曲 · ${pick.name}` : ""}
            </p>

            {/* 曲目 */}
            <ol className="mt-4 divide-y divide-white/[0.07] overflow-hidden rounded-3xl border border-white/10 bg-white/[0.04] px-4">
              {album.tracks.map((track) => {
                const isCurrent = current?.seedKey === album.seedKey && current.n === track.n;
                const rowPlaying = isCurrent && isPlaying;
                return (
                  <li key={track.n}>
                    <button type="button" disabled={!track.previewUrl}
                      aria-label={track.previewUrl ? `${rowPlaying ? "暂停" : isCurrent ? "继续播放" : "试听"} ${track.name}` : `${track.name}（无试听）`}
                      aria-current={isCurrent || undefined}
                      className="relative flex w-full items-center gap-3.5 py-3 text-left disabled:opacity-40"
                      onClick={() => playTrack(album, track)}>
                      <span className="tnum w-7 shrink-0 text-xs text-white/40">{String(track.n).padStart(2, "0")}</span>
                      <span className="min-w-0 flex-1 truncate text-[15px]" style={isCurrent ? { color: accent } : undefined}>{track.name}</span>
                      {rowPlaying && (
                        <span aria-hidden className="eq shrink-0" style={{ color: accent }}><span /><span /><span /></span>
                      )}
                      {track.isPick && <span className="shrink-0 rounded-full border px-1.5 text-[10px] leading-4" style={{ borderColor: accent, color: accent }}>荐</span>}
                      <span className="tnum shrink-0 text-xs text-white/40">{fmtDur(track.durationMs)}</span>
                      {isCurrent && <span aria-hidden className="absolute bottom-0 left-0 h-[2px]" style={{ width: `${Math.round(progress * 100)}%`, background: accent }} />}
                    </button>
                  </li>
                );
              })}
            </ol>

            {/* 介绍 */}
            <p className="mt-8 text-[15px] leading-[1.95] text-white/80">{album.intro}</p>
            {album.sourceUrl && (
              <p className="mt-6 text-xs text-white/40">
                <a href={album.sourceUrl} target="_blank" rel="noreferrer" className="py-1 underline-offset-4 hover:underline">在 Apple Music 打开 ↗</a>
              </p>
            )}
          </main>
        </div>
        {toastEl}
      </div>,
      document.body,
    );
  }

  return (
    <div className="rec-dark relative flex min-h-0 flex-1 flex-col">
      {audioEl}
      <div key={data?.date ?? "today"} className="anim-rec-rack flex min-h-0 flex-1 flex-col">
        <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-2 px-4 pt-1 sm:px-8">
          <p className="font-serif-cn whitespace-nowrap text-[15px] font-bold tracking-[0.3em]">每日推荐</p>
          <div className="flex items-center gap-0.5 text-sm text-white/50">
            <button type="button" aria-label="前一天" className="px-1.5 text-base transition hover:text-white" onClick={() => data && changeDate(shiftDate(data.date, -1))}>‹</button>
            <span className="whitespace-nowrap">{data ? fmtDate(data.date) : ""}</span>
            <button type="button" aria-label="后一天" disabled={isToday} className="px-1.5 text-base transition hover:text-white disabled:opacity-30" onClick={() => data && changeDate(shiftDate(data.date, 1))}>›</button>
            {!isToday && <button type="button" className="ml-1 whitespace-nowrap text-[#c8a45d]" onClick={() => changeDate(undefined)}>回到今天</button>}
          </div>
        </header>

        <Rack
          ref={rackRef}
          albums={albums.map((al) => ({
            seedKey: al.seedKey,
            title: al.title,
            artist: al.artist,
            artworkUrl: al.artworkUrl,
            edge: palettes[al.seedKey]?.edge ?? "#8a6a48",
          }))}
          initialIndex={safeIndex}
          onCurrent={setIndex}
          onPull={openDetail}
        />

        <div className="flex flex-col items-center px-5">
          <CaptionStack albums={albums} index={safeIndex} wantedOf={wantedOf} />
          <div className="rack-dots mb-2" role="group" aria-label="专辑指示点">
            {albums.map((al, i) => (
              <button
                key={al.seedKey}
                type="button"
                className={i === safeIndex ? "active" : undefined}
                aria-label={`第 ${i + 1} 张：${al.artist}《${al.title}》`}
                aria-current={i === safeIndex ? "true" : undefined}
                onClick={() => rackRef.current?.goTo(i)}
              />
            ))}
          </div>
          {data && data.poolReady < data.poolTotal && (
            <button type="button" disabled={refresh.isPending} className="mb-2 text-xs text-[#c8a45d] disabled:opacity-50" onClick={() => refresh.mutate()}>
              {refresh.isPending ? "上架中…" : `推荐池 ${data.poolReady}/${data.poolTotal} · 继续上架`}
            </button>
          )}
        </div>
      </div>
      {toastEl}
    </div>
  );
}

/**
 * 架下信息：两层叠放交叉淡入（160ms，上移 6px 落位），与中央专辑联动。
 * 已红心的专辑在计数旁亮一颗小红心。
 */
function CaptionStack({
  albums,
  index,
  wantedOf,
}: {
  albums: RecAlbum[];
  index: number;
  wantedOf: (al: RecAlbum) => boolean;
}) {
  const [layers, setLayers] = useState<[number, number]>([index, index]);
  const [front, setFront] = useState(0);
  const shownRef = useRef(-1);
  const animEndRef = useRef(0);
  const layerRefs = useRef<Array<HTMLDivElement | null>>([null, null]);
  const frontRef = useRef(0);
  frontRef.current = front;

  useEffect(() => {
    if (index === shownRef.current) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const now = performance.now();
    if (shownRef.current === -1 || reduced) {
      shownRef.current = index;
      setLayers((prev) => {
        const next: [number, number] = [...prev];
        next[frontRef.current] = index;
        return next;
      });
      layerRefs.current.forEach((node, i) => {
        if (node) node.style.opacity = i === frontRef.current ? "1" : "0";
      });
      return;
    }
    if (now < animEndRef.current) {
      shownRef.current = index;
      setLayers((prev) => {
        const next: [number, number] = [...prev];
        next[frontRef.current] = index;
        return next;
      });
      return;
    }
    const outgoing = frontRef.current;
    const incoming = 1 - outgoing;
    shownRef.current = index;
    setLayers((prev) => {
      const next: [number, number] = [...prev];
      next[incoming] = index;
      return next;
    });
    setFront(incoming);
    animEndRef.current = now + 160;
    requestAnimationFrame(() => {
      const inNode = layerRefs.current[incoming];
      const outNode = layerRefs.current[outgoing];
      if (!inNode || !outNode) return;
      inNode.getAnimations().forEach((a) => a.cancel());
      outNode.getAnimations().forEach((a) => a.cancel());
      inNode.style.opacity = "1";
      outNode.style.opacity = "0";
      inNode.animate(
        [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "translateY(0)" }],
        { duration: 160, easing: "cubic-bezier(.32,.72,.24,1)" },
      );
      outNode.animate(
        [{ opacity: 1, transform: "translateY(0)" }, { opacity: 0, transform: "translateY(0)" }],
        { duration: 160, easing: "cubic-bezier(.32,.72,.24,1)" },
      );
    });
  }, [index]);

  return (
    <div className="rack-caption-stack pt-1">
      {layers.map((layerIndex, layer) => {
        const al = albums[clamp(layerIndex, 0, Math.max(albums.length - 1, 0))];
        if (!al) return <div key={layer} className="rack-caption" />;
        const layerPick = pickTrack(al);
        return (
          <div
            key={layer}
            ref={(node) => { layerRefs.current[layer] = node; }}
            className="rack-caption"
            aria-hidden={layer !== front}
            style={{ opacity: layer === 0 ? 1 : 0 }}
          >
            <div className="edition">{themeLabel(al)}{al.year ? ` · ${al.year}` : ""}</div>
            <div className="artist">{al.artist}</div>
            <h1>{al.title}</h1>
            <div className="meta tnum">
              {String(layerIndex + 1).padStart(2, "0")} / {String(albums.length).padStart(2, "0")}
              {wantedOf(al) && <span aria-label="已红心" className="ml-2 text-[#e5484d]">♥</span>}
            </div>
            {layerPick && (
              <div className="track"><b>荐曲</b> · {layerPick.name}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}
