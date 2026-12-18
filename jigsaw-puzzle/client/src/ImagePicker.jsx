import { useEffect, useRef, useState } from "react";
import { listImages, addImage as addImageApi } from "./api";

// Gallery + upload screen. Picking an image hands off to the caller (which calls /api/pick and
// transitions to the game screen) — this component only lists/adds images, it doesn't know
// anything about sessions/matchmaking.
export default function ImagePicker({ nickname, onPick, onShowCompendium, onImagesLoaded }) {
  const [images, setImages] = useState([]);
  const fileRef = useRef(null);

  const refresh = async () => {
    const list = await listImages();
    setImages(list);
    onImagesLoaded?.(list);
  };

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addImage = (file) => {
    const reader = new FileReader();
    reader.onload = async () => {
      await addImageApi({ name: file.name, dataUrl: reader.result, nickname });
      refresh();
    };
    reader.readAsDataURL(file);
  };

  return (
    <div style={{ padding: 24, color: "#eee" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h2>퍼즐 그림 고르기</h2>
        {onShowCompendium && <button onClick={onShowCompendium}>📖 퍼즐 도감</button>}
      </div>
      <p style={{ opacity: 0.8 }}>
        같은 그림을 다른 사람이 고르면 자동으로 짝이 되어 절반씩 나눠 풉니다. 혼자서는 시작할 수 없어요 — 파트너가
        올 때까지 기다려야 합니다.
      </p>

      <div style={{ display: "flex", gap: 16, marginTop: 16, overflowX: "auto", paddingBottom: 8 }}>
        {images.map((img) => (
          <button
            key={img.id}
            onClick={() => onPick(img.id)}
            style={{
              flex: "0 0 220px",
              padding: 0,
              border: "2px solid #3a4a5c",
              borderRadius: 8,
              overflow: "hidden",
              cursor: "pointer",
              background: "none",
            }}
          >
            <img src={img.data_url} alt={img.name} style={{ width: "100%", height: 150, objectFit: "cover", display: "block" }} />
            <div style={{ padding: 6, fontSize: 12, background: "#222c38" }}>{img.name}</div>
          </button>
        ))}

        <label
          style={{
            flex: "0 0 220px",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            height: 180,
            border: "2px dashed #5b7aa6",
            borderRadius: 8,
            cursor: "pointer",
            background: "rgba(91, 122, 166, 0.15)",
          }}
        >
          <span style={{ fontSize: 28 }}>＋</span>
          <span>그림 추가</span>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={(e) => e.target.files[0] && addImage(e.target.files[0])}
          />
        </label>
      </div>
    </div>
  );
}
