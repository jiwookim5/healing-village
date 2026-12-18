const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:8787";
const WS_BASE = API_BASE.replace(/^http/, "ws");

async function json(method, path, body) {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

export const listImages = () => json("GET", "/api/images");
export const addImage = (payload) => json("POST", "/api/images", payload);
export const getCompendium = () => json("GET", "/api/compendium");
export const pickImage = (payload) => json("POST", "/api/pick", payload);
export const cavePick = (payload) => json("POST", "/api/cave-pick", payload);

export function connectSession(sessionId, slot) {
  return new WebSocket(`${WS_BASE}/api/ws?sessionId=${sessionId}&slot=${slot}`);
}
