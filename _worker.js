// Cloudflare Pages advanced mode worker.
// /dz/<deezer-track-id> 同源代理 Deezer 30 秒 preview：
// api.deezer.com / dzcdn 在部分国内网络不可达（皇牌空战整张
// dz 源点不开、只有 iTunes 的最后一首能播），走站点自身域名
// 与页面同 IP 段，点播同步起播。其余请求原样交给静态资产。
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/dz\/(\d{1,12})$/);
    if (!m) return env.ASSETS.fetch(request);
    const id = m[1];

    const cache = caches.default;
    const cacheKey = new Request(`${url.origin}/dz/${id}`, { method: "GET" });
    let full = await cache.match(cacheKey);
    if (!full) {
      const apiRes = await fetch(`https://api.deezer.com/track/${id}`, {
        headers: { accept: "application/json" },
      });
      if (!apiRes.ok) return new Response("deezer api error", { status: 502 });
      const data = await apiRes.json().catch(() => null);
      const preview = data && typeof data.preview === "string" ? data.preview : "";
      if (!preview) return new Response("no preview", { status: 404 });
      const audioRes = await fetch(preview);
      if (!audioRes.ok || !audioRes.body) {
        return new Response("preview fetch error", { status: 502 });
      }
      const buf = await audioRes.arrayBuffer();
      full = new Response(buf, {
        headers: {
          "content-type": audioRes.headers.get("content-type") || "audio/mpeg",
          "content-length": String(buf.byteLength),
          "accept-ranges": "bytes",
          "cache-control": "public, max-age=86400",
        },
      });
      // 边缘缓存一天：签名链 15 分钟过期也不怕，mp3 本体不变
      await cache.put(cacheKey, full.clone());
    }

    if (request.method === "HEAD") {
      return new Response(null, { headers: full.headers });
    }
    const range = request.headers.get("range");
    if (range) {
      const buf = await full.arrayBuffer();
      const mm = range.match(/bytes=(\d*)-(\d*)/);
      if (mm) {
        const start = mm[1] ? parseInt(mm[1], 10) : 0;
        const end = mm[2] ? Math.min(parseInt(mm[2], 10), buf.byteLength - 1) : buf.byteLength - 1;
        if (start <= end && start < buf.byteLength) {
          return new Response(buf.slice(start, end + 1), {
            status: 206,
            headers: {
              "content-type": full.headers.get("content-type") || "audio/mpeg",
              "content-length": String(end - start + 1),
              "content-range": `bytes ${start}-${end}/${buf.byteLength}`,
              "accept-ranges": "bytes",
              "cache-control": "public, max-age=86400",
            },
          });
        }
      }
    }
    return full;
  },
};
