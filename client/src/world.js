import * as THREE from "three";
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from "three-mesh-bvh";

// Terrain is ~225k triangles; without this, every groundHeightAt raycast is a brute-force scan
// over all of them (forest placement alone does ~1000+ of these and freezes the tab).
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

export const DEFAULT_APPEARANCE = { skin: "#f2cc9e", outfit: "#5d8af0", hat: false, hatColor: "#d94d57" };

export const SPEED = 4;
export const JUMP_SPEED = 6;
export const GRAVITY = 20;
export const keys = { w: false, a: false, s: false, d: false, space: false };

const CODE_TO_KEY = {
  KeyW: "w",
  KeyA: "a",
  KeyS: "s",
  KeyD: "d",
  ArrowUp: "w",
  ArrowLeft: "a",
  ArrowDown: "s",
  ArrowRight: "d",
  Space: "space",
};

// shortcut: uses e.code (physical key), not e.key, so this keeps working under non-English keyboard layouts/IMEs
function onKey(e, down) {
  // Typing a space (or w/a/s/d) into the chat box shouldn't also move/jump the player.
  const tag = e.target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA") return;
  const k = CODE_TO_KEY[e.code];
  if (k) keys[k] = down;
}

export function bindMovementKeys() {
  const down = (e) => onKey(e, true);
  const up = (e) => onKey(e, false);
  window.addEventListener("keydown", down);
  window.addEventListener("keyup", up);
  return () => {
    window.removeEventListener("keydown", down);
    window.removeEventListener("keyup", up);
  };
}

const raycaster = new THREE.Raycaster();
const DOWN = new THREE.Vector3(0, -1, 0);

// Extra walkable surfaces besides the terrain (house platforms, stairs) — house exteriors
// register their meshes here so a player's Y naturally rises climbing stairs or standing on a
// platform instead of only ever following the raw terrain underneath. Mutated in place by
// HousePlot (push on mount, splice on unmount) rather than React state, same as localPlayerPos.
export const walkableExtras = [];

// Footprint colliders for house platforms/exteriors. Mutated in place by HousePlot.
export const houseColliders = [];

function raycastGround(targets, x, z) {
  raycaster.set(new THREE.Vector3(x, 1000, z), DOWN);
  return raycaster.intersectObjects(targets, true)[0];
}

export function groundHeightAt(terrainMesh, x, z) {
  if (!terrainMesh) return 0;
  const hit = raycastGround([terrainMesh, ...walkableExtras], x, z);
  return hit ? hit.point.y : 0;
}

// null (instead of a 0 fallback) when the point falls outside the terrain mesh,
// so callers placing scenery can skip the spot instead of floating it at y=0
export function groundHeightOrNull(terrainMesh, x, z) {
  if (!terrainMesh) return null;
  const hit = raycastGround([terrainMesh, ...walkableExtras], x, z);
  return hit ? hit.point.y : null;
}

// houseExterior.glb's porch (deck + built-in steps) measured once in Blender as a rectangle in
// the same local, unrotated, true-center-relative frame as the main footprint below — it's the
// model's own baked-in porch, distinct from HousePlot's separately-generated slope-access stairs
// (those are already outside the main rectangle and were never blocked). Shrunk ~15% from the
// measured extent so it stays clear of the real exterior walls on every side.
const PORCH_CUTOUT = { x: 2.42, z: -2.23, halfW: 0.78, halfD: 2.37 };

function toLocal(collider, x, z) {
  const dx = x - collider.x;
  const dz = z - collider.z;
  const cos = Math.cos(-collider.rotY);
  const sin = Math.sin(-collider.rotY);
  return [dx * cos - dz * sin, dx * sin + dz * cos];
}

// Is (x, z) inside a house's footprint (its own local, unrotated space)? No margin: the stairs
// are built flush against this same rectangle's edge, and adding a player-radius margin here
// used to eat into the top stair tread, trapping anyone mid-climb (the margin, not the step
// height, was the actual bug). A little visual clipping at the exact wall edge is an acceptable
// trade for never getting stuck. The porch cutout carves out the one spot inside the rectangle
// that's walkable floor rather than solid house.
function insideHouseFootprint(collider, x, z) {
  const [localX, localZ] = toLocal(collider, x, z);
  if (Math.abs(localX) >= collider.halfW || Math.abs(localZ) >= collider.halfD) return false;
  const px = localX - PORCH_CUTOUT.x;
  const pz = localZ - PORCH_CUTOUT.z;
  if (Math.abs(px) < PORCH_CUTOUT.halfW && Math.abs(pz) < PORCH_CUTOUT.halfD) return false;
  return true;
}

// Unconditional: inside a house's footprint is always solid, full stop. Entering a house is
// proximity-based (the "N님의 집 들어가기" prompt), not by physically walking onto the platform
// through the door, so there's no gameplay need to ever let the rectangle itself be walked into;
// the stairs remain a purely visual approach.
export function blockedByHouses(x, z) {
  for (const c of houseColliders) {
    if (insideHouseFootprint(c, x, z)) return true;
  }
  return false;
}

// The player's own movement is blocked from ever entering a house, but the orbiting 3rd-person
// camera is a separate object with no such check — standing right next to a wall and turning to
// face away swings the camera around to the opposite side, which can land it *inside* the house
// (visually "walking through walls" even though the player character itself never did). Nudges
// (x, z) to just outside whichever footprint it's landed in.
export function pushOutOfHouses(x, z) {
  for (const c of houseColliders) {
    if (!insideHouseFootprint(c, x, z)) continue;
    let [localX, localZ] = toLocal(c, x, z);

    const roomToXEdge = c.halfW - Math.abs(localX);
    const roomToZEdge = c.halfD - Math.abs(localZ);
    if (roomToXEdge < roomToZEdge) localX = Math.sign(localX || 1) * (c.halfW + 0.1);
    else localZ = Math.sign(localZ || 1) * (c.halfD + 0.1);

    const wcos = Math.cos(c.rotY);
    const wsin = Math.sin(c.rotY);
    x = c.x + localX * wcos - localZ * wsin;
    z = c.z + localX * wsin + localZ * wcos;
  }
  return [x, z];
}

// Spawn point is doubled along with the 2x terrain scale, near the shelter.
export const localPlayerPos = { x: 80, y: 0, z: 10, rotY: 0 };
