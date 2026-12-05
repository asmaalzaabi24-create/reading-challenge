import { getStore } from "@netlify/blobs";
export const config = { path: "/api/*" };

const PIN = () => Netlify.env.get("TEACHER_PIN") || "2026";
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const bad = (m = "bad", s = 400) => J({ error: m }, s);
const clean = (s) => String(s || "").replace(/\//g, " ").slice(0, 60).trim();
const num = (v, max) => Math.max(0, Math.min(max, Number(v) || 0));
const isTeacher = (req, url) => (req.headers.get("x-pin") || url.searchParams.get("pin") || "") === PIN();

export default async (req) => {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/api\//, "");
  const m = req.method;
  const db = getStore({ name: "results", consistency: "strong" });
  const au = getStore({ name: "audio", consistency: "strong" });
  try {
    if (route === "login" && m === "POST") {
      const b = await req.json();
      return b.pin === PIN() ? J({ ok: 1 }) : bad("pin", 401);
    }
    if (route === "result" && m === "POST") {
      const b = await req.json(), n = clean(b.n), i = Math.floor(num(b.i, 3));
      if (!n) return bad();
      const key = `res/${n}/${i}`, old = await db.get(key, { type: "json" });
      await db.setJSON(key, {
        sec: old ? old.sec : num(b.sec, 36000),
        p: Math.max(old ? old.p : 0, num(b.p, 200)),
        rec: !!(b.rec || (old && old.rec)),
        a: num(b.a, 99) || 1,
        ts: old ? old.ts : Date.now(),
      });
      return J({ ok: 1 });
    }
    if (route === "parent" && m === "POST") {
      const b = await req.json(), n = clean(b.n);
      if (!n) return bad();
      await db.setJSON(`par/${n}`, { par: String(b.par || "").slice(0, 500), pd: String(b.pd || "").slice(0, 30) });
      return J({ ok: 1 });
    }
    if (route === "audio" && m === "POST") {
      const n = clean(url.searchParams.get("n")), i = Math.floor(num(url.searchParams.get("i"), 3));
      const buf = await req.arrayBuffer();
      if (!n || !buf.byteLength) return bad();
      if (buf.byteLength > 8 * 1024 * 1024) return bad("big", 413);
      await au.set(`${n}/${i}`, buf, { metadata: { type: req.headers.get("content-type") || "audio/webm" } });
      return J({ ok: 1 });
    }
    if (route === "audio" && m === "GET") {
      if (!isTeacher(req, url)) return bad("pin", 401);
      const n = clean(url.searchParams.get("n")), i = Math.floor(num(url.searchParams.get("i"), 3));
      const e = await au.getWithMetadata(`${n}/${i}`, { type: "arrayBuffer" });
      if (!e) return bad("none", 404);
      const buf = new Uint8Array(e.data), size = buf.length;
      const h = { "content-type": e.metadata.type || "audio/webm", "accept-ranges": "bytes", "cache-control": "private, max-age=3600" };
      const rg = /bytes=(\d*)-(\d*)/.exec(req.headers.get("range") || "");
      if (rg) {
        const s = rg[1] ? +rg[1] : 0, en = Math.min(rg[2] ? +rg[2] : size - 1, size - 1);
        return new Response(buf.slice(s, en + 1), { status: 206, headers: { ...h, "content-range": `bytes ${s}-${en}/${size}`, "content-length": String(en - s + 1) } });
      }
      return new Response(buf, { headers: { ...h, "content-length": String(size) } });
    }
    if (route === "praise" && m === "GET") {
      const n = clean(url.searchParams.get("n"));
      return J((await db.get(`pr/${n}`, { type: "json" })) || {});
    }
    if (route === "praise" && m === "POST") {
      if (!isTeacher(req, url)) return bad("pin", 401);
      const b = await req.json(), n = clean(b.n);
      if (!n) return bad();
      await db.setJSON(`pr/${n}`, b.p || {});
      return J({ ok: 1 });
    }
    if (route === "results" && m === "GET") {
      if (!isTeacher(req, url)) return bad("pin", 401);
      const keys = async (st, prefix) => (await st.list({ prefix })).blobs.map((x) => x.key);
      const [rk, pk, ck, ak] = await Promise.all([keys(db, "res/"), keys(db, "pr/"), keys(db, "par/"), keys(au, "")]);
      const rec = {}, pr = {}, aud = {};
      await Promise.all(rk.map(async (k) => {
        const [, n, i] = k.split("/"), v = await db.get(k, { type: "json" });
        if (v) (rec[n] ??= { s: {} }).s[i] = v;
      }));
      await Promise.all(ck.map(async (k) => {
        const n = k.slice(4), v = await db.get(k, { type: "json" });
        if (v) { (rec[n] ??= { s: {} }).par = v.par; rec[n].pd = v.pd; }
      }));
      await Promise.all(pk.map(async (k) => { pr[k.slice(3)] = (await db.get(k, { type: "json" })) || {}; }));
      ak.forEach((k) => { const [n, i] = k.split("/"); (aud[n] ??= {})[i] = true; });
      return J({ rec, pr, aud });
    }
    return bad("not found", 404);
  } catch (e) {
    return bad("server:" + (e && e.message ? e.message : e), 500);
  }
};
