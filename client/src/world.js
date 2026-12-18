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
// TEMP: spawn moved into cave-east's passage, just outside the co-op gate/plates, to test them
// with two browser tabs — revert to { x: 80, y: 0, z: 10, rotY: 0 } once done reviewing.
export const localPlayerPos = { x: 486.63, y: 0, z: -280.15, rotY: -0.349 };

// Caves are real holes carved into terrain.glb (see Cave.jsx), but a vertical raycast still can't
// find their floor: the tunnel runs *into* the side of a mountain, so straight down from above hits
// the peak's rock far overhead long before it would reach the hollow floor inside. These zones
// (populated by Cave.jsx on mount) override the terrain raycast with a known flat floor/ceiling
// whenever the player is standing inside one.
//
// Deliberately NOT using the rotY/toLocal rectangle convention the house colliders use above:
// toLocal's rotation handedness is mirrored from three.js's own (a documented house-collider quirk
// that happens to cancel out there because houses are built with a matching mirrored rotY). Caves
// have no such paired "visual" rotY to cancel it against, so a zone here instead carries its own
// explicit, already-normalized forward/right axis vectors and we project onto them directly with
// dot products — unambiguous, no rotation-sign guessing.
export const caveZones = []; // { x, z, fwdX, fwdZ, rightX, rightZ, halfW, halfD, floorY, ceilingY }
export const caveWallColliders = []; // thin rectangles for the dug-out walls; the mouth is left open

function insideCaveRect(c, x, z) {
  const dx = x - c.x;
  const dz = z - c.z;
  const depth = dx * c.fwdX + dz * c.fwdZ;
  const lateral = dx * c.rightX + dz * c.rightZ;
  return Math.abs(lateral) < c.halfW && Math.abs(depth) < c.halfD;
}

export function caveFloorHeightAt(x, z) {
  for (const c of caveZones) {
    if (insideCaveRect(c, x, z)) return c.floorY;
  }
  return null;
}

// Co-op pressure plates (populated by Cave.jsx on mount, same pattern as caveZones). Each needs
// a *different* player standing on it at the same time — occupancy is checked outside the Canvas
// in Scene.jsx's existing position-polling loop (it already has both localPlayerPos and others).
export const caveCoopPlates = []; // { id, caveId, x, z, radius }

// One-way wards sealing a cave's room off from its passage (populated by Cave.jsx; .closed is
// flipped by its own tick, driven by the server's cave:gate-open broadcast). Only blocks moving
// *deeper* in — someone already past it can always walk back out, even while closed, so closing
// never permanently traps anyone who doesn't go back in.
export const caveGates = []; // { id, x, z, fwdX, fwdZ, rightX, rightZ, halfW, halfD, closed }

export function blockedByClosedGate(oldX, oldZ, newX, newZ) {
  for (const g of caveGates) {
    if (!g.closed) continue;
    const odx = oldX - g.x;
    const odz = oldZ - g.z;
    const ndx = newX - g.x;
    const ndz = newZ - g.z;
    const oldDepth = odx * g.fwdX + odz * g.fwdZ;
    const newDepth = ndx * g.fwdX + ndz * g.fwdZ;
    if (newDepth <= oldDepth) continue; // moving toward the entrance (or sideways) — always allowed
    const lateral = ndx * g.rightX + ndz * g.rightZ;
    if (Math.abs(lateral) < g.halfW && Math.abs(newDepth) < g.halfD) return true;
  }
  return false;
}

// Zones for rooms big enough to want a fixed "see the whole room" overview camera (see
// Cave.jsx) carry a .viewpoint. Narrow passages don't set one, so walking through a cave's
// entrance tunnel keeps the normal follow camera right up until the room itself.
export function findCaveViewpointAt(x, z) {
  for (const c of caveZones) {
    if (c.viewpoint && insideCaveRect(c, x, z)) return c.viewpoint;
  }
  return null;
}

// Drop-in replacement for groundHeightAt that also accounts for cave interiors.
export function effectiveGroundHeightAt(terrainMesh, x, z) {
  const caveY = caveFloorHeightAt(x, z);
  return caveY !== null ? caveY : groundHeightAt(terrainMesh, x, z);
}

export function blockedByCaveWalls(x, z) {
  for (const c of caveWallColliders) {
    if (insideCaveRect(c, x, z)) return true;
  }
  return false;
}
