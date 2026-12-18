import { useEffect, useMemo, useRef, useState } from "react";
import { pickImage, cavePick, connectSession } from "./api";
import PuzzleBoard, { cropHalf } from "./PuzzleBoard";

const HALF_FOR_SLOT = { a: "left", b: "right" };

// Renders the given half of `image.data_url` as a plain <img>-displayable data URL, for the big
// "here's what you need to solve" preview screens (not a puzzle board, just a picture).
function useHalfPreview(image, slot) {
  const [dataUrl, setDataUrl] = useState(null);
  useEffect(() => {
    if (!image || !slot) return;
    let cancelled = false;
    const img = new Image();
    img.src = image.data_url;
    img.onload = () => {
      if (cancelled) return;
      setDataUrl(cropHalf(img, HALF_FOR_SLOT[slot]).toDataURL());
    };
    return () => {
      cancelled = true;
    };
  }, [image, slot]);
  return dataUrl;
}

export default function PuzzleGame({ nickname, image, onBack, roomId, images }) {
  const [session, setSession] = useState(null);
  // In a cave room, whoever's cave-pick reaches the server first decides the image for both
  // players — if a partner already started the room with a different picture than the one we
  // clicked, swap to that one so both sides actually solve the same picture.
  const [resolvedImage, setResolvedImage] = useState(image);
  const [step, setStep] = useState("preview-full"); // preview-full -> preview-half -> board
  const [showingFriend, setShowingFriend] = useState(false);
  const [friendDump, setFriendDump] = useState(null);
  const [friendSolved, setFriendSolved] = useState(false);
  const [mySolved, setMySolved] = useState(false);
  const wsRef = useRef(null);
  // PuzzleBoard only reads its initialDump prop once, at mount — going to "사진 보기" and back
  // unmounts/remounts the board, so without this it would always come back from session.myProgress
  // (a stale snapshot from whenever the session was first fetched) instead of wherever the player
  // actually left off.
  const myDumpRef = useRef(null);

  useEffect(() => {
    let cancelled = false;

    const pick = roomId ? cavePick({ roomId, imageId: image.id, nickname }) : pickImage({ imageId: image.id, nickname });
    pick.then((s) => {
      if (cancelled) return;
      setSession(s);
      setFriendSolved(s.partnerDone);
      setMySolved(s.myDone);
      if (images && s.imageId !== image.id) {
        const match = images.find((i) => i.id === s.imageId);
        if (match) setResolvedImage(match);
      }

      const ws = connectSession(s.sessionId, s.mySlot);
      wsRef.current = ws;
      ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.type === "partner-joined") {
          setSession((prev) => (prev ? { ...prev, waiting: false, partnerNickname: msg.nickname } : prev));
        } else if (msg.type === "progress" || msg.type === "partner-progress") {
          setFriendDump(msg.dump);
        } else if (msg.type === "partner-solved" || msg.type === "both-solved") {
          setFriendSolved(true);
        }
        if (msg.type === "both-solved" && roomId) {
          window.parent?.postMessage({ type: "healing-village:puzzle-solved", roomId }, "*");
        }
      };
    });

    return () => {
      cancelled = true;
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image.id, nickname]);

  const myHalf = session ? HALF_FOR_SLOT[session.mySlot] : null;
  const previewFull = resolvedImage.data_url;
  const previewHalf = useHalfPreview(resolvedImage, session?.mySlot);

  const initialDump = useMemo(() => {
    if (!session?.myProgress) return null;
    try {
      return JSON.parse(session.myProgress);
    } catch {
      return null;
    }
  }, [session?.myProgress]);
  if (myDumpRef.current === null && initialDump) myDumpRef.current = initialDump;

  if (!session) return <div style={{ color: "#eee", padding: 24 }}>연결 중...</div>;

  const requestFriendProgress = () => {
    wsRef.current?.send(JSON.stringify({ type: "get-partner-progress" }));
  };

  if (step === "preview-full") {
    return (
      <Preview title="전체 그림" src={previewFull} onNext={() => setStep("preview-half")} nextLabel="내가 풀 절반 보기 →" />
    );
  }
  if (step === "preview-half") {
    return (
      <Preview
        title="내가 풀 절반"
        src={previewHalf}
        onNext={() => setStep("board")}
        nextLabel="퍼즐로 돌아가기 →"
        onBack={() => setStep("preview-full")}
      />
    );
  }

  return (
    <div style={{ padding: 16, color: "#eee" }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
        <button onClick={() => setStep("preview-half")}>🖼️ 사진 보기</button>
        <button onClick={onBack}>⬅️ 뒤로가기</button>
        <button
          onClick={() => {
            if (!showingFriend) requestFriendProgress();
            setShowingFriend((v) => !v);
          }}
          disabled={session.waiting}
        >
          👥 친구 퍼즐 보기{showingFriend ? " (끄기)" : ""}
        </button>
        <span style={{ marginLeft: 12, opacity: 0.8 }}>
          {session.waiting
            ? "파트너를 기다리는 중... (같은 그림을 다른 사람이 고르면 시작됩니다)"
            : `파트너: ${session.partnerNickname}${friendSolved ? " — 완성! 🎉" : ""}`}
        </span>
      </div>

      {mySolved && !showingFriend && (
        <div style={{ marginBottom: 12, padding: 10, background: "#2f6d3f", borderRadius: 6, fontWeight: "bold" }}>
          🎉 정답이에요! 내 절반을 완성했어요.
        </div>
      )}

      {showingFriend ? (
        friendDump ? (
          <PuzzleBoard
            key={`friend-${session.sessionId}`}
            imageSrc={resolvedImage.data_url}
            half={HALF_FOR_SLOT[session.mySlot === "a" ? "b" : "a"]}
            initialDump={friendDump}
            locked
          />
        ) : (
          <div>아직 친구가 조각을 움직이지 않았어요.</div>
        )
      ) : (
        <PuzzleBoard
          key={`${resolvedImage.id}-${session.mySlot}`}
          imageSrc={resolvedImage.data_url}
          half={myHalf}
          initialDump={myDumpRef.current}
          locked={session.waiting}
          onChange={(dump) => {
            // headbreaker's export() keeps mutating/referencing live piece objects — round-trip
            // through JSON so the ref holds a detached snapshot, same as what the server round-trips
            // through session.myProgress. Without this the re-imported board came up blank.
            myDumpRef.current = JSON.parse(JSON.stringify(dump));
            wsRef.current?.send(JSON.stringify({ type: "move", dump }));
          }}
          onSolved={() => {
            setMySolved(true);
            wsRef.current?.send(JSON.stringify({ type: "solved" }));
          }}
        />
      )}
    </div>
  );
}

function Preview({ title, src, onNext, nextLabel, onBack }) {
  return (
    <div style={{ padding: 24, color: "#eee", textAlign: "center" }}>
      <h3>{title}</h3>
      {src ? (
        <img src={src} alt={title} style={{ maxWidth: "50vw", maxHeight: "45vh", borderRadius: 8, border: "1px solid #3a4a5c" }} />
      ) : (
        <div>불러오는 중...</div>
      )}
      <div style={{ marginTop: 16, display: "flex", justifyContent: "center", gap: 8 }}>
        {onBack && <button onClick={onBack}>← 이전</button>}
        <button onClick={onNext} disabled={!src}>
          {nextLabel}
        </button>
      </div>
    </div>
  );
}
