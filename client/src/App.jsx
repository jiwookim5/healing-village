import { useState } from "react";
import Scene from "./Scene";
import House from "./House";
import "./App.css";

const SKIN_OPTIONS = ["#f2cc9e", "#c98b5e", "#8d5a3c", "#ffe0c2"];
const OUTFIT_OPTIONS = ["#5d8af0", "#f08a5d", "#6fb584", "#b07cd6"];
const HAT_OPTIONS = ["#d94d57", "#f0c75d", "#4d7fd9"];

function App() {
  const [nickname, setNickname] = useState("");
  const [joined, setJoined] = useState(false);
  const [inHouse, setInHouse] = useState(false);
  const [activeHouseId, setActiveHouseId] = useState(null);
  const [skin, setSkin] = useState(SKIN_OPTIONS[0]);
  const [outfit, setOutfit] = useState(OUTFIT_OPTIONS[0]);
  const [hat, setHat] = useState(false);
  const [hatColor, setHatColor] = useState(HAT_OPTIONS[0]);

  const appearance = { skin, outfit, hat, hatColor };

  if (!joined) {
    return (
      <div className="login">
        <h1>healing-village</h1>
        <p>닉네임을 입력하고 입장하세요</p>
        <input
          value={nickname}
          onChange={(e) => setNickname(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && nickname.trim() && setJoined(true)}
          placeholder="닉네임"
          maxLength={12}
        />

        <div className="swatch-row">
          <span className="swatch-label">피부</span>
          {SKIN_OPTIONS.map((c) => (
            <button
              key={c}
              className={`swatch ${skin === c ? "selected" : ""}`}
              style={{ background: c }}
              onClick={() => setSkin(c)}
            />
          ))}
        </div>

        <div className="swatch-row">
          <span className="swatch-label">옷</span>
          {OUTFIT_OPTIONS.map((c) => (
            <button
              key={c}
              className={`swatch ${outfit === c ? "selected" : ""}`}
              style={{ background: c }}
              onClick={() => setOutfit(c)}
            />
          ))}
        </div>

        <div className="swatch-row">
          <label className="swatch-label">
            <input type="checkbox" checked={hat} onChange={(e) => setHat(e.target.checked)} />
            모자
          </label>
          {HAT_OPTIONS.map((c) => (
            <button
              key={c}
              className={`swatch ${hatColor === c ? "selected" : ""}`}
              style={{ background: c }}
              onClick={() => setHatColor(c)}
            />
          ))}
        </div>

        <button disabled={!nickname.trim()} onClick={() => setJoined(true)}>
          입장하기
        </button>
      </div>
    );
  }

  if (inHouse)
    return (
      <House
        onExit={() => {
          setInHouse(false);
          setActiveHouseId(null);
        }}
        appearance={appearance}
        nickname={nickname}
        houseId={activeHouseId}
      />
    );

  return (
    <Scene
      nickname={nickname}
      appearance={appearance}
      onOpenHouse={(id) => {
        setActiveHouseId(id);
        setInHouse(true);
      }}
    />
  );
}

export default App;
