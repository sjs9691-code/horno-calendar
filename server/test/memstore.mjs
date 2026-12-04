// 테스트용 메모리 저장소 — Netlify Blobs 스토어에서 att.mjs가 쓰는 메서드만 흉내 낸다.
export function memStore(seed = {}) {
  const m = new Map(Object.entries(seed).map(([k, v]) => [k, typeof v === "string" || v instanceof ArrayBuffer ? v : JSON.stringify(v)]));
  return {
    m,
    async get(k, o = {}) {
      if (!m.has(k)) return null;
      const v = m.get(k);
      if (o.type === "json") return JSON.parse(v);
      if (o.type === "arrayBuffer") return v instanceof ArrayBuffer ? v : new TextEncoder().encode(v).buffer;
      return v;
    },
    async set(k, v) { m.set(k, v); },
    async setJSON(k, v) { m.set(k, JSON.stringify(v)); },
    async delete(k) { m.delete(k); },
    async list({ prefix = "" } = {}) {
      return { blobs: [...m.keys()].filter(k => k.startsWith(prefix)).sort().map(key => ({ key, etag: "x" })), directories: [] };
    }
  };
}
