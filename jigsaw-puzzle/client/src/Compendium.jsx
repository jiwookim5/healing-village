import { useEffect, useState } from "react";
import { getCompendium } from "./api";

export default function Compendium({ onBack }) {
  const [entries, setEntries] = useState([]);

  useEffect(() => {
    getCompendium().then(setEntries);
  }, []);

  return (
    <div style={{ padding: 24, color: "#eee" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h2>📖 퍼즐 도감</h2>
        <button onClick={onBack}>← 돌아가기</button>
      </div>
      {entries.length === 0 && <p style={{ opacity: 0.7 }}>아직 완성된 퍼즐이 없어요.</p>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: 16, marginTop: 16 }}>
        {entries.map((e) => (
          <div key={e.id} style={{ border: "1px solid #3a4a5c", borderRadius: 8, overflow: "hidden" }}>
            <img src={e.data_url} alt={e.name} style={{ width: "100%", height: 120, objectFit: "cover", display: "block" }} />
            <div style={{ padding: 8, fontSize: 13, background: "#222c38" }}>
              <div>{e.name}</div>
              <div style={{ opacity: 0.8 }}>
                {e.nickname_a} & {e.nickname_b}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
