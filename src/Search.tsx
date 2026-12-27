// 搜索：库内（合辑库 145 张 + 红心，本地匹配专辑/艺人/曲目）
// 与不在库内（iTunes 台区，与每日推荐同源）分两组。
// 点库内进播放器；点库外看曲目试听，红心即加入音乐墙红心分类。

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "./sdk-shim";
import { api, type ApiResponse } from "./api";
import type { Album } from "./data";


type ExternalResult = ApiResponse<typeof api, "searchAlbums">["results"][number];
type ExternalAlbum = ApiResponse<typeof api, "getExternalAlbum">["album"];
type ExternalTrack = ExternalAlbum["tracks"][number];

const CATEGORY_LABEL: Record<Album["category"], string> = {
  liked: "我喜欢的音乐",
  other: "其他",
  heart: "红心",
};

/** 常用繁→简：库内简体、iTunes 台区繁体，归一后才能去重/匹配 */
const TRAD_TO_SIMP: Record<string, string> = Object.fromEntries(
  (
    "東东沒没對对樂乐專专輯辑麼么這这們们個个來来時时還还過过點点開开關关聽听說说話话語语國国風风雲云愛爱夢梦傷伤離离歡欢淚泪歲岁長长門门間间問问題题實实現现發发動动靜静遠远邊边進进連连達达運运" +
    "孫孙傑杰倫伦陳陈綺绮貞贞劉刘華华張张學学鄭郑楊杨兒儿謝谢鋒锋凱凯蕭萧亞亚軒轩羅罗瑋玮榮荣謙谦單单純纯寧宁趙赵馬马萬万滅灭團团飛飞車车溫温雜杂變变與与隊队蘇苏綠绿魚鱼吳吴黃黄韻韵許许芸芸曉晓齊齐昇升蕙蕙鳳凤盧卢廣广瑩莹閆闫煒炜葉叶裡里後后為为無无於于應应当当將将從从顏颜雙双靈灵響响櫻樱島岛劇剧場场戲戏衛卫鐵铁銀银錢钱買买賣卖貴贵農农廠厂產产質质價价數数據据庫库錄录視视頻频節节聞闻誌志書书報报紙纸讀读寫写譯译詩诗記记機机橋桥燈灯鄉乡鎮镇區区縣县際际歷历經经濟济會会術术療疗環环護护資资電电輸输網网絡络計计軟软體体隱隐權权規规則则務务營营銷销傳传裝装設设製制費费優优積积禮礼兌兑換换獎奖錦锦鵬鹏龍龙氣气揚扬煥焕見见誠诚膽胆親亲處处幫帮結结調调穀谷豐丰興兴財财圓圆頭头爛烂堅坚"
  )
    .match(/../g)
    ?.map((pair) => [pair[0], pair[1]]) ?? [],
);

function normalize(s: string): string {
  return [...s.toLowerCase()]
    .map((ch) => TRAD_TO_SIMP[ch] ?? ch)
    .join("")
    .replace(/[\s\-_·・:：/／()（）[\]'"’‘“”.,，。!！?？]/g, "");
}

function fmtDur(ms: number | null): string {
  if (ms == null) return "";
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

interface LocalHit {
  album: Album;
  score: number;
  matchedTrack?: string;
}

function searchLocal(albums: Album[], query: string): LocalHit[] {
  const q = normalize(query);
  if (!q) return [];
  const hits: LocalHit[] = [];
  for (const album of albums) {
    const title = normalize(album.title);
    const artist = normalize(album.artist);
    let score = -1;
    let matchedTrack: string | undefined;
    if (title === q) score = 0;
    else if (title.startsWith(q)) score = 1;
    else if (title.includes(q)) score = 2;
    else if (artist.includes(q)) score = 3;
    else {
      const track = album.tracks.find(
        (t) => normalize(t.title).includes(q) || normalize(t.artist).includes(q),
      );
      if (track) {
        score = 4;
        matchedTrack = track.title;
      }
    }
    if (score >= 0) hits.push({ album, score, matchedTrack });
  }
  hits.sort((a, b) => a.score - b.score || a.album.title.localeCompare(b.album.title, "zh"));
  return hits.slice(0, 24);
}

export function Search({
  albums,
  onOpenLibrary,
  onClose,
}: {
  /** 音乐墙全部专辑（两大类 + 红心） */
  albums: Album[];
  onOpenLibrary: (album: Album) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [selected, setSelected] = useState<ExternalResult | null>(null);
  const [heartOverride, setHeartOverride] = useState<Record<string, boolean>>({});
  const [heartError, setHeartError] = useState<string | null>(null);
  const [playingN, setPlayingN] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(query.trim()), 400);
    return () => window.clearTimeout(t);
  }, [query]);

  const localHits = useMemo(() => searchLocal(albums, query), [albums, query]);

  const external = useQuery({
    queryKey: ["search", debounced],
    queryFn: () => api.searchAlbums({ query: debounced }),
    enabled: debounced.length > 0,
    staleTime: 5 * 60_000,
    retry: 1,
  });

  // 库外结果里剔除已经在墙上的（同名同艺人，或红心专辑同名）
  const externalHits = useMemo(() => {
    const wallKeys = new Set(albums.map((a) => `${normalize(a.title)}|${normalize(a.artist)}`));
    const heartTitles = new Set(
      albums.filter((a) => a.category === "heart").map((a) => normalize(a.title)),
    );
    const deduped = (external.data?.results ?? []).filter(
      (r) =>
        !wallKeys.has(`${normalize(r.title)}|${normalize(r.artist)}`) &&
        !heartTitles.has(normalize(r.title)),
    );
    // iTunes 模糊匹配会带回不相干的专辑：优先只留标题/艺人对得上关键词的；
    // 一张都对不上时（多半是按歌名搜）保留前几张，不让库外组空掉
    const tokens = debounced.split(/\s+/).map(normalize).filter(Boolean);
    const relevant = deduped.filter((r) => {
      const hay = normalize(`${r.title}${r.artist}`);
      return tokens.every((t) => hay.includes(t));
    });
    return (relevant.length > 0 ? relevant : deduped).slice(0, 12);
  }, [albums, external.data, debounced]);

  const detail = useQuery({
    queryKey: ["external-album", selected?.itunesId ?? 0],
    queryFn: () => api.getExternalAlbum({ itunesId: selected?.itunesId ?? 0 }),
    enabled: selected != null,
    staleTime: 5 * 60_000,
    retry: 1,
  });
  const detailAlbum = detail.data?.album;
  const wanted = detailAlbum
    ? (heartOverride[detailAlbum.seedKey] ?? detailAlbum.wanted)
    : false;

  const mark = useMutation({
    mutationFn: (args: { seedKey: string; wanted: boolean }) => api.toggleMark(args),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["hearts"] });
      void queryClient.invalidateQueries({ queryKey: ["day"] });
    },
    onError: (_e, args) => {
      setHeartOverride((prev) => ({ ...prev, [args.seedKey]: !args.wanted }));
      setHeartError("没保存上，再点一次");
    },
  });

  const stopAudio = () => {
    const a = audioRef.current;
    if (a) {
      a.pause();
      a.removeAttribute("src");
      a.load();
    }
    setPlayingN(null);
    setIsPlaying(false);
    setProgress(0);
  };

  const playTrack = (track: ExternalTrack) => {
    const a = audioRef.current;
    if (!a || !track.previewUrl) return;
    if (playingN === track.n) {
      if (isPlaying) {
        a.pause();
        setIsPlaying(false);
      } else {
        if (a.ended) a.currentTime = 0;
        setIsPlaying(true);
        void a.play().catch(() => setIsPlaying(false));
      }
      return;
    }
    a.src = track.previewUrl;
    setPlayingN(track.n);
    setProgress(0);
    setIsPlaying(true);
    void a.play().catch(() => setIsPlaying(false));
  };

  const backToResults = () => {
    stopAudio();
    setSelected(null);
    setHeartError(null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (selected) backToResults();
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, onClose]);

  useEffect(() => stopAudio, []);

  const toggleHeart = () => {
    if (!detailAlbum) return;
    const next = !wanted;
    setHeartError(null);
    setHeartOverride((prev) => ({ ...prev, [detailAlbum.seedKey]: next }));
    if (navigator.vibrate) navigator.vibrate(next ? [10, 40, 14] : 10);
    mark.mutate({ seedKey: detailAlbum.seedKey, wanted: next });
  };

  const searching = query.trim().length > 0;
  const externalPending = searching && (debounced !== query.trim() || external.isFetching);
  const nothingFound =
    searching &&
    localHits.length === 0 &&
    !externalPending &&
    !external.isError &&
    externalHits.length === 0;

  return createPortal(
    <div className="anim-rec-detail fixed inset-0 z-40 flex flex-col bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <audio
        ref={audioRef}
        preload="auto"
        onEnded={() => {
          setIsPlaying(false);
          setProgress(0);
        }}
        onError={() => setIsPlaying(false)}
        onTimeUpdate={(e) => {
          const a = e.currentTarget;
          if (a.duration > 0) setProgress(a.currentTime / a.duration);
        }}
      />

      {selected == null ? (
        <>
          <header className="mx-auto flex w-full max-w-[640px] items-center gap-3 px-4 pt-safe">
            <div className="mt-3 flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-white px-4 shadow-[0_2px_10px_rgba(20,20,28,0.08)]">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0 text-[var(--dim)]">
                <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
                <path d="M16.5 16.5L21 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <input
                maxLength={60}
                ref={inputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.currentTarget.value)}
                placeholder="搜专辑、艺人，或一首歌"
                aria-label="搜索专辑、艺人或曲目"
                enterKeyHint="search"
                autoComplete="off"
                className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-[var(--dim)] [&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-[13px] text-[var(--dim)] active:scale-95"
                  onClick={() => {
                    setQuery("");
                    inputRef.current?.focus();
                  }}
                >
                  ✕
                </button>
              )}
            </div>
            <button
              type="button"
              className="mt-3 shrink-0 px-1 text-[15px] font-medium active:opacity-60"
              onClick={onClose}
            >
              取消
            </button>
          </header>

          <div className="mx-auto min-h-0 w-full max-w-[640px] flex-1 overflow-y-auto overscroll-contain px-4 pb-safe">
            {!searching && (
              <p className="pt-16 text-center text-[14px] text-[var(--dim)]">
                库内 {albums.length} 张，库外也能搜
              </p>
            )}

            {searching && localHits.length > 0 && (
              <section aria-label="库内结果">
                <h2 className="mb-2 mt-6 px-1 text-[13px] font-semibold text-[var(--dim)]">
                  库内 · {localHits.length}
                </h2>
                <div className="divide-y divide-black/[0.05] overflow-hidden rounded-3xl bg-white">
                  {localHits.map(({ album, matchedTrack }) => (
                    <button
                      key={album.slug}
                      type="button"
                      aria-label={`打开库内《${album.title}》，${album.artist}`}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-black/[0.04]"
                      onClick={() => onOpenLibrary(album)}
                    >
                      <span
                        className="block h-12 w-12 shrink-0 overflow-hidden rounded-lg"
                        style={{ background: album.color }}
                      >
                        <img src={album.cover} alt="" draggable={false} className="h-full w-full object-cover" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold leading-snug">
                          {album.title}
                        </span>
                        <span className="block truncate text-[13px] text-[var(--dim)]">
                          {matchedTrack ? `含《${matchedTrack}》 · ` : ""}
                          {album.artist} · {album.count} 首
                        </span>
                      </span>
                      <span className="shrink-0 rounded-full bg-black/[0.05] px-2 py-1 text-[11px] text-[var(--dim)]">
                        {CATEGORY_LABEL[album.category]}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {searching && (externalPending || externalHits.length > 0 || external.isError) && (
              <section aria-label="不在库内结果">
                <h2 className="mb-2 mt-6 px-1 text-[13px] font-semibold text-[var(--dim)]">
                  不在库内{externalHits.length > 0 ? ` · ${externalHits.length}` : ""}
                </h2>
                {externalHits.length > 0 && (
                  <div className="divide-y divide-black/[0.05] overflow-hidden rounded-3xl bg-white">
                    {externalHits.map((r) => (
                      <button
                        key={r.itunesId}
                        type="button"
                        aria-label={`查看库外《${r.title}》，${r.artist}`}
                        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-black/[0.04]"
                        onClick={() => setSelected(r)}
                      >
                        <span className="block h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-black/[0.06]">
                          {r.artworkUrl && (
                            <img src={r.artworkUrl} alt="" draggable={false} loading="lazy" className="h-full w-full object-cover" />
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] font-semibold leading-snug">
                            {r.title}
                          </span>
                          <span className="block truncate text-[13px] text-[var(--dim)]">
                            {r.artist}
                            {r.year ? ` · ${r.year}` : ""}
                            {r.trackCount ? ` · ${r.trackCount} 首` : ""}
                          </span>
                        </span>
                        <span aria-hidden className="shrink-0 text-[var(--dim)]">›</span>
                      </button>
                    ))}
                  </div>
                )}
                {externalPending && (
                  <p className="px-1 py-3 text-[13px] text-[var(--dim)]">正在库外找…</p>
                )}
                {external.isError && !externalPending && (
                  <p className="px-1 py-3 text-[13px] text-[var(--dim)]">
                    库外没搜成。
                    <button
                      type="button"
                      className="ml-1 font-medium text-[var(--text)] underline underline-offset-4"
                      onClick={() => void external.refetch()}
                    >
                      再试一次
                    </button>
                  </p>
                )}
              </section>
            )}

            {nothingFound && (
              <p className="pt-16 text-center text-[14px] text-[var(--dim)]">
                没找到「{query.trim()}」
              </p>
            )}
            <div className="h-8" aria-hidden />
          </div>
        </>
      ) : (
        <div className="mx-auto flex min-h-0 w-full max-w-[640px] flex-1 flex-col">
          <header className="flex items-center justify-between px-4 pt-safe">
            <button
              type="button"
              aria-label="返回搜索结果"
              className="mt-3 flex h-10 w-10 items-center justify-center rounded-full bg-black/[0.055] text-lg transition active:scale-95"
              onClick={backToResults}
            >
              ←
            </button>
            <span className="mt-3 rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] text-[var(--dim)]">
              不在库内
            </span>
            <span className="mt-3 h-10 w-10" aria-hidden />
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-safe">
            <div className="flex flex-col items-center pt-4 text-center">
              <span className="block h-52 w-52 overflow-hidden rounded-2xl bg-black/[0.06] shadow-[0_16px_40px_rgba(20,20,28,0.22)]">
                {(detailAlbum?.artworkUrl ?? selected.artworkUrl) && (
                  <img
                    src={detailAlbum?.artworkUrl ?? selected.artworkUrl ?? ""}
                    alt={`《${selected.title}》封面`}
                    draggable={false}
                    className="h-full w-full object-cover"
                  />
                )}
              </span>
              <h2 className="mt-5 max-w-full break-words text-[24px] font-bold leading-tight">
                {detailAlbum?.title ?? selected.title}
              </h2>
              <p className="mt-1.5 text-[14px] text-[var(--dim)]">
                {detailAlbum?.artist ?? selected.artist}
                {(detailAlbum?.year ?? selected.year) ? ` · ${detailAlbum?.year ?? selected.year}` : ""}
                {detailAlbum?.genre ? ` · ${detailAlbum.genre}` : ""}
                {detailAlbum ? ` · ${detailAlbum.tracks.length} 首` : ""}
              </p>
              <button
                type="button"
                aria-pressed={wanted}
                disabled={!detailAlbum}
                className={`mt-4 flex items-center gap-2 rounded-full px-5 py-2.5 text-[14px] font-semibold transition active:scale-95 disabled:opacity-40 ${
                  wanted ? "bg-[#e5484d] text-white" : "bg-[var(--text)] text-white"
                }`}
                onClick={toggleHeart}
              >
                <span aria-hidden>{wanted ? "♥" : "♡"}</span>
                {wanted ? "已在音乐墙" : "加入音乐墙"}
              </button>
              {heartError && <p className="mt-2 text-[13px] text-[#e5484d]">{heartError}</p>}
            </div>

            {detail.isPending && (
              <p className="pt-10 text-center text-[14px] text-[var(--dim)]">正在拿曲目…</p>
            )}
            {detail.isError && (
              <p className="pt-10 text-center text-[14px] text-[var(--dim)]">
                这张没打开。
                <button
                  type="button"
                  className="ml-1 font-medium text-[var(--text)] underline underline-offset-4"
                  onClick={() => void detail.refetch()}
                >
                  再试一次
                </button>
              </p>
            )}
            {detailAlbum && (
              <ol className="mb-8 mt-6 divide-y divide-black/[0.05] overflow-hidden rounded-3xl bg-white px-4">
                {detailAlbum.tracks.map((track) => {
                  const isCurrent = playingN === track.n;
                  const rowPlaying = isCurrent && isPlaying;
                  return (
                    <li key={track.n}>
                      <button
                        type="button"
                        disabled={!track.previewUrl}
                        aria-label={
                          track.previewUrl
                            ? `${rowPlaying ? "暂停" : isCurrent ? "继续播放" : "试听"} ${track.name}`
                            : `${track.name}（无试听）`
                        }
                        aria-current={isCurrent || undefined}
                        className="relative flex w-full items-center gap-3 py-3 text-left disabled:opacity-40"
                        onClick={() => playTrack(track)}
                      >
                        <span className="w-7 shrink-0 text-[12px] tabular-nums text-[var(--dim)]">
                          {String(track.n).padStart(2, "0")}
                        </span>
                        <span className={`min-w-0 flex-1 truncate text-[15px] ${isCurrent ? "font-semibold" : ""}`}>
                          {track.name}
                        </span>
                        {rowPlaying && (
                          <span aria-hidden className="eq shrink-0 text-[var(--text)]">
                            <span />
                            <span />
                            <span />
                          </span>
                        )}
                        <span className="shrink-0 text-[12px] tabular-nums text-[var(--dim)]">
                          {fmtDur(track.durationMs)}
                        </span>
                        {isCurrent && (
                          <span
                            aria-hidden
                            className="absolute bottom-0 left-0 h-[2px] bg-[var(--text)]"
                            style={{ width: `${Math.round(progress * 100)}%` }}
                          />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
