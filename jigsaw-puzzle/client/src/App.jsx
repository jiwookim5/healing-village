import { useEffect, useState } from "react";
import ImagePicker from "./ImagePicker";
import PuzzleGame from "./PuzzleGame";
import Compendium from "./Compendium";

// When embedded as an iframe from healing-village's cave chest, the parent page already knows
// who's playing and which room to join — skip the nickname entry, but still let them pick a
// picture from the gallery themselves (whoever picks first decides it for both, since they're
// matched into the same room either way — see cavePick in api.js).
function useEmbedParams() {
  const params = new URLSearchParams(window.location.search);
  if (params.get("embed") !== "1") return null;
  return {
    nickname: params.get("nickname"),
    roomId: params.get("roomId"),
  };
}

export default function App() {
  const embed = useEmbedParams();
  const [nickname, setNickname] = useState("");
  const [enteredNickname, setEnteredNickname] = useState("");
  const [images, setImages] = useState([]); // populated by ImagePicker's own fetch; kept here just so we can look up the picked image's data
  const [picked, setPicked] = useState(null); // the full image object, once chosen
  const [view, setView] = useState("picker"); // picker | game | compendium

  if (embed) {
    if (!picked) {
      return (
        <div style={{ background: "#1b2430", minHeight: "100vh" }}>
          <ImagePicker
            nickname={embed.nickname}
            onImagesLoaded={setImages}
            onPick={(imageId) => {
              const img = images.find((i) => i.id === imageId);
              if (img) setPicked(img);
            }}
          />
        </div>
      );
    }
    return (
      <div style={{ background: "#1b2430", minHeight: "100vh" }}>
        <PuzzleGame nickname={embed.nickname} image={picked} roomId={embed.roomId} images={images} onBack={() => setPicked(null)} />
      </div>
    );
  }

  if (!enteredNickname) {
    return (
      <div style={{ padding: 24, color: "#eee" }}>
        <h2>닉네임을 입력하세요</h2>
        <input
          value={nickname}
          onChange={(e) => setNickname(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && nickname.trim() && setEnteredNickname(nickname.trim())}
          placeholder="닉네임"
        />
        <button onClick={() => nickname.trim() && setEnteredNickname(nickname.trim())}>입장</button>
      </div>
    );
  }

  return (
    <div style={{ background: "#1b2430", minHeight: "100vh" }}>
      {view === "picker" && (
        <ImagePicker
          nickname={enteredNickname}
          onImagesLoaded={setImages}
          onPick={(imageId) => {
            const img = images.find((i) => i.id === imageId);
            if (img) {
              setPicked(img);
              setView("game");
            }
          }}
          onShowCompendium={() => setView("compendium")}
        />
      )}
      {view === "game" && picked && (
        <PuzzleGame nickname={enteredNickname} image={picked} onBack={() => setView("picker")} />
      )}
      {view === "compendium" && <Compendium onBack={() => setView("picker")} />}
    </div>
  );
}
