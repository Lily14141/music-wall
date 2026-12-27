// 静态站版 api：与 Space 版 server actions 同名同形，界面代码原样复用。
// 每日推荐 42 池为导出时快照（pool.json，含曲目/试听/封面路径），
// 轮换算法与服务端一致（Asia/Shanghai 日期确定性）；红心存 localStorage
// （初始值 = 导出时 Space 里的红心）；库外搜索直连 iTunes 台区。

import poolData from "./pool.json";

export interface RecTrack {
  n: number;
  name: string;
  previewUrl: string | null;
  durationMs: number | null;
  isPick: boolean;
}

export interface RecAlbum {
  seedKey: string;
  artist: string;
  title: string;
  direction: string;
  intro: string;
  reason: string;
  year: number | null;
  genre: string | null;
  sourceUrl: string | null;
  artworkUrl: string | null;
  wanted: boolean;
  tracks: RecTrack[];
}

type PoolAlbum = Omit<RecAlbum, "wanted"> & { itunesId: number | null };

const POOL = poolData.pool as PoolAlbum[];
const INITIAL_HEARTS = poolData.initialHearts as PoolAlbum[];
const POOL_TOTAL = poolData.poolTotal;

const DAY_MS = 86_400_000;
const MARKS_KEY = "themusicwall-heart-marks";
const EXTERNAL_KEY = "themusicwall-heart-albums";

function todayShanghai(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function dayNumber(dateStr: string): number {
  const [y = 1970, m = 1, d = 1] = dateStr.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}

function loadMarks(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(MARKS_KEY);
    if (raw) return JSON.parse(raw) as Record<string, boolean>;
  } catch { /* 忽略 */ }
  return {};
}

function loadExternalHearts(): PoolAlbum[] {
  try {
    const raw = localStorage.getItem(EXTERNAL_KEY);
    if (raw) return JSON.parse(raw) as PoolAlbum[];
  } catch { /* 忽略 */ }
  return [];
}

function isWanted(seedKey: string): boolean {
  const marks = loadMarks();
  if (seedKey in marks) return marks[seedKey] === true;
  return INITIAL_HEARTS.some((a) => a.seedKey === seedKey);
}

function withWanted(al: PoolAlbum): RecAlbum {
  const { itunesId: _itunesId, ...rest } = al;
  return { ...rest, wanted: isWanted(al.seedKey) };
}

const externalCache = new Map<string, PoolAlbum>();

interface ItunesAlbum {
  collectionId: number;
  artistName: string;
  collectionName: string;
  collectionViewUrl?: string;
  artworkUrl100?: string;
  releaseDate?: string;
  primaryGenreName?: string;
  trackCount?: number;
}

interface ItunesLookupItem {
  wrapperType: string;
  trackName?: string;
  trackNumber?: number;
  discNumber?: number;
  previewUrl?: string;
  trackTimeMillis?: number;
  collectionName?: string;
  artistName?: string;
  collectionViewUrl?: string;
  artworkUrl100?: string;
  releaseDate?: string;
  primaryGenreName?: string;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const api = {
  async libraryMeta(_args: Record<string, never>): Promise<{ total: number; liked: number; other: number }> {
    return { total: 145, liked: 76, other: 69 };
  },

  async getDay(args: { date?: string }): Promise<{
    date: string;
    today: string;
    poolReady: number;
    poolTotal: number;
    albums: RecAlbum[];
  }> {
    const today = todayShanghai();
    const date = args.date ?? today;
    const ready = POOL;
    if (ready.length === 0) {
      return { date, today, poolReady: 0, poolTotal: POOL_TOTAL, albums: [] };
    }
    const count = Math.min(10, ready.length);
    const start = (((dayNumber(date) * 10) % ready.length) + ready.length) % ready.length;
    const picked = Array.from({ length: count }, (_, i) => ready[(start + i) % ready.length])
      .filter((r): r is PoolAlbum => r != null);
    return { date, today, poolReady: ready.length, poolTotal: POOL_TOTAL, albums: picked.map(withWanted) };
  },

  async getHearts(_args: Record<string, never>): Promise<{ albums: RecAlbum[] }> {
    const marks = loadMarks();
    const byKey = new Map<string, PoolAlbum>();
    for (const al of POOL) byKey.set(al.seedKey, al);
    for (const al of INITIAL_HEARTS) byKey.set(al.seedKey, al);
    for (const al of loadExternalHearts()) byKey.set(al.seedKey, al);
    const ordered: PoolAlbum[] = [];
    const seen = new Set<string>();
    for (const key of Object.keys(marks).reverse()) {
      if (marks[key] !== true || seen.has(key)) continue;
      const al = byKey.get(key);
      if (al) { ordered.push(al); seen.add(key); }
    }
    for (const al of INITIAL_HEARTS) {
      if (seen.has(al.seedKey) || marks[al.seedKey] === false) continue;
      ordered.push(al);
      seen.add(al.seedKey);
    }
    return { albums: ordered.map(withWanted) };
  },

  async refreshDaily(_args: Record<string, never>): Promise<{ resolved: number; total: number; failed: string[] }> {
    return { resolved: POOL.length, total: POOL_TOTAL, failed: [] };
  },

  async searchAlbums(args: { query: string }): Promise<{
    results: Array<{
      itunesId: number;
      artist: string;
      title: string;
      year: number | null;
      genre: string | null;
      trackCount: number | null;
      artworkUrl: string | null;
    }>;
  }> {
    const term = encodeURIComponent(args.query);
    const search = await fetchJson<{ results: ItunesAlbum[] }>(
      `https://itunes.apple.com/search?term=${term}&entity=album&limit=25&country=TW`,
    );
    const seen = new Set<number>();
    const albums = (search.results ?? [])
      .filter((r) => {
        if (!r.collectionId || !r.collectionName || seen.has(r.collectionId)) return false;
        seen.add(r.collectionId);
        return true;
      })
      .slice(0, 15);
    return {
      results: albums.map((r) => ({
        itunesId: r.collectionId,
        artist: r.artistName,
        title: r.collectionName,
        year: r.releaseDate ? Number(r.releaseDate.slice(0, 4)) || null : null,
        genre: r.primaryGenreName ?? null,
        trackCount: r.trackCount ?? null,
        artworkUrl: r.artworkUrl100 ? r.artworkUrl100.replace("100x100bb", "400x400bb") : null,
      })),
    };
  },

  async getExternalAlbum(args: { itunesId: number }): Promise<{ album: RecAlbum }> {
    const known =
      POOL.find((a) => a.itunesId === args.itunesId) ??
      INITIAL_HEARTS.find((a) => a.itunesId === args.itunesId) ??
      loadExternalHearts().find((a) => a.itunesId === args.itunesId);
    if (known && known.tracks.length > 0) {
      externalCache.set(known.seedKey, known);
      return { album: withWanted(known) };
    }
    const lookup = await fetchJson<{ results: ItunesLookupItem[] }>(
      `https://itunes.apple.com/lookup?id=${args.itunesId}&entity=song&country=TW`,
    );
    const meta = (lookup.results ?? []).find((r) => r.wrapperType === "collection");
    const songs = (lookup.results ?? [])
      .filter((t) => t.wrapperType === "track" && t.trackName)
      .sort((a, b) => (a.discNumber ?? 1) - (b.discNumber ?? 1) || (a.trackNumber ?? 0) - (b.trackNumber ?? 0));
    if (!meta?.collectionName || songs.length === 0) {
      throw new Error("这张专辑没打开，换一张试试");
    }
    const album: PoolAlbum = {
      seedKey: `search-${args.itunesId}`,
      artist: meta.artistName ?? "",
      title: meta.collectionName,
      direction: "搜索",
      intro: "",
      reason: "",
      year: meta.releaseDate ? Number(meta.releaseDate.slice(0, 4)) || null : null,
      genre: meta.primaryGenreName ?? null,
      sourceUrl: meta.collectionViewUrl ?? null,
      artworkUrl: meta.artworkUrl100 ? meta.artworkUrl100.replace("100x100bb", "600x600bb") : null,
      itunesId: args.itunesId,
      tracks: songs.map((s, i) => ({
        n: i + 1,
        name: s.trackName ?? `Track ${i + 1}`,
        previewUrl: s.previewUrl ?? null,
        durationMs: s.trackTimeMillis ?? null,
        isPick: false,
      })),
    };
    externalCache.set(album.seedKey, album);
    return { album: withWanted(album) };
  },

  async toggleMark(args: { seedKey: string; wanted: boolean }): Promise<{ seedKey: string; wanted: boolean }> {
    const marks = loadMarks();
    delete marks[args.seedKey];
    marks[args.seedKey] = args.wanted;
    try {
      localStorage.setItem(MARKS_KEY, JSON.stringify(marks));
      const cached = externalCache.get(args.seedKey);
      if (cached && !POOL.some((a) => a.seedKey === args.seedKey)) {
        const list = loadExternalHearts().filter((a) => a.seedKey !== args.seedKey);
        if (args.wanted) list.unshift(cached);
        localStorage.setItem(EXTERNAL_KEY, JSON.stringify(list));
      }
    } catch { /* 忽略 */ }
    return { seedKey: args.seedKey, wanted: args.wanted };
  },
};

export type ApiResponse<A, K extends keyof A> = Awaited<ReturnType<A[K]>>;
export type ApiRequest<A, K extends keyof A> = Parameters<A[K]>[0];
