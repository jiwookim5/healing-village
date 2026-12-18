import { useEffect, useState } from "react";
import { socket } from "./socket";

// jigsaw-puzzle is a separately-deployed Cloudflare app (its own Workers API + D1 + Durable
// Objects, see jigsaw-puzzle/) — embedded here as an iframe rather than ported into this
// codebase, so the two projects can keep evolving independently.
const PUZZLE_URL = "https://jigsaw-puzzle.kimjiwoo8684.workers.dev";

export default function PuzzleOverlay({ nickname }) {
  const [session, setSession] = useState(null); // { chestId, roomId }

  useEffect(() => {
    const onStart = (s) => setSession(s);
    const onNeedParty = () => alert("이 보물상자는 협동 장치를 먼저 함께 작동시켜야 열 수 있어요.");
    socket.on("cave:puzzle-start", onStart);
    socket.on("cave:puzzle-need-party", onNeedParty);
    return () => {
      socket.off("cave:puzzle-start", onStart);
      socket.off("cave:puzzle-need-party", onNeedParty);
    };
  }, []);

  useEffect(() => {
    if (!session) return;
    const onMessage = (event) => {
      if (event.data?.type === "healing-village:puzzle-solved" && event.data.roomId === session.roomId) {
        socket.emit("cave:puzzle-solved", { chestId: session.chestId });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [session]);

  if (!session) return null;

  const src = `${PUZZLE_URL}/?embed=1&nickname=${encodeURIComponent(nickname)}&roomId=${encodeURIComponent(session.roomId)}`;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.75)",
        zIndex: 1000,
        display: "flex",
        flexDirection: "column",
      }}
    >
      <div style={{ display: "flex", justifyContent: "flex-end", padding: 8 }}>
        <button onClick={() => setSession(null)}>✕ 닫기</button>
      </div>
      <iframe
        title="jigsaw-puzzle"
        src={src}
        style={{ flex: 1, border: "none", background: "#1b2430" }}
      />
    </div>
  );
}
