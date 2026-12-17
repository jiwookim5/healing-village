import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls, useTexture, Text } from "@react-three/drei";
import * as THREE from "three";
import { GradientSky, Character } from "./Shared";
import { keys, SPEED, bindMovementKeys } from "./world";
import { SERVER_URL, socket } from "./socket";
import { Component, Suspense, useEffect, useRef, useState } from "react";

// Two-room footprint mirroring the exterior's two attached boxes (main house + the old garage),
// both sharing the same depth so the dividing wall is a single straight line — a door-width gap
// in that line is the only opening between them, no partial-wall math needed.
const WALL_HEIGHT = 7;
const PLAYER_MARGIN = 0.6;
// How close to the divider's center line counts as "hitting" it, in each direction.
const DIVIDER_THICKNESS = 0.4;
const MAIN = { minX: -9, maxX: 9, minZ: -8, maxZ: 8 };
const SIDE = { minX: 9, maxX: 19, minZ: -8, maxZ: 8 };
const DOOR = { minZ: -2, maxZ: 2 };
const ROOM_CENTER = { x: (MAIN.minX + SIDE.maxX) / 2, z: 0 };
// Keep ids in sync with VALID_WALL_COLOR_IDS / VALID_FLOOR_COLOR_IDS / VALID_WALL_SURFACES /
// VALID_FLOOR_SURFACES in server/index.js. Each wall and each room's floor is colored
// independently now (not one wallpaper/floor-style for the whole house), so there's a palette per
// surface *type* and a separate list of which surfaces exist.
const WALL_COLOR_PALETTE = [
  { id: "cream", label: "크림", color: "#f6ece0" },
  { id: "sage", label: "세이지", color: "#dce5d6" },
  { id: "blush", label: "블러쉬", color: "#f2dede" },
  { id: "slate", label: "슬레이트", color: "#cfd6dc" },
  { id: "charcoal", label: "차콜", color: "#4a4542" },
];
const FLOOR_COLOR_PALETTE = [
  { id: "oak", label: "오크", color: "#8a6b4f" },
  { id: "walnut", label: "월넛", color: "#5a3c28" },
  { id: "ash", label: "애쉬", color: "#c9bfa8" },
  { id: "birch", label: "버치", color: "#e8ded0" },
  { id: "tile", label: "타일", color: "#8f9aa0" },
  { id: "slateTile", label: "슬레이트타일", color: "#b7bfc4" },
];
const WALL_SURFACES = [
  { id: "N", label: "뒤쪽 벽" },
  { id: "S", label: "앞쪽 벽" },
  { id: "W", label: "왼쪽 벽" },
  { id: "E", label: "오른쪽 벽" },
  { id: "divider", label: "가운데 벽" },
];
const FLOOR_SURFACES = [
  { id: "main", label: "큰 방 바닥" },
  { id: "side", label: "작은 방 바닥" },
];
const DEFAULT_WALL_COLORS = { N: "cream", S: "cream", W: "cream", E: "cream", divider: "cream" };
const DEFAULT_FLOOR_COLORS = { main: "oak", side: "oak" };
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
// A surface's stored value doubles as either a palette id or a raw "#rrggbb" typed in directly.
function resolveColor(palette, value) {
  if (HEX_COLOR.test(value)) return value;
  return (palette.find((p) => p.id === value) || palette[0]).color;
}

const FURNITURE_MARGIN = 1.0;
const WINDOW_MARGIN = 0.9;

// Edge definition: a baseboard + top molding strip along every wall, plus a corner post at each
// outer corner — thin boxes in the same low-poly style as the furniture, not a shader/outline
// effect, so the wall/floor and wall/wall joins read clearly without any new rendering technique.
const BASEBOARD_HEIGHT = 0.3;
const TOP_MOLDING_HEIGHT = 0.22;
const TRIM_THICKNESS = 0.12;
const TRIM_COLOR = "#5a4632";
const CORNER_POST_SIZE = 0.24;
const POST_COLOR = TRIM_COLOR;

// Each outer corner is shared by two walls — its post should only vanish once BOTH of those walls
// are hidden (the typical camera angle hides two *adjacent* walls, leaving each other corner still
// framing one visible wall).
const CORNERS = [
  { id: "corner-NW", x: MAIN.minX, z: MAIN.minZ, walls: ["N", "W"] },
  { id: "corner-NE", x: SIDE.maxX, z: MAIN.minZ, walls: ["N", "E"] },
  { id: "corner-SE", x: SIDE.maxX, z: MAIN.maxZ, walls: ["S", "E"] },
  { id: "corner-SW", x: MAIN.minX, z: MAIN.maxZ, walls: ["S", "W"] },
];
// Frame the doorway itself — always visible, same as the divider wall it belongs to.
const DOOR_POSTS = [
  { id: "door-post-1", x: MAIN.maxX, z: DOOR.minZ },
  { id: "door-post-2", x: MAIN.maxX, z: DOOR.maxZ },
];

// The outer perimeter is just one big rectangle (MAIN ∪ SIDE) — these 4 walls are the only ones
// that ever get hidden by the dollhouse camera-facing check. `axis` is which coordinate varies
// along the wall's length; (nx, nz) is its outward-facing normal.
const EXTERIOR_WALLS = [
  { id: "N", axis: "x", from: MAIN.minX, to: SIDE.maxX, fixed: MAIN.minZ, nx: 0, nz: -1 },
  { id: "S", axis: "x", from: MAIN.minX, to: SIDE.maxX, fixed: MAIN.maxZ, nx: 0, nz: 1 },
  { id: "W", axis: "z", from: MAIN.minZ, to: MAIN.maxZ, fixed: MAIN.minX, nx: -1, nz: 0 },
  { id: "E", axis: "z", from: SIDE.minZ, to: SIDE.maxZ, fixed: SIDE.maxX, nx: 1, nz: 0 },
];

const ITEM_TYPES = {
  sofa: { label: "소파", size: [1.6, 0.7, 0.7], color: "#5d8af0" },
  bed: { label: "침대", size: [1.4, 0.5, 2.0], color: "#f2a6c2" },
  table: { label: "테이블", size: [1.0, 0.5, 1.0], color: "#8a5a3c" },
  shelf: { label: "책장", size: [1.2, 1.6, 0.4], color: "#5a3c28" },
  plant: { label: "화분", size: [0.5, 0.9, 0.5], color: "#4caf6b" },
  lamp: { label: "램프", size: [0.35, 1.2, 0.35], color: "#f0c75d" },
};

const WALL_ITEM_TYPES = {
  window: { label: "창문", width: 1.4, height: 1.1, color: "#bfe3fb" },
};

// Sidebar display only — purely decorative glyphs for the item grid.
const ITEM_ICONS = { sofa: "🛋️", bed: "🛏️", table: "🪑", shelf: "📚", plant: "🪴", lamp: "💡" };
const WALL_ITEM_LABELS = { window: "창문", record: "음반", photo: "사진", neon: "네온사인", ticker: "방문자 전광판", guestbook: "방명록" };
const WALL_ITEM_ICONS = { window: "🪟", record: "💿", photo: "🖼️", neon: "✨", ticker: "📰", guestbook: "📖" };

function selectedItemLabel(item) {
  if (!item) return "";
  if (item.kind !== "wall") return ITEM_TYPES[item.type]?.label || item.type;
  return WALL_ITEM_LABELS[item.type] || item.type;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const wallLength = (wall) => wall.to - wall.from;

// The divider is the only interior obstacle — the outer boundary is a single rectangle (MAIN and
// SIDE share the same z-range), so walking collision is just "stay in that rectangle" plus "don't
// cross the divider's solid segments" (the doorway gap is open).
function blockedByDivider(x, z) {
  return Math.abs(x - MAIN.maxX) < DIVIDER_THICKNESS && (z < DOOR.minZ || z > DOOR.maxZ);
}

function wallWorldPos(wall, t, offset = 0) {
  const coord = wall.from + t * (wall.to - wall.from);
  const ox = wall.nx * offset;
  const oz = wall.nz * offset;
  return wall.axis === "x" ? [coord + ox, wall.fixed + oz] : [wall.fixed + ox, coord + oz];
}

function clampRect(x, z, rect, margin) {
  return [clamp(x, rect.minX + margin, rect.maxX - margin), clamp(z, rect.minZ + margin, rect.maxZ - margin)];
}

// The floor plan is two rectangles, not one — clamp into whichever rectangle is the closer fit
// for a given point, so dragging across the doorway naturally lands in the other room.
function clampToRoom(x, z) {
  const [mx, mz] = clampRect(x, z, MAIN, FURNITURE_MARGIN);
  const [sx, sz] = clampRect(x, z, SIDE, FURNITURE_MARGIN);
  const dm = Math.hypot(x - mx, z - mz);
  const ds = Math.hypot(x - sx, z - sz);
  return dm <= ds ? [mx, mz] : [sx, sz];
}

function Floor({ rect, color }) {
  const w = rect.maxX - rect.minX;
  const d = rect.maxZ - rect.minZ;
  const cx = (rect.minX + rect.maxX) / 2;
  const cz = (rect.minZ + rect.maxZ) / 2;
  return (
    <mesh position={[cx, 0, cz]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <planeGeometry args={[w, d]} />
      <meshStandardMaterial color={color} flatShading />
    </mesh>
  );
}

// Baseboard (floor join) + top molding (open-top edge) along one wall segment, box-shaped so its
// orientation falls straight out of axis-aligned dimensions — no rotation math needed like the
// wall plane itself requires.
function trimBoxArgs(axis, length, thickness) {
  return axis === "x" ? [length, thickness, TRIM_THICKNESS] : [TRIM_THICKNESS, thickness, length];
}

function WallTrim({ wall, trimRef }) {
  const length = wallLength(wall);
  const [cx, cz] = wallWorldPos(wall, 0.5);
  return (
    <group ref={trimRef}>
      <mesh position={[cx, BASEBOARD_HEIGHT / 2, cz]} castShadow>
        <boxGeometry args={trimBoxArgs(wall.axis, length, BASEBOARD_HEIGHT)} />
        <meshStandardMaterial color={TRIM_COLOR} />
      </mesh>
      <mesh position={[cx, WALL_HEIGHT - TOP_MOLDING_HEIGHT / 2, cz]}>
        <boxGeometry args={trimBoxArgs(wall.axis, length, TOP_MOLDING_HEIGHT)} />
        <meshStandardMaterial color={TRIM_COLOR} />
      </mesh>
    </group>
  );
}

function CornerPost({ x, z, postRef }) {
  return (
    <mesh ref={postRef} position={[x, WALL_HEIGHT / 2, z]} castShadow>
      <boxGeometry args={[CORNER_POST_SIZE, WALL_HEIGHT, CORNER_POST_SIZE]} />
      <meshStandardMaterial color={POST_COLOR} />
    </mesh>
  );
}

// The interior divider (with the doorway gap) is always visible — only the outer perimeter
// toggles with the camera, so the two rooms stay readable as "one house" from every angle.
function DividerWall({ color }) {
  const segments = [
    { from: MAIN.minZ, to: DOOR.minZ },
    { from: DOOR.maxZ, to: MAIN.maxZ },
  ];
  return (
    <>
      {segments.map((s, i) => {
        const length = s.to - s.from;
        const cz = (s.from + s.to) / 2;
        return (
          <mesh key={i} position={[MAIN.maxX, WALL_HEIGHT / 2, cz]} rotation={[0, Math.PI / 2, 0]} receiveShadow>
            <planeGeometry args={[length, WALL_HEIGHT]} />
            <meshStandardMaterial color={color} side={2} />
          </mesh>
        );
      })}
      {segments.map((s, i) => (
        <WallTrim key={i} wall={{ id: `divider-${i}`, axis: "z", from: s.from, to: s.to, fixed: MAIN.maxX, nx: 1, nz: 0 }} trimRef={() => {}} />
      ))}
      {DOOR_POSTS.map((p) => (
        <CornerPost key={p.id} x={p.x} z={p.z} postRef={() => {}} />
      ))}
    </>
  );
}

// `placing` covers any wall-mounted item currently being placed (window, record, ...future ones) —
// `onPlaceAt` is the parent's dispatch to whichever one is actually pending.
function ExteriorWall({ wall, wallRef, color, placing, isDragTarget, onPlaceAt, onDragWallItem, onStopDrag }) {
  const length = wallLength(wall);
  const [cx, cz] = wallWorldPos(wall, 0.5);
  const rotationY = Math.atan2(wall.nx, wall.nz);
  return (
    <mesh
      ref={wallRef}
      position={[cx, WALL_HEIGHT / 2, cz]}
      rotation={[0, rotationY, 0]}
      receiveShadow
      onClick={(e) => {
        if (!e.object.visible || !placing) return;
        e.stopPropagation();
        onPlaceAt(wall, e.point);
      }}
      onPointerMove={(e) => {
        if (!e.object.visible || !isDragTarget) return;
        e.stopPropagation();
        onDragWallItem(wall, e.point);
      }}
      onPointerUp={onStopDrag}
      onPointerLeave={onStopDrag}
    >
      <planeGeometry args={[length, WALL_HEIGHT]} />
      <meshStandardMaterial color={color} side={2} />
    </mesh>
  );
}

// Hides whichever 1-2 of the 4 outer walls currently face the camera, so orbiting the house
// always reads as a cutaway dollhouse instead of a sealed box. Windows are mounted on a wall, so
// they're hidden right along with it — otherwise a window on a hidden wall is left floating with
// nothing behind it.
function DollhouseWalls({ wallRefs, trimRefs, cornerRefs, windowRefs, active }) {
  useFrame((state) => {
    const cam = state.camera;
    const tx = cam.position.x - ROOM_CENTER.x;
    const tz = cam.position.z - ROOM_CENTER.z;
    const visibleByWall = {};
    for (const wall of EXTERIOR_WALLS) {
      // Walking inside the room wants a normal enclosed space, not a cutaway — only the orbiting
      // decorate view hides the camera-facing walls.
      const v = !active || wall.nx * tx + wall.nz * tz <= 0;
      visibleByWall[wall.id] = v;
      const mesh = wallRefs.current[wall.id];
      if (mesh) mesh.visible = v;
      const trim = trimRefs.current[wall.id];
      if (trim) trim.visible = v;
    }
    for (const key in windowRefs.current) {
      const entry = windowRefs.current[key];
      if (entry) entry.mesh.visible = visibleByWall[entry.wallId] ?? true;
    }
    for (const corner of CORNERS) {
      const mesh = cornerRefs.current[corner.id];
      if (mesh) mesh.visible = corner.walls.some((id) => visibleByWall[id]);
    }
  });
  return null;
}

function FurnitureItem({ item, selected, editable, onSelectDrag }) {
  const def = ITEM_TYPES[item.type];
  if (!def) return null;
  const [w, h, d] = def.size;
  return (
    <mesh
      position={[item.x, h / 2, item.z]}
      rotation={[0, item.rotY, 0]}
      castShadow
      receiveShadow
      onPointerDown={(e) => {
        if (!editable) return;
        e.stopPropagation();
        onSelectDrag(item.id);
      }}
    >
      <boxGeometry args={[w, h, d]} />
      <meshStandardMaterial color={def.color} emissive={selected ? "#ffffff" : "#000000"} emissiveIntensity={selected ? 0.25 : 0} />
    </mesh>
  );
}

function WindowItem({ item, wall, selected, editable, onSelectDrag, windowRefs }) {
  const def = WALL_ITEM_TYPES[item.type];
  if (!def || !wall) return null;
  const [x, z] = wallWorldPos(wall, item.t, -0.03);
  const rotationY = Math.atan2(wall.nx, wall.nz);
  return (
    <mesh
      ref={(m) => {
        if (m) windowRefs.current[item.id] = { mesh: m, wallId: item.wallId };
        else delete windowRefs.current[item.id];
      }}
      position={[x, item.y ?? 1.4, z]}
      rotation={[0, rotationY, 0]}
      onPointerDown={(e) => {
        if (!editable || !e.object.visible) return;
        e.stopPropagation();
        onSelectDrag(item.id);
      }}
    >
      <planeGeometry args={[def.width, def.height]} />
      <meshStandardMaterial
        color={def.color}
        emissive={selected ? "#ffffff" : "#000000"}
        emissiveIntensity={selected ? 0.3 : 0}
        side={2}
      />
    </mesh>
  );
}

// Sized to fill nearly the full wall height: cover art on top, title/artist stacked below it,
// the whole block vertically centered between the baseboard and the top molding. `scale` is
// user-adjustable per item (default 1), so every size-dependent number below is computed from the
// item's actual size rather than being a fixed constant.
const RECORD_SIZE = 5.0;
const RECORD_TEXT_HEIGHT = 0.75;
const RECORD_GAP = 0.25;
const RECORD_WALL_CENTER_Y = (BASEBOARD_HEIGHT + (WALL_HEIGHT - TOP_MOLDING_HEIGHT)) / 2;
const RECORD_SCALE_MIN = 0.5;
const RECORD_SCALE_MAX = 1.8;
const RECORD_SCALE_STEP = 0.15;

function recordLayout(size, centerY) {
  const blockHeight = size + RECORD_GAP + RECORD_TEXT_HEIGHT;
  return {
    imageY: centerY + blockHeight / 2 - size / 2,
    textY: centerY - blockHeight / 2 + RECORD_TEXT_HEIGHT / 2,
  };
}

function recordBlockHeight(scale = 1) {
  return RECORD_SIZE * scale + RECORD_GAP + RECORD_TEXT_HEIGHT;
}

// Half the cover's own (possibly scaled-up) width, plus clearance, so it can't be dragged past a
// corner — used both while placing and while dragging an existing one.
function recordMargin(scale = 1) {
  return (RECORD_SIZE * scale) / 2 + 0.4;
}

// A wall-mounted album cover (picked via song search, not part of WALL_ITEM_TYPES since each one
// carries its own title/artist/artwork rather than a fixed appearance). Clicking it always toggles
// the 30s preview — for any visitor, not just the owner — separate from onPointerDown's
// select-for-editing, which only does anything when editable.
function RecordItem({ item, wall, selected, isPlaying, editable, onSelectDrag, onTogglePlay, windowRefs }) {
  const texture = useTexture(item.artworkUrl);
  if (!wall) return null;
  const size = RECORD_SIZE * (item.scale ?? 1);
  const { imageY, textY } = recordLayout(size, item.y ?? RECORD_WALL_CENTER_Y);
  const [x, z] = wallWorldPos(wall, item.t, -0.03);
  // +π from the window/wall convention: those are flat-colored so facing direction never showed,
  // but a photo/text is readable from only one side, and this is the one actually facing the room.
  const rotationY = Math.atan2(wall.nx, wall.nz) + Math.PI;
  const frameColor = isPlaying ? "#5d8af0" : selected ? "#f0c75d" : TRIM_COLOR;
  return (
    <group
      ref={(m) => {
        if (m) windowRefs.current[item.id] = { mesh: m, wallId: item.wallId };
        else delete windowRefs.current[item.id];
      }}
      position={[x, 0, z]}
      rotation={[0, rotationY, 0]}
      onPointerDown={(e) => {
        if (!editable) return;
        e.stopPropagation();
        onSelectDrag(item.id);
      }}
      onClick={(e) => {
        e.stopPropagation();
        onTogglePlay(item);
      }}
    >
      <mesh position={[0, imageY, -0.01]}>
        <planeGeometry args={[size + 0.16, size + 0.16]} />
        <meshBasicMaterial color={frameColor} side={2} />
      </mesh>
      <mesh position={[0, imageY, 0.01]}>
        <planeGeometry args={[size, size]} />
        <meshBasicMaterial map={texture} side={2} toneMapped={false} />
      </mesh>
      <Text
        position={[0, textY + RECORD_TEXT_HEIGHT * 0.2, 0]}
        fontSize={0.32}
        color="#2a2420"
        anchorX="center"
        anchorY="middle"
        maxWidth={size + 0.4}
        textAlign="center"
      >
        {item.trackName}
      </Text>
      <Text
        position={[0, textY - RECORD_TEXT_HEIGHT * 0.3, 0]}
        fontSize={0.24}
        color="#6b6058"
        anchorX="center"
        anchorY="middle"
        maxWidth={size + 0.4}
        textAlign="center"
      >
        {item.artistName}
      </Text>
    </group>
  );
}

// A guestbook is a fixed fixture, not something placed from the palette — every house gets one by
// default (see the effect in House that synthesizes it if missing) and it can never be deleted,
// only repositioned. Same full-wall-height sizing as the record, so the two read as one family of
// wall fixture.
const GUESTBOOK_WIDTH = 3.4;
const GUESTBOOK_HEIGHT = RECORD_SIZE + RECORD_GAP + RECORD_TEXT_HEIGHT;
const GUESTBOOK_MARGIN = GUESTBOOK_WIDTH / 2 + 0.4;

function GuestbookItem({ item, wall, selected, editable, onSelectDrag, onOpen, windowRefs }) {
  if (!wall) return null;
  const [x, z] = wallWorldPos(wall, item.t, -0.03);
  const rotationY = Math.atan2(wall.nx, wall.nz) + Math.PI;
  const borderColor = selected ? "#f0c75d" : TRIM_COLOR;
  const entryCount = item.entries?.length || 0;
  return (
    <group
      ref={(m) => {
        if (m) windowRefs.current[item.id] = { mesh: m, wallId: item.wallId };
        else delete windowRefs.current[item.id];
      }}
      position={[x, 0, z]}
      rotation={[0, rotationY, 0]}
      onPointerDown={(e) => {
        if (!editable) return;
        e.stopPropagation();
        onSelectDrag(item.id);
      }}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(item);
      }}
    >
      <mesh position={[0, item.y ?? RECORD_WALL_CENTER_Y, -0.01]}>
        <planeGeometry args={[GUESTBOOK_WIDTH + 0.16, GUESTBOOK_HEIGHT + 0.16]} />
        <meshBasicMaterial color={borderColor} side={2} />
      </mesh>
      <mesh position={[0, item.y ?? RECORD_WALL_CENTER_Y, 0.01]}>
        <planeGeometry args={[GUESTBOOK_WIDTH, GUESTBOOK_HEIGHT]} />
        <meshBasicMaterial color="#e8d9bd" side={2} toneMapped={false} />
      </mesh>
      <Text
        position={[0, (item.y ?? RECORD_WALL_CENTER_Y) + GUESTBOOK_HEIGHT / 2 - 0.55, 0.02]}
        fontSize={0.4}
        color="#4a3326"
        anchorX="center"
        anchorY="middle"
      >
        방명록
      </Text>
      <Text
        position={[0, (item.y ?? RECORD_WALL_CENTER_Y) - GUESTBOOK_HEIGHT / 2 + 0.45, 0.02]}
        fontSize={0.22}
        color="#7a6a52"
        anchorX="center"
        anchorY="middle"
        maxWidth={GUESTBOOK_WIDTH - 0.3}
        textAlign="center"
      >
        {entryCount > 0 ? `${entryCount}개의 글 · 클릭해서 보기` : "클릭해서 글 남기기"}
      </Text>
    </group>
  );
}

// A scrolling marquee of the guestbook's own entries — no data of its own, so unlike every other
// wall item it's rendered from a prop (`entries`, read live off the guestbook item by the parent)
// rather than anything stored on this item itself.
const TICKER_WIDTH = 4.2;
const TICKER_HEIGHT = 0.6;
const TICKER_FONT_SIZE = 0.26;
const TICKER_SPEED = 1.4; // world units per second

function tickerMargin(scale = 1) {
  return (TICKER_WIDTH * scale) / 2 + 0.4;
}

function TickerItem({ item, wall, selected, editable, onSelectDrag, windowRefs, entries }) {
  const textRef = useRef();
  if (!wall) return null;
  const size = TICKER_WIDTH * (item.scale ?? 1);
  const height = TICKER_HEIGHT * (item.scale ?? 1);
  const [x, z] = wallWorldPos(wall, item.t, -0.03);
  const rotationY = Math.atan2(wall.nx, wall.nz) + Math.PI;
  const borderColor = selected ? "#f0c75d" : TRIM_COLOR;
  const message =
    entries.length === 0
      ? "방명록에 아직 글이 없어요 — 첫 글을 남겨보세요!"
      : entries
          .slice(-6)
          .map((e) => `${e.nickname}: ${e.text}`)
          .join("      ·      ");
  // No API to measure troika's actual rendered text width before it syncs, so this is an estimate
  // (avg glyph width ≈ 0.58× font size) — close enough that the wrap-around isn't noticeable.
  const estimatedWidth = message.length * TICKER_FONT_SIZE * 0.58;

  useFrame((_, delta) => {
    if (!textRef.current) return;
    textRef.current.position.x -= delta * TICKER_SPEED;
    if (textRef.current.position.x < -estimatedWidth) textRef.current.position.x = size / 2;
  });

  return (
    <group
      ref={(m) => {
        if (m) windowRefs.current[item.id] = { mesh: m, wallId: item.wallId };
        else delete windowRefs.current[item.id];
      }}
      position={[x, item.y ?? RECORD_WALL_CENTER_Y, z]}
      rotation={[0, rotationY, 0]}
      onPointerDown={(e) => {
        if (!editable) return;
        e.stopPropagation();
        onSelectDrag(item.id);
      }}
    >
      <mesh position={[0, 0, -0.01]}>
        <planeGeometry args={[size, height]} />
        <meshBasicMaterial color={borderColor} side={2} />
      </mesh>
      <mesh position={[0, 0, 0]}>
        <planeGeometry args={[size - 0.08, height - 0.08]} />
        <meshBasicMaterial color="#1a1a1a" side={2} />
      </mesh>
      <group>
        <Text
          ref={textRef}
          position={[size / 2, 0, 0.01]}
          fontSize={TICKER_FONT_SIZE}
          color="#f0c75d"
          anchorX="left"
          anchorY="middle"
          toneMapped={false}
        >
          {message}
        </Text>
      </group>
    </group>
  );
}

// A user-supplied image (by URL, not upload) framed like the record cover — same resize range,
// same wall-mount mechanics, just no title/artist text underneath and no click-to-play.
const PHOTO_SIZE = 4.5;

function photoMargin(scale = 1) {
  return (PHOTO_SIZE * scale) / 2 + 0.4;
}

// A bad or CORS-blocked URL makes useTexture's loader reject, not just stay pending — Suspense
// alone only covers the pending state, so without this boundary one broken photo URL would crash
// the whole decorate view (confirmed: it did, during testing). The boundary scopes the crash to
// just this one image plane, swapping in a text placeholder instead.
class ImageErrorBoundary extends Component {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

function PhotoImagePlane({ imageUrl, size, y = 0 }) {
  const texture = useTexture(imageUrl);
  return (
    <mesh position={[0, y, 0.01]}>
      <planeGeometry args={[size, size]} />
      <meshBasicMaterial map={texture} side={2} toneMapped={false} />
    </mesh>
  );
}

// One URL behaves exactly like the old single photo frame; more than one auto-advances every few
// seconds — same item type either way, so "사진 액자" and "슬라이드쇼" aren't two separate
// features to maintain, just one with 1 vs. many images.
const SLIDESHOW_INTERVAL_MS = 4000;

function PhotoItem({ item, wall, selected, editable, onSelectDrag, windowRefs }) {
  const urls = item.imageUrls?.length ? item.imageUrls : ["#"];
  const [index, setIndex] = useState(0);

  useEffect(() => {
    setIndex(0);
    if (urls.length <= 1) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % urls.length), SLIDESHOW_INTERVAL_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urls.length]);

  if (!wall) return null;
  const size = PHOTO_SIZE * (item.scale ?? 1);
  const [x, z] = wallWorldPos(wall, item.t, -0.03);
  const rotationY = Math.atan2(wall.nx, wall.nz) + Math.PI;
  const frameColor = selected ? "#f0c75d" : TRIM_COLOR;
  return (
    <group
      ref={(m) => {
        if (m) windowRefs.current[item.id] = { mesh: m, wallId: item.wallId };
        else delete windowRefs.current[item.id];
      }}
      position={[x, item.y ?? RECORD_WALL_CENTER_Y, z]}
      rotation={[0, rotationY, 0]}
      onPointerDown={(e) => {
        if (!editable) return;
        e.stopPropagation();
        onSelectDrag(item.id);
      }}
    >
      <mesh position={[0, 0, -0.01]}>
        <planeGeometry args={[size + 0.16, size + 0.16]} />
        <meshBasicMaterial color={frameColor} side={2} />
      </mesh>
      {/* Keyed by the slide's own URL so switching slides resets ImageErrorBoundary — otherwise
          one broken slide early in the list would leave every later (working) slide stuck showing
          the same cached error fallback forever. */}
      <ImageErrorBoundary
        key={urls[index]}
        fallback={
          <Text position={[0, 0, 0.01]} fontSize={size * 0.08} color="#999" anchorX="center" anchorY="middle" maxWidth={size * 0.8} textAlign="center">
            이미지를 불러올 수 없어요
          </Text>
        }
      >
        <Suspense fallback={null}>
          <PhotoImagePlane imageUrl={urls[index]} size={size} />
        </Suspense>
      </ImageErrorBoundary>
      {urls.length > 1 && (
        <Text position={[size / 2 - 0.25, -size / 2 + 0.2, 0.02]} fontSize={0.16} color={TRIM_COLOR} anchorX="right" anchorY="middle">
          {index + 1}/{urls.length}
        </Text>
      )}
    </group>
  );
}

// A short glowing phrase on a dark backing board. troika's outline props (what drei's <Text>
// exposes) are the cheapest way to fake a neon glow — no bloom/post-processing pass needed.
const NEON_SIZE = 3.2;
const NEON_COLOR_PALETTE = [
  { id: "pink", color: "#ff2fd6" },
  { id: "cyan", color: "#2fe0ff" },
  { id: "yellow", color: "#fff52f" },
  { id: "green", color: "#2fff7a" },
  { id: "white", color: "#ffffff" },
];

function neonMargin(scale = 1) {
  return (NEON_SIZE * scale) / 2 + 0.4;
}

function NeonItem({ item, wall, selected, editable, onSelectDrag, windowRefs }) {
  if (!wall) return null;
  const size = NEON_SIZE * (item.scale ?? 1);
  const [x, z] = wallWorldPos(wall, item.t, -0.03);
  const rotationY = Math.atan2(wall.nx, wall.nz) + Math.PI;
  const neonColor = item.color || NEON_COLOR_PALETTE[0].color;
  return (
    <group
      ref={(m) => {
        if (m) windowRefs.current[item.id] = { mesh: m, wallId: item.wallId };
        else delete windowRefs.current[item.id];
      }}
      position={[x, item.y ?? RECORD_WALL_CENTER_Y, z]}
      rotation={[0, rotationY, 0]}
      onPointerDown={(e) => {
        if (!editable) return;
        e.stopPropagation();
        onSelectDrag(item.id);
      }}
    >
      <mesh position={[0, 0, -0.01]}>
        <planeGeometry args={[size, size * 0.4]} />
        <meshBasicMaterial color={selected ? "#444" : "#1a1a1a"} side={2} />
      </mesh>
      <Text
        position={[0, 0, 0.01]}
        fontSize={size * 0.11}
        color={neonColor}
        outlineWidth={size * 0.012}
        outlineColor={neonColor}
        outlineBlur={size * 0.02}
        anchorX="center"
        anchorY="middle"
        maxWidth={size * 0.9}
        textAlign="center"
        toneMapped={false}
      >
        {item.text}
      </Text>
    </group>
  );
}

// Invisible drag plane spanning both rooms' bounding area: while a floor item is being dragged,
// turns pointer movement into a new (x, z) via the raycast hit point react-three-fiber gives us.
function DragFloor({ draggingId, onDrag, onDrop }) {
  const w = SIDE.maxX - MAIN.minX;
  const d = MAIN.maxZ - MAIN.minZ;
  const cx = (MAIN.minX + SIDE.maxX) / 2;
  return (
    <mesh
      rotation={[-Math.PI / 2, 0, 0]}
      position={[cx, 0.01, 0]}
      visible={false}
      onPointerMove={(e) => {
        if (!draggingId) return;
        onDrag(e.point.x, e.point.z);
      }}
      onPointerUp={onDrop}
      onPointerLeave={onDrop}
    >
      <planeGeometry args={[w, d]} />
      <meshBasicMaterial />
    </mesh>
  );
}

function ControlsLock({ controlsRef, locked }) {
  useThree(); // ensure inside canvas context
  useEffect(() => {
    if (controlsRef.current) controlsRef.current.enabled = !locked;
  }, [locked, controlsRef]);
  return null;
}

// Decorate mode: orbit target is fixed on the room's center. Walk mode: target eases toward
// wherever the player currently is, like the outdoor camera rig.
function CameraTarget({ controlsRef, mode, walkPos }) {
  const lastMode = useRef(mode);
  useFrame((state) => {
    const controls = controlsRef.current;
    if (!controls) return;
    const justSwitched = lastMode.current !== mode;
    lastMode.current = mode;

    if (mode === "walk") {
      if (justSwitched) {
        // Decorate mode's orbit radius is huge (it frames the whole room) — carrying that over
        // verbatim into walk mode puts the camera way outside the now fully-solid walls, looking
        // at the back of whichever wall it ended up behind. Reset to a normal follow-cam distance,
        // same idea as the outdoor camera rig's own first-frame snap.
        controls.target.set(walkPos.current.x, 1.2, walkPos.current.z);
        state.camera.position.set(walkPos.current.x, 1.2 + 4, walkPos.current.z + 7);
        controls.update();
        return;
      }
      controls.target.set(
        lerp(controls.target.x, walkPos.current.x, 0.15),
        lerp(controls.target.y, 1.2, 0.15),
        lerp(controls.target.z, walkPos.current.z, 0.15)
      );
    } else {
      if (justSwitched) {
        // Symmetric reset coming back the other way, otherwise decorate mode is stuck at
        // walk mode's close-up distance.
        controls.target.set(ROOM_CENTER.x, WALL_HEIGHT / 2, ROOM_CENTER.z);
        state.camera.position.set(ROOM_CENTER.x, 18, ROOM_CENTER.z + 30);
        controls.update();
        return;
      }
      controls.target.set(ROOM_CENTER.x, WALL_HEIGHT / 2, ROOM_CENTER.z);
    }
  });
  return null;
}

const camForward = new THREE.Vector3();
const camRight = new THREE.Vector3();
const moveVec = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// A separate, lightweight walker scoped to this one room — deliberately not the outdoor `Me`
// component, since that one reads/writes the single global `localPlayerPos` (the player's
// *outdoor* position) and checks the *outdoor* houseColliders list, neither of which apply here.
function InteriorWalker({ appearance, walkPos }) {
  const ref = useRef();
  useFrame((state, delta) => {
    const dir = { x: 0, z: 0 };
    if (keys.w) dir.z -= 1;
    if (keys.s) dir.z += 1;
    if (keys.a) dir.x -= 1;
    if (keys.d) dir.x += 1;

    if (dir.x !== 0 || dir.z !== 0) {
      state.camera.getWorldDirection(camForward);
      camForward.y = 0;
      camForward.normalize();
      camRight.crossVectors(camForward, UP).normalize();
      moveVec.set(0, 0, 0).addScaledVector(camForward, -dir.z).addScaledVector(camRight, dir.x).normalize();

      let nx = walkPos.current.x + moveVec.x * SPEED * delta;
      let nz = walkPos.current.z + moveVec.z * SPEED * delta;
      nx = clamp(nx, MAIN.minX + PLAYER_MARGIN, SIDE.maxX - PLAYER_MARGIN);
      nz = clamp(nz, MAIN.minZ + PLAYER_MARGIN, MAIN.maxZ - PLAYER_MARGIN);

      if (blockedByDivider(nx, nz)) {
        const xOnly = !blockedByDivider(nx, walkPos.current.z);
        const zOnly = !blockedByDivider(walkPos.current.x, nz);
        if (xOnly) nz = walkPos.current.z;
        else if (zOnly) nx = walkPos.current.x;
        else {
          nx = walkPos.current.x;
          nz = walkPos.current.z;
        }
      }

      walkPos.current.x = nx;
      walkPos.current.z = nz;
      walkPos.current.rotY = Math.atan2(moveVec.x, moveVec.z);
    }

    if (ref.current) {
      ref.current.position.set(walkPos.current.x, 0, walkPos.current.z);
      ref.current.rotation.y = walkPos.current.rotY;
    }
  });

  return (
    <group ref={ref}>
      <Character appearance={appearance} />
    </group>
  );
}

// One reusable editor for "pick a surface, then pick/type its color" — used once for the 5 walls
// and once for the 2 room floors. Which surface is being edited is local UI state (not saved);
// only the resulting colors map is.
function SurfaceColorEditor({ surfaces, palette, colors, onChange }) {
  const [selectedId, setSelectedId] = useState(surfaces[0].id);
  const [customOpen, setCustomOpen] = useState(false);
  const [customInput, setCustomInput] = useState("#ffffff");
  const current = colors[selectedId];

  const applyCustom = () => {
    let v = customInput.trim();
    if (!v.startsWith("#")) v = `#${v}`;
    if (!HEX_COLOR.test(v)) {
      alert("색 코드는 #FFFFFF 형식으로 입력해주세요.");
      return;
    }
    onChange(selectedId, v.toLowerCase());
    setCustomOpen(false);
  };

  return (
    <div className="house-color-editor">
      <div className="pill-row">
        {surfaces.map((s) => (
          <button
            key={s.id}
            className={`pill${selectedId === s.id ? " active" : ""}`}
            style={{ borderBottomColor: resolveColor(palette, colors[s.id]) }}
            onClick={() => setSelectedId(s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>
      <div className="house-swatch-row">
        {palette.map((p) => (
          <button
            key={p.id}
            className={`house-swatch${current === p.id ? " selected" : ""}`}
            style={{ background: p.color }}
            title={p.label}
            onClick={() => onChange(selectedId, p.id)}
          />
        ))}
        <button
          className={`house-swatch house-swatch-custom${HEX_COLOR.test(current) ? " selected" : ""}`}
          style={HEX_COLOR.test(current) ? { background: current } : undefined}
          title="색 추가"
          onClick={() => setCustomOpen((v) => !v)}
        >
          {!HEX_COLOR.test(current) && "+"}
        </button>
      </div>
      {customOpen && (
        <div className="house-custom-color-row">
          <input
            value={customInput}
            onChange={(e) => setCustomInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && applyCustom()}
            placeholder="#FFFFFF"
            maxLength={7}
          />
          <button onClick={applyCustom}>적용</button>
        </div>
      )}
    </div>
  );
}

export default function House({ onExit, appearance, nickname, houseId }) {
  const [items, setItems] = useState([]);
  const [ownerNickname, setOwnerNickname] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [draggingId, setDraggingId] = useState(null);
  const [placingWindow, setPlacingWindow] = useState(false);
  const [placingRecord, setPlacingRecord] = useState(null); // pending song metadata, or null
  const [recordSearchOpen, setRecordSearchOpen] = useState(false);
  const [recordQuery, setRecordQuery] = useState("");
  const [recordResults, setRecordResults] = useState([]);
  const [recordLoading, setRecordLoading] = useState(false);
  const [playingId, setPlayingId] = useState(null);
  const [placingPhoto, setPlacingPhoto] = useState(null); // pending { imageUrl }, or null
  const [photoUrlOpen, setPhotoUrlOpen] = useState(false);
  const [photoUrlInput, setPhotoUrlInput] = useState("");
  const [placingNeon, setPlacingNeon] = useState(null); // pending { text, color }, or null
  const [neonOpen, setNeonOpen] = useState(false);
  const [neonTextInput, setNeonTextInput] = useState("");
  const [neonColorInput, setNeonColorInput] = useState(NEON_COLOR_PALETTE[0].color);
  const [placingTicker, setPlacingTicker] = useState(false);
  const [guestbookOpenId, setGuestbookOpenId] = useState(null);
  const [guestbookDraft, setGuestbookDraft] = useState("");
  const [wallColors, setWallColors] = useState(DEFAULT_WALL_COLORS);
  const [floorColors, setFloorColors] = useState(DEFAULT_FLOOR_COLORS);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState("decorate"); // "decorate" | "walk"
  const controlsRef = useRef();
  const wallRefs = useRef({});
  const trimRefs = useRef({});
  const cornerRefs = useRef({});
  const windowRefs = useRef({});
  const walkPos = useRef({ x: ROOM_CENTER.x, z: ROOM_CENTER.z, rotY: 0 });
  const audioRef = useRef(null);
  const editable = ownerNickname === nickname;
  // One switch covers every "waiting for a wall click" mode so adding a new wall-item type never
  // means touching five different boolean checks again.
  const anyPlacing =
    placingWindow || !!placingRecord || !!placingPhoto || !!placingNeon || placingTicker;
  const placing = editable && mode === "decorate" && anyPlacing;

  useEffect(() => () => audioRef.current?.pause(), []);

  useEffect(() => {
    if (mode !== "walk") return;
    return bindMovementKeys();
  }, [mode]);

  useEffect(() => {
    setLoaded(false);
    setSelectedId(null);
    fetch(`${SERVER_URL}/house/${houseId}`)
      .then((r) => r.json())
      .then((data) => {
        setItems(data.items || []);
        setOwnerNickname(data.nickname ?? null);
        setWallColors({ ...DEFAULT_WALL_COLORS, ...(data.wallColors || {}) });
        setFloorColors({ ...DEFAULT_FLOOR_COLORS, ...(data.floorColors || {}) });
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, [houseId]);

  // Every house gets a guestbook by default — if one isn't in the saved data yet (a freshly built
  // house, or one built before this feature existed), synthesize it and persist immediately so
  // it's there for every future visitor too, not just whoever happens to trigger this first.
  // shortcut: two visitors loading the same guestbook-less house in the same instant could each
  // add their own default and end up with two — rare enough for this app's scale not to matter.
  useEffect(() => {
    if (!loaded) return;
    if (items.some((it) => it.type === "guestbook")) return;
    const defaultItem = { id: "guestbook-default", kind: "wall", type: "guestbook", wallId: "S", t: 0.5, entries: [] };
    const next = [...items, defaultItem];
    setItems(next);
    fetch(`${SERVER_URL}/house/${houseId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: next }),
    }).catch(() => {});
  }, [loaded, items, houseId]);

  useEffect(() => {
    if (!anyPlacing) return;
    const onKeyDown = (e) => {
      if (e.code !== "Escape") return;
      setPlacingWindow(false);
      setPlacingRecord(null);
      setPlacingPhoto(null);
      setPlacingNeon(null);
      setPlacingTicker(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [anyPlacing]);

  // Fallback for window-dragging: if the pointer slips off the (fairly thin) wall plane mid-drag,
  // the wall's own onPointerUp never fires — this guarantees the drag still ends.
  useEffect(() => {
    if (!draggingId) return;
    const draggingItem = items.find((i) => i.id === draggingId);
    if (draggingItem?.kind !== "wall") return;
    const up = () => setDraggingId(null);
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, [draggingId, items]);

  const draggingItem = items.find((i) => i.id === draggingId);
  const draggingWallId = draggingItem?.kind === "wall" ? draggingItem.wallId : null;

  const addItem = (type) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setItems((prev) => [...prev, { id, kind: "floor", type, x: 0, z: 0, rotY: 0 }]);
    setSelectedId(id);
  };

  const wallCoordToT = (wall, point, margin) => {
    const length = wallLength(wall);
    const alongCoord = wall.axis === "x" ? point.x : point.z;
    const tMargin = margin / length;
    return clamp((alongCoord - wall.from) / length, tMargin, 1 - tMargin);
  };

  // Keep in sync with each item type's own *Margin() helper above (horizontal clearance from a
  // wall's ends) and its own content-height math (vertical clearance from baseboard/molding).
  function wallItemMargin(item) {
    if (item?.type === "record") return recordMargin(item.scale ?? 1);
    if (item?.type === "photo") return photoMargin(item.scale ?? 1);
    if (item?.type === "neon") return neonMargin(item.scale ?? 1);
    if (item?.type === "guestbook") return GUESTBOOK_MARGIN;
    if (item?.type === "ticker") return tickerMargin(item.scale ?? 1);
    return WINDOW_MARGIN;
  }

  function wallItemHalfHeight(item) {
    if (item?.type === "record") return recordBlockHeight(item.scale ?? 1) / 2;
    if (item?.type === "photo") return (PHOTO_SIZE * (item.scale ?? 1)) / 2;
    if (item?.type === "neon") return (NEON_SIZE * (item.scale ?? 1) * 0.4) / 2;
    if (item?.type === "guestbook") return GUESTBOOK_HEIGHT / 2;
    if (item?.type === "ticker") return (TICKER_HEIGHT * (item.scale ?? 1)) / 2;
    return (WALL_ITEM_TYPES.window.height) / 2;
  }

  // Vertical analogue of wallCoordToT: clamps to stay between the baseboard and the top molding.
  // If the item's own height can't fit with any margin, just center it rather than producing an
  // inverted (min > max) clamp range.
  function wallCoordToY(point, halfHeight) {
    const min = BASEBOARD_HEIGHT + halfHeight;
    const max = WALL_HEIGHT - TOP_MOLDING_HEIGHT - halfHeight;
    if (min > max) return (min + max) / 2;
    return clamp(point.y, min, max);
  }

  const placeWindow = (wall, point) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newItem = { type: "window" };
    setItems((prev) => [
      ...prev,
      {
        id,
        kind: "wall",
        type: "window",
        wallId: wall.id,
        t: wallCoordToT(wall, point, WINDOW_MARGIN),
        y: wallCoordToY(point, wallItemHalfHeight(newItem)),
      },
    ]);
    setSelectedId(id);
    setPlacingWindow(false);
  };

  const placeRecordAt = (wall, point) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newItem = { type: "record" };
    setItems((prev) => [
      ...prev,
      {
        id,
        kind: "wall",
        type: "record",
        wallId: wall.id,
        t: wallCoordToT(wall, point, recordMargin()),
        y: wallCoordToY(point, wallItemHalfHeight(newItem)),
        ...placingRecord,
      },
    ]);
    setSelectedId(id);
    setPlacingRecord(null);
  };

  const placePhotoAt = (wall, point) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newItem = { type: "photo" };
    setItems((prev) => [
      ...prev,
      {
        id,
        kind: "wall",
        type: "photo",
        wallId: wall.id,
        t: wallCoordToT(wall, point, photoMargin()),
        y: wallCoordToY(point, wallItemHalfHeight(newItem)),
        ...placingPhoto,
      },
    ]);
    setSelectedId(id);
    setPlacingPhoto(null);
  };

  const placeNeonAt = (wall, point) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newItem = { type: "neon" };
    setItems((prev) => [
      ...prev,
      {
        id,
        kind: "wall",
        type: "neon",
        wallId: wall.id,
        t: wallCoordToT(wall, point, neonMargin()),
        y: wallCoordToY(point, wallItemHalfHeight(newItem)),
        ...placingNeon,
      },
    ]);
    setSelectedId(id);
    setPlacingNeon(null);
  };

  const placeTickerAt = (wall, point) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newItem = { type: "ticker" };
    setItems((prev) => [
      ...prev,
      {
        id,
        kind: "wall",
        type: "ticker",
        wallId: wall.id,
        t: wallCoordToT(wall, point, tickerMargin()),
        y: wallCoordToY(point, wallItemHalfHeight(newItem)),
      },
    ]);
    setSelectedId(id);
    setPlacingTicker(false);
  };

  const onPlaceAt = (wall, point) => {
    if (placingWindow) placeWindow(wall, point);
    else if (placingRecord) placeRecordAt(wall, point);
    else if (placingPhoto) placePhotoAt(wall, point);
    else if (placingNeon) placeNeonAt(wall, point);
    else if (placingTicker) placeTickerAt(wall, point);
  };

  // Generalized wall-item drag — works for any wall-mounted item, moves on both axes (along the
  // wall, and up/down), and lets one hop to a different wall mid-drag: whichever wall the pointer
  // is currently over becomes its new wallId, not just the wall it started on.
  const dragWallItem = (wall, point) => {
    const t = wallCoordToT(wall, point, wallItemMargin(draggingItem));
    const y = wallCoordToY(point, wallItemHalfHeight(draggingItem));
    setItems((prev) => prev.map((it) => (it.id === draggingId ? { ...it, wallId: wall.id, t, y } : it)));
  };

  const setWallColor = (id, value) => setWallColors((prev) => ({ ...prev, [id]: value }));
  const setFloorColor = (id, value) => setFloorColors((prev) => ({ ...prev, [id]: value }));

  const resizeSelected = (delta) => {
    setItems((prev) =>
      prev.map((it) =>
        it.id === selectedId
          ? { ...it, scale: clamp((it.scale ?? 1) + delta, RECORD_SCALE_MIN, RECORD_SCALE_MAX) }
          : it
      )
    );
  };

  const addGuestbookEntry = () => {
    if (!guestbookDraft.trim()) return;
    const entry = { id: `${Date.now()}`, nickname, text: guestbookDraft.trim(), ts: Date.now() };
    const next = items.map((it) =>
      it.id === guestbookOpenId ? { ...it, entries: [...(it.entries || []), entry] } : it
    );
    setItems(next);
    setGuestbookDraft("");
    // A visitor leaving a note shouldn't depend on the owner later clicking "저장" — persist right away.
    fetch(`${SERVER_URL}/house/${houseId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: next }),
    }).catch(() => {});
  };

  const searchRecords = async () => {
    if (!recordQuery.trim()) return;
    setRecordLoading(true);
    try {
      const res = await fetch(
        `https://itunes.apple.com/search?term=${encodeURIComponent(recordQuery)}&media=music&limit=8`
      );
      const data = await res.json();
      setRecordResults((data.results || []).filter((t) => t.previewUrl && t.artworkUrl100));
    } catch {
      setRecordResults([]);
    } finally {
      setRecordLoading(false);
    }
  };

  const pickRecord = (track) => {
    setPlacingRecord({
      trackName: track.trackName,
      artistName: track.artistName,
      artworkUrl: track.artworkUrl100.replace("100x100", "400x400"),
      previewUrl: track.previewUrl,
    });
    setRecordSearchOpen(false);
  };

  const startPlacingPhoto = () => {
    const urls = photoUrlInput
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    if (urls.length === 0) return;
    setPlacingPhoto({ imageUrls: urls });
    setPhotoUrlOpen(false);
  };

  const startPlacingNeon = () => {
    if (!neonTextInput.trim()) return;
    setPlacingNeon({ text: neonTextInput.trim(), color: neonColorInput });
    setNeonOpen(false);
  };

  const togglePlay = (item) => {
    if (playingId === item.id) {
      audioRef.current?.pause();
      audioRef.current = null;
      setPlayingId(null);
      return;
    }
    audioRef.current?.pause();
    const audio = new Audio(item.previewUrl);
    audio.volume = 0.6;
    audio.play().catch(() => {});
    audio.onended = () => setPlayingId((p) => (p === item.id ? null : p));
    audioRef.current = audio;
    setPlayingId(item.id);
  };

  const rotateSelected = () => {
    setItems((prev) =>
      prev.map((it) => (it.id === selectedId ? { ...it, rotY: it.rotY + Math.PI / 2 } : it))
    );
  };

  const deleteSelected = () => {
    setItems((prev) => prev.filter((it) => it.id !== selectedId));
    setSelectedId(null);
  };

  const save = () => {
    setSaving(true);
    fetch(`${SERVER_URL}/house/${houseId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items, wallColors, floorColors }),
    })
      .catch(() => {})
      .finally(() => setSaving(false));
  };

  const deleteHouse = () => {
    if (!window.confirm("이 집을 맵에서 완전히 삭제할까요? 꾸며둔 가구도 같이 사라져요.")) return;
    socket.emit("house:delete", { id: houseId });
    onExit();
  };

  const selectedItem = items.find((it) => it.id === selectedId);

  return (
    <div className="scene-wrap">
      <Canvas
        shadows
        camera={{ position: [ROOM_CENTER.x, 18, 30], fov: 55 }}
      >
        <GradientSky />
        <ambientLight intensity={0.9} />
        <directionalLight position={[5, 10, 5]} intensity={1} castShadow />

        <Floor rect={MAIN} color={resolveColor(FLOOR_COLOR_PALETTE, floorColors.main)} />
        <Floor rect={SIDE} color={resolveColor(FLOOR_COLOR_PALETTE, floorColors.side)} />
        <DividerWall color={resolveColor(WALL_COLOR_PALETTE, wallColors.divider)} />
        {EXTERIOR_WALLS.map((wall) => (
          <ExteriorWall
            key={wall.id}
            wall={wall}
            wallRef={(m) => (wallRefs.current[wall.id] = m)}
            color={resolveColor(WALL_COLOR_PALETTE, wallColors[wall.id])}
            placing={placing}
            isDragTarget={editable && mode === "decorate" && !!draggingWallId}
            onPlaceAt={onPlaceAt}
            onDragWallItem={dragWallItem}
            onStopDrag={() => setDraggingId(null)}
          />
        ))}
        {EXTERIOR_WALLS.map((wall) => (
          <WallTrim key={wall.id} wall={wall} trimRef={(m) => (trimRefs.current[wall.id] = m)} />
        ))}
        {CORNERS.map((c) => (
          <CornerPost key={c.id} x={c.x} z={c.z} postRef={(m) => (cornerRefs.current[c.id] = m)} />
        ))}
        <DollhouseWalls
          wallRefs={wallRefs}
          trimRefs={trimRefs}
          cornerRefs={cornerRefs}
          windowRefs={windowRefs}
          active={mode === "decorate"}
        />
        {mode === "walk" && (
          <Suspense fallback={null}>
            <InteriorWalker appearance={appearance} walkPos={walkPos} />
          </Suspense>
        )}

        <Suspense fallback={null}>
          {loaded &&
            items
              .filter((it) => (it.kind || "floor") === "floor")
              .map((item) => (
                <FurnitureItem
                  key={item.id}
                  item={item}
                  selected={item.id === selectedId}
                  editable={editable && mode === "decorate"}
                  onSelectDrag={(id) => {
                    setSelectedId(id);
                    setDraggingId(id);
                  }}
                />
              ))}
          {loaded &&
            items
              .filter((it) => it.kind === "wall" && it.type === "window")
              .map((item) => (
                <WindowItem
                  key={item.id}
                  item={item}
                  wall={EXTERIOR_WALLS.find((w) => w.id === item.wallId)}
                  selected={item.id === selectedId}
                  editable={editable && mode === "decorate"}
                  windowRefs={windowRefs}
                  onSelectDrag={(id) => {
                    setSelectedId(id);
                    setDraggingId(id);
                  }}
                />
              ))}
          {loaded &&
            items
              .filter((it) => it.kind === "wall" && it.type === "record")
              .map((item) => (
                <RecordItem
                  key={item.id}
                  item={item}
                  wall={EXTERIOR_WALLS.find((w) => w.id === item.wallId)}
                  selected={item.id === selectedId}
                  isPlaying={item.id === playingId}
                  editable={editable && mode === "decorate"}
                  windowRefs={windowRefs}
                  onSelectDrag={(id) => {
                    setSelectedId(id);
                    setDraggingId(id);
                  }}
                  onTogglePlay={togglePlay}
                />
              ))}
          {loaded &&
            items
              .filter((it) => it.kind === "wall" && it.type === "photo")
              .map((item) => (
                <PhotoItem
                  key={item.id}
                  item={item}
                  wall={EXTERIOR_WALLS.find((w) => w.id === item.wallId)}
                  selected={item.id === selectedId}
                  editable={editable && mode === "decorate"}
                  windowRefs={windowRefs}
                  onSelectDrag={(id) => {
                    setSelectedId(id);
                    setDraggingId(id);
                  }}
                />
              ))}
          {loaded &&
            items
              .filter((it) => it.kind === "wall" && it.type === "neon")
              .map((item) => (
                <NeonItem
                  key={item.id}
                  item={item}
                  wall={EXTERIOR_WALLS.find((w) => w.id === item.wallId)}
                  selected={item.id === selectedId}
                  editable={editable && mode === "decorate"}
                  windowRefs={windowRefs}
                  onSelectDrag={(id) => {
                    setSelectedId(id);
                    setDraggingId(id);
                  }}
                />
              ))}
          {loaded &&
            items
              .filter((it) => it.kind === "wall" && it.type === "guestbook")
              .map((item) => (
                <GuestbookItem
                  key={item.id}
                  item={item}
                  wall={EXTERIOR_WALLS.find((w) => w.id === item.wallId)}
                  selected={item.id === selectedId}
                  editable={editable && mode === "decorate"}
                  windowRefs={windowRefs}
                  onSelectDrag={(id) => {
                    setSelectedId(id);
                    setDraggingId(id);
                  }}
                  onOpen={(it) => setGuestbookOpenId(it.id)}
                />
              ))}
          {loaded &&
            items
              .filter((it) => it.kind === "wall" && it.type === "ticker")
              .map((item) => (
                <TickerItem
                  key={item.id}
                  item={item}
                  wall={EXTERIOR_WALLS.find((w) => w.id === item.wallId)}
                  selected={item.id === selectedId}
                  editable={editable && mode === "decorate"}
                  windowRefs={windowRefs}
                  entries={items.find((it) => it.type === "guestbook")?.entries || []}
                  onSelectDrag={(id) => {
                    setSelectedId(id);
                    setDraggingId(id);
                  }}
                />
              ))}
        </Suspense>

        <DragFloor
          draggingId={editable && mode === "decorate" && !draggingWallId ? draggingId : null}
          onDrag={(x, z) =>
            setItems((prev) =>
              prev.map((it) => {
                if (it.id !== draggingId) return it;
                const [cx, cz] = clampToRoom(x, z);
                return { ...it, x: cx, z: cz };
              })
            )
          }
          onDrop={() => setDraggingId(null)}
        />

        <OrbitControls ref={controlsRef} enablePan={false} maxPolarAngle={Math.PI / 2.3} minDistance={4} maxDistance={55} />
        <CameraTarget controlsRef={controlsRef} mode={mode} walkPos={walkPos} />
        <ControlsLock controlsRef={controlsRef} locked={!!draggingId || anyPlacing} />
      </Canvas>

      <div className="hud">
        <button className="house-btn" onClick={onExit}>
          마을로 나가기
        </button>
        <button
          className="house-btn"
          onClick={() => {
            setSelectedId(null);
            setDraggingId(null);
            setPlacingWindow(false);
            setPlacingRecord(null);
            setMode((m) => (m === "decorate" ? "walk" : "decorate"));
          }}
        >
          {mode === "decorate" ? "걷기 모드" : "꾸미기 모드"}
        </button>
      </div>

      {mode === "walk" && (
        <div className="enter-prompt">
          <div>이동: WASD</div>
        </div>
      )}

      {mode === "decorate" && anyPlacing && (
        <div className="enter-prompt">
          <div>
            벽을 클릭해서{" "}
            {placingWindow
              ? "창문을"
              : placingRecord
                ? "음반을"
                : placingPhoto
                  ? "사진을"
                  : placingNeon
                    ? "네온사인을"
                    : "방문자 전광판을"}{" "}
            놓으세요 &nbsp;·&nbsp; ESC: 취소
          </div>
        </div>
      )}

      {recordSearchOpen && (
        <div className="record-search">
          <div className="record-search-row">
            <input
              autoFocus
              value={recordQuery}
              onChange={(e) => setRecordQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && searchRecords()}
              placeholder="노래 제목이나 가수 검색"
            />
            <button onClick={searchRecords} disabled={recordLoading}>
              검색
            </button>
            <button onClick={() => setRecordSearchOpen(false)}>닫기</button>
          </div>
          <div className="record-results">
            {recordLoading && <div>검색 중...</div>}
            {!recordLoading &&
              recordResults.map((t) => (
                <button key={t.trackId} className="record-result" onClick={() => pickRecord(t)}>
                  <img src={t.artworkUrl100} alt="" />
                  <span>
                    {t.trackName} — {t.artistName}
                  </span>
                </button>
              ))}
          </div>
        </div>
      )}

      {photoUrlOpen && (
        <div className="record-search">
          <div className="record-search-row">
            <strong>사진 / 슬라이드쇼</strong>
            <button onClick={() => setPhotoUrlOpen(false)}>닫기</button>
          </div>
          <textarea
            autoFocus
            className="house-url-textarea"
            value={photoUrlInput}
            onChange={(e) => setPhotoUrlInput(e.target.value)}
            placeholder={"이미지 URL (한 줄에 하나씩)\n2개 이상 넣으면 자동으로 넘어가는 슬라이드쇼가 돼요"}
            rows={3}
          />
          <button className="house-save" onClick={startPlacingPhoto} disabled={!photoUrlInput.trim()}>
            배치하기
          </button>
        </div>
      )}

      {neonOpen && (
        <div className="record-search">
          <div className="record-search-row">
            <input
              autoFocus
              value={neonTextInput}
              onChange={(e) => setNeonTextInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && startPlacingNeon()}
              placeholder="문구 입력 (예: HOME SWEET HOME)"
              maxLength={20}
            />
            <button onClick={() => setNeonOpen(false)}>닫기</button>
          </div>
          <div className="house-swatch-row">
            {NEON_COLOR_PALETTE.map((c) => (
              <button
                key={c.id}
                className={`house-swatch${neonColorInput === c.color ? " selected" : ""}`}
                style={{ background: c.color }}
                onClick={() => setNeonColorInput(c.color)}
              />
            ))}
          </div>
          <button className="house-save" onClick={startPlacingNeon} disabled={!neonTextInput.trim()}>
            배치하기
          </button>
        </div>
      )}

      {guestbookOpenId &&
        (() => {
          const gb = items.find((it) => it.id === guestbookOpenId);
          if (!gb) return null;
          return (
            <div className="record-search guestbook-panel">
              <div className="record-search-row">
                <strong>방명록</strong>
                <button onClick={() => setGuestbookOpenId(null)}>닫기</button>
              </div>
              <div className="guestbook-entries">
                {(gb.entries || []).length === 0 && (
                  <div className="guestbook-empty">아직 글이 없어요. 첫 글을 남겨보세요!</div>
                )}
                {(gb.entries || []).map((e) => (
                  <div key={e.id} className="guestbook-entry">
                    <b>{e.nickname}</b>
                    <span>{e.text}</span>
                  </div>
                ))}
              </div>
              <div className="record-search-row">
                <input
                  value={guestbookDraft}
                  onChange={(e) => setGuestbookDraft(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && addGuestbookEntry()}
                  placeholder={`${nickname}(으)로 한마디 남기기`}
                  maxLength={120}
                />
                <button onClick={addGuestbookEntry}>남기기</button>
              </div>
            </div>
          );
        })()}

      {editable && mode === "decorate" && (
        <aside className="house-sidebar">
          <div className="sidebar-header">
            <div className="eyebrow">HOUSE EDITOR</div>
            <h1>집 꾸미기</h1>
            <button className="exit-btn" onClick={onExit}>
              ← 맵으로 돌아가기
            </button>
          </div>

          <div className="sidebar-body">
            <details className="section" open>
              <summary className="section-head">
                <span className="icon">🎨</span>벽 색<span className="chevron">›</span>
              </summary>
              <div className="section-content">
                <SurfaceColorEditor surfaces={WALL_SURFACES} palette={WALL_COLOR_PALETTE} colors={wallColors} onChange={setWallColor} />
              </div>
            </details>

            <details className="section" open>
              <summary className="section-head">
                <span className="icon">🧱</span>바닥 색<span className="chevron">›</span>
              </summary>
              <div className="section-content">
                <SurfaceColorEditor surfaces={FLOOR_SURFACES} palette={FLOOR_COLOR_PALETTE} colors={floorColors} onChange={setFloorColor} />
              </div>
            </details>

            <details className="section" open>
              <summary className="section-head">
                <span className="icon">🛋️</span>가구<span className="chevron">›</span>
              </summary>
              <div className="section-content">
                <div className="item-grid">
                  {Object.entries(ITEM_TYPES).map(([type, def]) => (
                    <button key={type} className="item-btn" onClick={() => addItem(type)}>
                      <span className="glyph">{ITEM_ICONS[type]}</span>
                      {def.label}
                    </button>
                  ))}
                </div>
              </div>
            </details>

            <details className="section" open>
              <summary className="section-head">
                <span className="icon">🖼️</span>벽 장식<span className="chevron">›</span>
              </summary>
              <div className="section-content">
                <div className="item-grid">
                  <button className="item-btn" onClick={() => setPlacingWindow(true)} disabled={anyPlacing}>
                    <span className="glyph">{WALL_ITEM_ICONS.window}</span>창문
                  </button>
                  <button className="item-btn" onClick={() => setRecordSearchOpen(true)} disabled={anyPlacing}>
                    <span className="glyph">{WALL_ITEM_ICONS.record}</span>음반
                  </button>
                  <button className="item-btn" onClick={() => setPhotoUrlOpen(true)} disabled={anyPlacing}>
                    <span className="glyph">{WALL_ITEM_ICONS.photo}</span>사진
                  </button>
                  <button className="item-btn" onClick={() => setNeonOpen(true)} disabled={anyPlacing}>
                    <span className="glyph">{WALL_ITEM_ICONS.neon}</span>네온사인
                  </button>
                  <button
                    className="item-btn wide"
                    onClick={() => setPlacingTicker(true)}
                    disabled={anyPlacing}
                  >
                    <span className="glyph">{WALL_ITEM_ICONS.ticker}</span>방문자 전광판
                  </button>
                </div>
              </div>
            </details>
          </div>

          {selectedId && (
            <div className="context-bar">
              <div className="label">선택됨 — {selectedItemLabel(selectedItem)}</div>
              <div className="context-actions">
                {selectedItem?.kind !== "wall" && <button onClick={rotateSelected}>↻ 회전</button>}
                {["record", "photo", "neon", "ticker"].includes(selectedItem?.type) && (
                  <>
                    <button onClick={() => resizeSelected(-RECORD_SCALE_STEP)}>− 크기</button>
                    <button onClick={() => resizeSelected(RECORD_SCALE_STEP)}>+ 크기</button>
                  </>
                )}
                {/* The guestbook is a fixed fixture — position only, never deletable. */}
                {selectedItem?.type !== "guestbook" && (
                  <button className="delete" onClick={deleteSelected}>
                    🗑 삭제
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="sidebar-footer">
            <button className="btn primary" onClick={save} disabled={saving || !loaded}>
              {saving ? "저장 중..." : "저장"}
            </button>
            <button className="btn ghost-danger" onClick={deleteHouse}>
              이 집 삭제
            </button>
          </div>
        </aside>
      )}

      {!editable && <div className="house-visiting-badge">{ownerNickname}님의 집 (구경 중)</div>}
    </div>
  );
}
