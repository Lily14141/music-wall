// 封面缓存：全应用共用一条预取队列。
//
// 145 张封面共约 6.4MB。策略分三层：
// 1. 首屏/邻居（now）：立即拉取并解码，解码后的位图留在 LRU 里
//    （上限 40 张，约 40MB 内），窗口卸载再挂载也不重解码、不白闪。
// 2. 焦点附近（decode）：排队低优先级拉取+解码进 LRU。
// 3. 全库：打开后空闲时低优先级把全部封面拉进浏览器 HTTP
//    缓存（只拉不解码，不占位图内存），之后翻到任何一张都
//    是本地命中。并发封顶 4；front/decode 任务不等空闲立即
//    泵（快速拖动目标不能等 idle 回调），全库预热才走空闲。
// 同一张封面全程只拉一次（fetched 去重），快速拖动时新目标
// 插队到队首（front），旧排队不堵路。

interface Job {
  src: string;
  decode: boolean;
  /** 拖动目标插队任务：手势暂停期也允许跑 */
  urgent?: boolean;
}

const fetched = new Set<string>();
const queued = new Set<string>();
const queue: Job[] = [];
/** 已解码位图 LRU：保留 Image 引用防回收，超限淘汰最旧的。 */
const decoded = new Map<string, HTMLImageElement>();
const DECODED_CAP = 28;
const MAX_PARALLEL = 3;
/** 加载失败次数：失败不标记 fetched，下次 warm 可重试，至多 2 次 */
const attempts = new Map<string, number>();
let active = 0;
let pumpScheduled = false;
/** 手势拖动中暂停后台预取，不跟手势抢主线程/解码；urgent 目标除外 */
let warmPaused = false;
export function setWarmPaused(paused: boolean) {
  if (warmPaused === paused) return;
  warmPaused = paused;
  if (!paused) pump();
}

function retainDecoded(src: string, img: HTMLImageElement) {
  decoded.delete(src);
  decoded.set(src, img);
  while (decoded.size > DECODED_CAP) {
    const oldest = decoded.keys().next().value;
    if (oldest === undefined) break;
    decoded.delete(oldest);
  }
}

function load(job: Job, done: () => void) {
  const img = new Image();
  img.decoding = "async";
  img.fetchPriority = "low";
  let finished = false;
  const finish = (ok: boolean) => {
    if (finished) return;
    finished = true;
    if (ok) fetched.add(job.src);
    else if ((attempts.get(job.src) ?? 0) >= 1) fetched.add(job.src);
    else attempts.set(job.src, (attempts.get(job.src) ?? 0) + 1);
    if (job.decode) {
      img
        .decode()
        .then(() => retainDecoded(job.src, img))
        .catch(() => {});
    }
    done();
  };
  img.onload = () => finish(true);
  img.onerror = () => finish(false);
  img.src = job.src;
  // 已在 HTTP 缓存里的图可能同步 complete，onload 不再触发
  if (img.complete && img.naturalWidth > 0) finish(true);
}

function pump() {
  pumpScheduled = false;
  while (active < MAX_PARALLEL && queue.length > 0) {
    // 拖动中只跑 urgent（手指落点附近），其余排队等松手
    const idx = warmPaused ? queue.findIndex((j) => j.urgent) : 0;
    if (idx < 0) return;
    const job = queue.splice(idx, 1)[0]!;
    queued.delete(job.src);
    if (fetched.has(job.src)) continue;
    active++;
    load(job, () => {
      active--;
      pump();
    });
  }
}

/** 低优先级任务等浏览器空闲再启动，不跟首屏/手势抢主线程与带宽。 */
function schedulePump() {
  if (pumpScheduled || active >= MAX_PARALLEL) return;
  pumpScheduled = true;
  const ric = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void;
    }
  ).requestIdleCallback;
  if (ric) ric(pump, { timeout: 900 });
  else window.setTimeout(pump, 200);
}

export interface WarmOptions {
  /** 拉取后解码并保留位图（焦点附近用） */
  decode?: boolean;
  /** 插队到队首（快速拖动的新目标用） */
  front?: boolean;
  /** 立即拉取不等空闲（首屏/播放器邻居用） */
  now?: boolean;
}

export function warmCover(src: string, opts: WarmOptions = {}) {
  if (!src) return;
  if (opts.decode) {
    const hit = decoded.get(src);
    if (hit) {
      retainDecoded(src, hit); // 摸一下 LRU，常用封面不被淘汰
      return;
    }
  }
  if (opts.now) {
    if (fetched.has(src) && !opts.decode) return;
    const img = new Image();
    img.decoding = "async";
    img.fetchPriority = "high";
    img.src = src;
    fetched.add(src);
    if (opts.decode) {
      img
        .decode()
        .then(() => retainDecoded(src, img))
        .catch(() => {});
    }
    return;
  }
  if (fetched.has(src) && !opts.decode) return;
  if (queued.has(src)) {
    // 已在排队：需要解码/插队时升级原任务，不重复入队
    const job = queue.find((j) => j.src === src);
    if (job) {
      if (opts.decode) job.decode = true;
      if (opts.front) {
        job.urgent = true;
        queue.splice(queue.indexOf(job), 1);
        queue.unshift(job);
      }
    }
    // 快速拖动/焦点邻居不等空闲（idle 最长拖 900ms），立即泵
    if (opts.front || opts.decode) pump();
    else schedulePump();
    return;
  }
  if (fetched.has(src) && opts.decode) {
    // 已拉取未解码：直接解码进 LRU（命中 HTTP 缓存，无网络）
    const img = new Image();
    img.decoding = "async";
    img.src = src;
    img
      .decode()
      .then(() => retainDecoded(src, img))
      .catch(() => {});
    return;
  }
  queued.add(src);
  const job: Job = { src, decode: Boolean(opts.decode), urgent: Boolean(opts.front) };
  if (opts.front) queue.unshift(job);
  else queue.push(job);
  if (opts.front || opts.decode) pump();
  else schedulePump();
}

export function warmCovers(srcs: (string | undefined)[], opts: WarmOptions = {}) {
  // front 插队时逆序 unshift，保持传入的优先顺序
  const list = srcs.filter((s): s is string => Boolean(s));
  if (opts.front) list.reverse();
  for (const src of list) warmCover(src, opts);
}
