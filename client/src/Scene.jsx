import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls, useGLTF, useAnimations } from "@react-three/drei";
import * as THREE from "three";
import { EffectComposer, Bloom, Vignette } from "@react-three/postprocessing";
import { GradientSky, Player, Me } from "./Shared";
import {
  bindMovementKeys,
  localPlayerPos,
  groundHeightAt,
  groundHeightOrNull,
  walkableExtras,
  houseColliders,
  pushOutOfHouses,
  findCaveViewpointAt,
  caveCoopPlates,
} from "./world";
import CaveSystem from "./Cave";
import PuzzleOverlay from "./PuzzleOverlay";
import { socket } from "./socket";

const lerp = (a, b, t) => a + (b - a) * t;

// shortcut: plain mutable object (not React state) a debug HUD polls, so tuning the cave overview
// viewpoint can be done by literally standing at the angle you want and reading off the numbers,
// instead of guessing — remove once Cave.jsx's cave-east viewpoint is tuned to taste.
const camDebug = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };

function CamDebugCapture() {
  useFrame((state) => {
    const cam = state.camera;
    camDebug.x = cam.position.x;
    camDebug.y = cam.position.y;
    camDebug.z = cam.position.z;
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    camDebug.yaw = Math.atan2(dir.x, dir.z);
    camDebug.pitch = Math.asin(dir.y);
  });
  return null;
}

// Only retarget OrbitControls to follow the player; let OrbitControls own
// camera.position itself so it doesn't fight its own internal auto-update.
function CameraRig({ controlsRef }) {
  const didInit = useRef(false);

  useFrame((state) => {
    const controls = controlsRef.current;
    if (!controls) return;
    const p = localPlayerPos;

    if (!didInit.current) {
      didInit.current = true;
      controls.target.set(p.x, p.y + 1, p.z);
      state.camera.position.set(p.x, p.y + 6, p.z + 8);
      controls.update();
      return;
    }

    controls.target.set(
      lerp(controls.target.x, p.x, 0.08),
      lerp(controls.target.y, p.y + 1, 0.08),
      lerp(controls.target.z, p.z, 0.08)
    );
  });
  return null;
}

const camCollisionRay = new THREE.Raycaster();

// Mounted after OrbitControls so its useFrame runs after controls.update(). Plain height-based
// clamping (the old CameraGroundClamp/CameraCaveClamp) only knows the terrain height directly
// under the camera's (x, z) — it has no idea an overhang (a cliff lip, or this cave's own mouth)
// might sit between the player and the camera, so orbiting up near one let the camera swing
// straight through solid rock before snapping somewhere else entirely once the clamp caught up.
// A raycast from the player toward the camera's desired spot is the standard 3rd-person "spring
// arm" fix: whatever the orbit math wants, if the terrain itself is in the way the camera simply
// can't get there, same as a real arm would be blocked. This also makes the cave interior "just
// work" with no cave-specific camera code at all, since the cave is real terrain geometry now.
function CameraTerrainCollision({ terrainMesh, controlsRef }) {
  useFrame((state) => {
    if (!terrainMesh) return;
    const controls = controlsRef.current;
    if (!controls) return;
    const cam = state.camera;
    const from = controls.target;
    const offset = new THREE.Vector3().subVectors(cam.position, from);
    const distance = offset.length();
    if (distance < 0.0001) return;
    const dir = offset.clone().normalize();
    camCollisionRay.set(from, dir);
    camCollisionRay.far = distance;
    const hit = camCollisionRay.intersectObject(terrainMesh, true)[0];
    if (hit && hit.distance < distance) {
      const safe = Math.max(hit.distance - 0.4, 0.1);
      cam.position.copy(from).addScaledVector(dir, safe);
    }
  });
  return null;
}

// A cave room small enough that the usual follow camera (CameraTerrainCollision above) spends
// most of its time jammed up against the player's head, since every orbit angle hits a wall a
// couple metres out. Instead of following, this pins the camera to one hand-placed spot that sees
// the whole room (zone.viewpoint, set in Cave.jsx) and only lets the player look around from
// there (drag to change yaw/pitch, not position) — so "which way is the room" is never in
// question. Mounted after OrbitControls/the other clamps so it has the final say each frame.
function CaveOverviewCamera({ viewpoint }) {
  const { gl, camera } = useThree();
  const yaw = useRef(0);
  const pitch = useRef(0);
  const dragging = useRef(false);
  const last = useRef({ x: 0, y: 0 });
  const targetPos = useMemo(() => new THREE.Vector3(...viewpoint.position), [viewpoint]);

  useEffect(() => {
    const [px, py, pz] = viewpoint.position;
    const [lx, ly, lz] = viewpoint.lookAt;
    const dx = lx - px, dy = ly - py, dz = lz - pz;
    yaw.current = Math.atan2(dx, dz);
    pitch.current = Math.atan2(dy, Math.hypot(dx, dz));
  }, [viewpoint]);

  useEffect(() => {
    const el = gl.domElement;
    const onDown = (e) => {
      dragging.current = true;
      last.current = { x: e.clientX, y: e.clientY };
    };
    const onUp = () => (dragging.current = false);
    const onMove = (e) => {
      if (!dragging.current) return;
      const dx = e.clientX - last.current.x;
      const dy = e.clientY - last.current.y;
      last.current = { x: e.clientX, y: e.clientY };
      yaw.current -= dx * 0.006;
      pitch.current = Math.max(-1.3, Math.min(1.3, pitch.current - dy * 0.006));
    };
    el.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointermove", onMove);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointermove", onMove);
    };
  }, [gl]);

  // Wider FOV while this view is active ("zoom out") — restored on exit so the normal follow
  // camera isn't affected (the Canvas's default fov is 60).
  useEffect(() => {
    camera.fov = 85;
    camera.updateProjectionMatrix();
    return () => {
      camera.fov = 60;
      camera.updateProjectionMatrix();
    };
  }, [camera]);

  useFrame((state) => {
    const cam = state.camera;
    cam.position.lerp(targetPos, 0.15); // smooths the cut when first walking into the room
    const dir = new THREE.Vector3(
      Math.sin(yaw.current) * Math.cos(pitch.current),
      Math.sin(pitch.current),
      Math.cos(yaw.current) * Math.cos(pitch.current)
    );
    cam.lookAt(cam.position.clone().add(dir));
  });

  return null;
}

// Player movement is blocked from ever entering a house, but the orbiting camera is a separate
// object — standing close to a wall and turning around can swing the camera through it (looks
// like walking through walls even though the player character itself stayed outside).
function CameraHouseClamp() {
  useFrame((state) => {
    const cam = state.camera;
    const [x, z] = pushOutOfHouses(cam.position.x, cam.position.z);
    cam.position.x = x;
    cam.position.z = z;
  });
  return null;
}

function enableShadows(scene) {
  scene.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      // shortcut: patches sky showing through tiny gaps/flipped-normal faces in the decimated
      // terrain mesh; if cracks remain, the fix is cleaning up the mesh itself in Blender
      o.material.side = THREE.DoubleSide;
    }
  });
  return scene;
}

function Ground({ scene, onHover, onConfirm }) {
  return (
    <primitive
      object={scene}
      onPointerMove={onHover && ((e) => { e.stopPropagation(); onHover(e.point.x, e.point.z); })}
      onClick={onConfirm && ((e) => { e.stopPropagation(); onConfirm(); })}
    />
  );
}
useGLTF.preload("/models/terrain.glb");

function Shelter({ position }) {
  const { scene } = useGLTF("/models/shelter.glb");
  enableShadows(scene);
  return <primitive object={scene} position={position} />;
}
useGLTF.preload("/models/shelter.glb");

// A frozen lake carved into the terrain (basin dug in Blender) a short walk from the shelter.
// The terrain.glb was scaled 2x in Blender (size and height); everything placed on it in-game
// (shelter, lake, forest extent/exclusion) is positioned in that same doubled coordinate space.
const WORLD_SCALE = 2;
const SHELTER_POS = [40 * WORLD_SCALE, 0]; // [x, z]; y comes from groundHeightAt
const LAKE_POS = [87.63 * WORLD_SCALE, -0.485 * WORLD_SCALE, 27.5 * WORLD_SCALE];
const LAKE_RADIUS = 12 * WORLD_SCALE;

function Ice({ position, radius }) {
  return (
    <mesh position={position} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <circleGeometry args={[radius, 48]} />
      <meshStandardMaterial color="#bcd9ea" transparent opacity={0.85} roughness={0.15} metalness={0.1} />
    </mesh>
  );
}

// deterministic pseudo-random in [0,1), seeded so forest placement is stable across re-renders
function rand(seed) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

// Sketchfab "Tree Animate" clump (3 trees, wind sway via morph targets), CC-BY RandyGF.
// Several imported packs have their pivot at the model's visual/geometric center rather than its
// base, so placing them straight at ground height buries half the model. This re-measures the
// clone's own bounding box and lifts it so its lowest point sits at local y=0.
function groundAlign(object) {
  object.traverse((o) => {
    if (o.isMesh) {
      // shortcut: trees don't cast shadows (hundreds of shadow casters was a real perf hit);
      // upgrade to shadows-on if a GPU instancing pass is ever added for the forest
      o.castShadow = false;
      o.receiveShadow = true;
    }
  });
  const box = new THREE.Box3().setFromObject(object);
  return -box.min.y;
}

function TreeClump({ position, rotationY = 0, scale = 1, animate = false }) {
  const { scene, animations } = useGLTF("/models/tree.glb");
  const { clone, baseOffset } = useMemo(() => {
    const root = scene.clone(true);
    return { clone: root, baseOffset: groundAlign(root) };
  }, [scene]);
  const { actions } = useAnimations(animations, clone);

  useEffect(() => {
    if (!animate) return;
    const action = actions?.MorphBake;
    action?.reset().play();
  }, [actions, animate]);

  return (
    <group position={position} rotation={[0, rotationY, 0]} scale={scale}>
      <primitive object={clone} position={[0, baseOffset, 0]} />
    </group>
  );
}
useGLTF.preload("/models/tree.glb");

// Player-built houses, placed anywhere on the map (not a fixed plot). Exterior is a cleaned-up
// Sketchfab house (car/driveway/tree/ivy stripped out in Blender), scaled down to a cozy-cottage
// size. Walking up to one's door lets you enter — your own to edit, anyone else's to look around.
const HOUSE_SCALE = 0.4;
const HOUSE_ENTER_RADIUS = 6;
const HOUSE_SLOPE_CHECK_RADIUS = 7;
const HOUSE_MAX_SLOPE_DROP = 3;
// Collision now blocks a house's footprint unconditionally (even for its own owner), so
// confirming a placement too close to yourself would trap you inside it the instant it's built.
// The footprint's own half-diagonal is ~7m (halfW~4 x halfD~5.7), so this has to clear that with
// real margin, not just be "a few metres".
const HOUSE_MIN_SELF_DISTANCE = 10;

const STAIR_COUNT = 5;
const STAIR_DEPTH = 0.5;
const STAIR_WIDTH = 2.2;

// Color variants: same geometry/pivot as houseExterior.glb, only the wall/roof material differs
// (baked-pixel tint, not a shader node — Blender's glTF exporter silently drops node-graph color
// mixes, so the tint has to be in the texture itself to survive export). Keep the `id`s in sync
// with VALID_STYLES in server/index.js.
const HOUSE_STYLES = [
  { id: "base", label: "기본", file: "/models/houseExterior.glb", swatch: "#6b8a8a" },
  { id: "red", label: "레드", file: "/models/houseExterior_red.glb", swatch: "#b4654b" },
  { id: "green", label: "그린", file: "/models/houseExterior_green.glb", swatch: "#7a9a6b" },
  { id: "mustard", label: "머스타드", file: "/models/houseExterior_mustard.glb", swatch: "#c2a23f" },
  { id: "lavender", label: "라벤더", file: "/models/houseExterior_lavender.glb", swatch: "#a98fc2" },
  { id: "charcoal", label: "차콜", file: "/models/houseExterior_charcoal.glb", swatch: "#54575c" },
];
const HOUSE_STYLE_FILES = Object.fromEntries(HOUSE_STYLES.map((s) => [s.id, s.file]));
const styleFile = (style) => HOUSE_STYLE_FILES[style] || HOUSE_STYLE_FILES.base;

// Ground under a house footprint is rarely flat, so instead of sinking into (or floating above)
// a slope, the house's floor sits at the HIGHEST corner of its footprint, and a stilt/foundation
// platform fills the gap down to the LOWEST corner — like a real hillside cabin on piers, with a
// staircase built against whichever side of that platform is lowest (biggest drop).
function HousePlot({ houseId, ownerNickname, terrainMesh, x, z, rotY = 0, style = "base" }) {
  const { scene } = useGLTF(styleFile(style));
  const { clone, baseOffset, box } = useMemo(() => {
    const root = scene.clone(true);
    enableShadows(root);
    const b = new THREE.Box3().setFromObject(root);
    return { clone: root, baseOffset: -b.min.y, box: b };
  }, [scene]);

  const toWorld = (lx, lz) => {
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    return [x + lx * cos - lz * sin, z + lx * sin + lz * cos];
  };

  const { floorY, platform, stairs } = useMemo(() => {
    const minX = box.min.x * HOUSE_SCALE;
    const maxX = box.max.x * HOUSE_SCALE;
    const minZ = box.min.z * HOUSE_SCALE;
    const maxZ = box.max.z * HOUSE_SCALE;
    const corners = [
      [minX, minZ],
      [minX, maxZ],
      [maxX, minZ],
      [maxX, maxZ],
    ];
    let maxCornerY = -Infinity;
    let minCornerY = Infinity;
    for (const [lx, lz] of corners) {
      const [wx, wz] = toWorld(lx, lz);
      const h = groundHeightAt(terrainMesh, wx, wz);
      if (h > maxCornerY) maxCornerY = h;
      if (h < minCornerY) minCornerY = h;
    }
    const floor = maxCornerY + 0.05; // small margin so the floor never pokes below ground

    // Pick whichever of the 4 edges sits over the lowest ground — that's where the drop (and so
    // the need for stairs) is biggest.
    const midZ = (minZ + maxZ) / 2;
    const midX = (minX + maxX) / 2;
    const edges = [
      { mid: [minX, midZ], normal: [-1, 0] },
      { mid: [maxX, midZ], normal: [1, 0] },
      { mid: [midX, minZ], normal: [0, -1] },
      { mid: [midX, maxZ], normal: [0, 1] },
    ];
    let stairEdge = edges[0];
    let lowestEdgeY = Infinity;
    for (const edge of edges) {
      const [wx, wz] = toWorld(edge.mid[0], edge.mid[1]);
      const h = groundHeightAt(terrainMesh, wx, wz);
      if (h < lowestEdgeY) {
        lowestEdgeY = h;
        stairEdge = edge;
      }
    }

    // The ground can keep dropping past the edge itself, so anchoring the stair base on just the
    // edge sample left the bottom step floating above the real slope there (unclimbable — no
    // ground to step onto). Sample a few points out along the run and use the lowest of those as
    // the true base, so the bottom step always reaches down to meet actual terrain.
    const runLength = STAIR_COUNT * STAIR_DEPTH;
    let groundBase = lowestEdgeY;
    for (let s = 1; s <= STAIR_COUNT; s++) {
      const dist = (runLength * s) / STAIR_COUNT;
      const [wx, wz] = toWorld(
        stairEdge.mid[0] + stairEdge.normal[0] * dist,
        stairEdge.mid[1] + stairEdge.normal[1] * dist
      );
      const h = groundHeightAt(terrainMesh, wx, wz);
      if (h < groundBase) groundBase = h;
    }

    const rise = (floor - groundBase) / STAIR_COUNT;
    const steps = [];
    for (let i = 0; i < STAIR_COUNT; i++) {
      const depth = STAIR_DEPTH * (STAIR_COUNT - i);
      const thickness = (i + 1) * rise;
      steps.push({
        depth,
        thickness,
        localY: groundBase - floor + thickness / 2,
        offset: depth / 2,
      });
    }

    return {
      floorY: floor,
      platform: {
        width: maxX - minX,
        depth: maxZ - minZ,
        height: Math.max(0.1, floor - minCornerY + 0.3),
        centerX: midX,
        centerZ: midZ,
      },
      stairs: { edge: stairEdge, steps },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box, x, z, rotY, terrainMesh]);

  const platformRef = useRef();
  const stairRefs = useRef([]);

  useEffect(() => {
    // The model's pivot isn't centred in its own footprint (platform.centerX/Z is the offset
    // from it to the true centre), so the collision rectangle has to be registered around that
    // true centre in world space — using the raw pivot (x, z) here left the blocked rectangle
    // shifted off from the visible building, blocking one side and leaving the other open.
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    const centerX = x + platform.centerX * cos - platform.centerZ * sin;
    const centerZ = z + platform.centerX * sin + platform.centerZ * cos;
    houseColliders.push({
      id: houseId,
      ownerNickname,
      x: centerX,
      z: centerZ,
      rotY,
      halfW: platform.width / 2,
      halfD: platform.depth / 2,
      floorY,
    });
    const platformMesh = platformRef.current;
    const stairMeshes = stairRefs.current.slice();
    if (platformMesh) walkableExtras.push(platformMesh);
    for (const m of stairMeshes) if (m) walkableExtras.push(m);

    return () => {
      const ci = houseColliders.findIndex((c) => c.id === houseId);
      if (ci !== -1) houseColliders.splice(ci, 1);
      if (platformMesh) {
        const wi = walkableExtras.indexOf(platformMesh);
        if (wi !== -1) walkableExtras.splice(wi, 1);
      }
      for (const m of stairMeshes) {
        if (!m) continue;
        const wi = walkableExtras.indexOf(m);
        if (wi !== -1) walkableExtras.splice(wi, 1);
      }
    };
  }, [houseId, ownerNickname, x, z, rotY, platform, floorY]);

  const [nx, nz] = stairs.edge.normal;

  return (
    <group position={[x, floorY, z]} rotation={[0, rotY, 0]}>
      <group scale={HOUSE_SCALE}>
        <primitive object={clone} position={[0, baseOffset, 0]} />
      </group>
      <mesh
        ref={platformRef}
        position={[platform.centerX, -platform.height / 2, platform.centerZ]}
        receiveShadow
        castShadow
      >
        <boxGeometry args={[platform.width, platform.height, platform.depth]} />
        <meshStandardMaterial color="#6b5a46" roughness={0.9} />
      </mesh>
      {stairs.steps.map((s, i) => (
        <mesh
          key={i}
          ref={(m) => (stairRefs.current[i] = m)}
          position={[
            stairs.edge.mid[0] + nx * s.offset,
            s.localY,
            stairs.edge.mid[1] + nz * s.offset,
          ]}
          receiveShadow
          castShadow
        >
          <boxGeometry
            args={[nx !== 0 ? s.depth : STAIR_WIDTH, s.thickness, nz !== 0 ? s.depth : STAIR_WIDTH]}
          />
          <meshStandardMaterial color="#6b5a46" roughness={0.9} />
        </mesh>
      ))}
    </group>
  );
}
for (const s of HOUSE_STYLES) useGLTF.preload(s.file);

function Houses({ houses, terrainMesh }) {
  return Object.values(houses).map((h) => (
    <HousePlot
      key={h.id}
      houseId={h.id}
      ownerNickname={h.nickname}
      terrainMesh={terrainMesh}
      x={h.x}
      z={h.z}
      rotY={h.rotY}
      style={h.style}
    />
  ));
}

// Translucent preview shown while placing a house: no collider/stair registration, just a visual
// (ground-aligned the same way HousePlot's real model is) so the player can see where and which
// way it'll face before committing.
function PlacementGhost({ terrainMesh, ghost }) {
  const { scene } = useGLTF(styleFile(ghost.style));
  const { clone, baseOffset } = useMemo(() => {
    const root = scene.clone(true);
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.material = o.material.clone();
      o.material.transparent = true;
      o.material.opacity = 0.45;
      o.material.depthWrite = false;
    });
    const b = new THREE.Box3().setFromObject(root);
    return { clone: root, baseOffset: -b.min.y };
  }, [scene]);

  const y = groundHeightAt(terrainMesh, ghost.x, ghost.z);

  return (
    <group position={[ghost.x, y, ghost.z]} rotation={[0, ghost.rotY, 0]}>
      <group scale={HOUSE_SCALE}>
        <primitive object={clone} position={[0, baseOffset, 0]} />
      </group>
    </group>
  );
}

const SHELTER_CLEARANCE = 16 * WORLD_SCALE;
// Grid step scales with the map so the total tree count (and thus perf) stays the same even
// though the area to cover is now WORLD_SCALE^2 times bigger.
const GRID_STEP = 26 * WORLD_SCALE;
const MAP_HALF_EXTENT = 330 * WORLD_SCALE;
const KEEP_RATE = 0.3;

// One grid cell per candidate spot (jittered so it doesn't look like a grid). groundHeightOrNull
// drops any spot that falls off the (irregularly shaped) terrain mesh instead of floating a tree
// at y=0, and TreeClump's groundAlign pins each tree's own base to the sampled ground height.
const GRID_SPOTS = [];
for (let gx = -MAP_HALF_EXTENT; gx <= MAP_HALF_EXTENT; gx += GRID_STEP) {
  for (let gz = -MAP_HALF_EXTENT; gz <= MAP_HALF_EXTENT; gz += GRID_STEP) {
    const seed = gx * 92.1 + gz * 51.7;
    const x = gx + (rand(seed) - 0.5) * GRID_STEP * 0.8;
    const z = gz + (rand(seed + 0.1) - 0.5) * GRID_STEP * 0.8;
    if (Math.hypot(x - SHELTER_POS[0], z - SHELTER_POS[1]) < SHELTER_CLEARANCE) continue;
    if (Math.hypot(x - LAKE_POS[0], z - LAKE_POS[2]) < LAKE_RADIUS + 4) continue;
    if (rand(seed + 0.4) > KEEP_RATE) continue;
    GRID_SPOTS.push({ key: seed, x, z, seed });
  }
}

function Forest({ terrainMesh }) {
  const trees = useMemo(() => {
    const out = [];
    for (const spot of GRID_SPOTS) {
      const y = groundHeightOrNull(terrainMesh, spot.x, spot.z);
      if (y === null) continue;
      out.push({
        key: spot.key,
        x: spot.x,
        y,
        z: spot.z,
        rotationY: rand(spot.seed + 0.2) * Math.PI * 2,
        scale: 0.8 + rand(spot.seed + 0.8) * 0.6,
        // Only a fraction sway in the wind: an AnimationMixer per clump adds up fast, and it's
        // not noticeable which ones are still at this density anyway.
        animate: rand(spot.seed + 0.9) < 0.15,
      });
    }
    return out;
  }, [terrainMesh]);

  return trees.map((t) => (
    <TreeClump key={t.key} position={[t.x, t.y, t.z]} rotationY={t.rotationY} scale={t.scale} animate={t.animate} />
  ));
}

function World({ others, houses, onMove, appearance, onTerrain, placing, ghost, onGhostMove, onConfirmPlacement, plateOccupancy }) {
  const { scene } = useGLTF("/models/terrain.glb");
  enableShadows(scene);
  const terrainMesh = scene.children.find((o) => o.isMesh) || scene;
  if (terrainMesh.geometry && !terrainMesh.geometry.boundsTree) {
    terrainMesh.geometry.computeBoundsTree();
  }
  const shelterY = useMemo(
    () => groundHeightAt(terrainMesh, SHELTER_POS[0], SHELTER_POS[1]),
    [terrainMesh]
  );

  useEffect(() => {
    onTerrain?.(terrainMesh);
  }, [terrainMesh, onTerrain]);

  return (
    <>
      <Ground scene={scene} onHover={placing ? onGhostMove : undefined} onConfirm={placing ? onConfirmPlacement : undefined} />
      <Forest terrainMesh={terrainMesh} />
      <Shelter position={[SHELTER_POS[0], shelterY, SHELTER_POS[1]]} />
      <Ice position={LAKE_POS} radius={LAKE_RADIUS} />
      <CaveSystem plateOccupancy={plateOccupancy} />
      <Houses houses={houses} terrainMesh={terrainMesh} />
      {placing && <PlacementGhost terrainMesh={terrainMesh} ghost={ghost} />}
      <Me onMove={onMove} terrainMesh={terrainMesh} appearance={appearance} />
      {Object.values(others).map((p) => (
        <Player key={p.id} position={[p.x, p.y, p.z]} rotY={p.rotY} appearance={p.appearance} />
      ))}
    </>
  );
}

export default function Scene({ nickname, appearance, onOpenHouse }) {
  const [others, setOthers] = useState({});
  const [houses, setHouses] = useState({});
  const [nearbyHouse, setNearbyHouse] = useState(null);
  const [chatLog, setChatLog] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [terrainMesh, setTerrainMesh] = useState(null);
  const [placing, setPlacing] = useState(false);
  const [ghost, setGhost] = useState({ x: 0, z: 0, rotY: 0, style: "base" });
  const [caveViewpoint, setCaveViewpoint] = useState(null);
  const [followOverride, setFollowOverride] = useState(false);
  const [debugText, setDebugText] = useState("");
  const [plateOccupancy, setPlateOccupancy] = useState({});
  const controlsRef = useRef();
  const lastCoopEmitAt = useRef(0);

  // shortcut: remove this effect + the debug readout below once the cave overview viewpoint in
  // Cave.jsx is tuned to taste.
  useEffect(() => {
    const id = setInterval(() => {
      setDebugText(
        `x:${camDebug.x.toFixed(2)} y:${camDebug.y.toFixed(2)} z:${camDebug.z.toFixed(2)} yaw:${camDebug.yaw.toFixed(3)} pitch:${camDebug.pitch.toFixed(3)}`
      );
    }, 200);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    socket.emit("join", { nickname, appearance });

    socket.on("players", (players) => {
      const copy = { ...players };
      delete copy[socket.id];
      setOthers(copy);
    });
    socket.on("player-joined", (p) => setOthers((prev) => ({ ...prev, [p.id]: p })));
    socket.on("player-moved", (p) =>
      setOthers((prev) => (prev[p.id] ? { ...prev, [p.id]: p } : prev))
    );
    socket.on("player-left", (id) =>
      setOthers((prev) => {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      })
    );
    socket.on("chat", (msg) => setChatLog((prev) => [...prev.slice(-49), msg]));

    socket.on("houses", (list) => {
      const map = {};
      for (const h of list) map[h.id] = h;
      setHouses(map);
    });
    socket.on("house:placed", (h) => setHouses((prev) => ({ ...prev, [h.id]: h })));
    socket.on("house:place-rejected", ({ reason }) => {
      if (reason === "too-close") alert("다른 집이랑 너무 가까워요. 조금 떨어진 곳에서 다시 시도해주세요.");
    });
    socket.on("house:removed", ({ id }) =>
      setHouses((prev) => {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      })
    );

    // Covers both the co-op payout and (once built) the chest/mining rewards — all three go
    // through the same server-side grantCaveReward, so one handler covers all of them.
    socket.on("cave:reward", ({ already, stored, itemType, coop }) => {
      if (already) return; // silent — the player already knows they just tried an on-cooldown thing
      if (!itemType) return;
      const label = coop ? "협동 보상으로" : "동굴에서";
      alert(
        stored
          ? `${label} ${itemType} 아이템을 발견해서 집에 보관했어요!`
          : `${label} ${itemType} 아이템을 발견했지만, 보관할 집이 없어요. 집을 먼저 지어보세요!`
      );
    });

    const unbind = bindMovementKeys();

    return () => {
      socket.off("players");
      socket.off("player-joined");
      socket.off("player-moved");
      socket.off("player-left");
      socket.off("chat");
      socket.off("houses");
      socket.off("house:placed");
      socket.off("house:place-rejected");
      socket.off("house:removed");
      socket.off("cave:reward");
      unbind();
    };
  }, [nickname]);

  // othersRef mirrors the others state into a ref so the polling loop below can read a fresh
  // value every tick without needing to tear down/recreate its setInterval on every single
  // position update broadcast from other players (which would reset its 300ms cadence constantly).
  const othersRef = useRef(others);
  useEffect(() => {
    othersRef.current = others;
  }, [others]);

  // Polls localPlayerPos (a plain mutable object, updated every frame inside the canvas) against
  // known house positions so the "들어가기" prompt can live outside the Canvas as normal DOM.
  useEffect(() => {
    const id = setInterval(() => {
      const p = localPlayerPos;
      let found = null;
      for (const h of Object.values(houses)) {
        if (Math.hypot(h.x - p.x, h.z - p.z) < HOUSE_ENTER_RADIUS) {
          found = h;
          break;
        }
      }
      setNearbyHouse(found);

      const vp = findCaveViewpointAt(p.x, p.z);
      setCaveViewpoint((prev) => {
        if (vp === prev) return prev;
        if (!vp) setFollowOverride(false); // reset so the next room entered defaults to overview
        return vp;
      });

      // Co-op plates: whoever (self or another player) is within a plate's radius "occupies" it.
      // Two plates held by two *different* nicknames at once fires the attempt — server dedupes
      // via its own cooldown, so it's fine if both players' clients notice this at the same time.
      if (caveCoopPlates.length) {
        const occ = {};
        for (const plate of caveCoopPlates) {
          if (Math.hypot(plate.x - p.x, plate.z - p.z) < plate.radius) {
            occ[plate.id] = nickname;
            continue;
          }
          for (const other of Object.values(othersRef.current)) {
            if (Math.hypot(plate.x - other.x, plate.z - other.z) < plate.radius) {
              occ[plate.id] = other.nickname;
              break;
            }
          }
        }
        setPlateOccupancy(occ);

        const byCave = {};
        for (const plate of caveCoopPlates) (byCave[plate.caveId] ??= []).push(plate.id);
        for (const [caveId, plateIds] of Object.entries(byCave)) {
          const nicks = plateIds.map((id) => occ[id]).filter(Boolean);
          const distinct = new Set(nicks);
          if (nicks.length === plateIds.length && distinct.size === plateIds.length) {
            const now = Date.now();
            if (now - lastCoopEmitAt.current > 4000) {
              lastCoopEmitAt.current = now;
              socket.emit("cave:coop", { nicknames: [...distinct], gateId: `${caveId}-gate` });
            }
          }
        }
      }
    }, 300);
    return () => clearInterval(id);
  }, [houses, nickname]);

  const sendChat = () => {
    if (!chatInput.trim()) return;
    socket.emit("chat", chatInput.trim());
    setChatInput("");
  };

  const startPlacing = () => {
    setGhost((g) => ({ x: localPlayerPos.x, z: localPlayerPos.z, rotY: 0, style: g.style }));
    setPlacing(true);
  };

  const confirmPlacement = () => {
    const { x, z, rotY, style } = ghost;
    if (Math.hypot(x - localPlayerPos.x, z - localPlayerPos.z) < HOUSE_MIN_SELF_DISTANCE) {
      alert("너무 가까이에 짓고 있어요 — 집 충돌에 본인도 막히니, 조금 떨어진 곳을 가리켜주세요.");
      return;
    }
    // Conservative circle covering the house footprint regardless of its rotation (actual
    // footprint is ~8x11m at HOUSE_SCALE, half-diagonal ~7m) — reject spots too steep for the
    // stilt platform (HousePlot) to cover without looking absurd.
    let minY = Infinity;
    let maxY = -Infinity;
    for (let deg = 0; deg < 360; deg += 60) {
      const rad = (deg * Math.PI) / 180;
      const h = groundHeightAt(terrainMesh, x + Math.cos(rad) * HOUSE_SLOPE_CHECK_RADIUS, z + Math.sin(rad) * HOUSE_SLOPE_CHECK_RADIUS);
      if (h < minY) minY = h;
      if (h > maxY) maxY = h;
    }
    if (maxY - minY > HOUSE_MAX_SLOPE_DROP) {
      alert("여기는 땅이 너무 가팔라요. 좀 더 평평한 곳에서 지어보세요.");
      return;
    }
    socket.emit("house:place", { x, z, rotY, style });
    setPlacing(false);
  };

  // Q/E rotate the ghost, Escape cancels — plain keys since the Canvas-level bindMovementKeys
  // guards against chat-input focus already, and OrbitControls is disabled below while placing.
  useEffect(() => {
    if (!placing) return;
    const onKeyDown = (e) => {
      if (document.activeElement?.tagName === "INPUT") return;
      if (e.code === "KeyQ") setGhost((g) => ({ ...g, rotY: g.rotY - Math.PI / 12 }));
      if (e.code === "KeyE") setGhost((g) => ({ ...g, rotY: g.rotY + Math.PI / 12 }));
      if (e.code === "Escape") setPlacing(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [placing]);

  useEffect(() => {
    if (controlsRef.current) controlsRef.current.enabled = !placing;
  }, [placing]);

  const enterNearbyHouse = () => {
    if (!nearbyHouse) return;
    onOpenHouse(nearbyHouse.id);
  };

  // Picks whichever of a nickname's houses was built most recently (highest id, since ids are
  // auto-increment) — a quick-access shortcut; walking up to a specific one still works too.
  const latestHouseOf = (ownerNickname) => {
    const owned = Object.values(houses).filter((h) => h.nickname === ownerNickname);
    if (owned.length === 0) return null;
    return owned.reduce((a, b) => (b.id > a.id ? b : a));
  };

  const openMyHouse = () => {
    const mine = latestHouseOf(nickname);
    if (!mine) {
      alert("아직 지은 집이 없어요. 먼저 '여기에 집 짓기'로 지어보세요.");
      return;
    }
    onOpenHouse(mine.id);
  };

  return (
    <div className="scene-wrap">
      <PuzzleOverlay nickname={nickname} />
      <Canvas shadows camera={{ position: [0, 6, 8], fov: 60, far: 6000 }}>
        <GradientSky top="#8fa7bd" bottom="#eef2f5" />
        <ambientLight intensity={0.65} color="#dce8f5" />
        <directionalLight
          position={[120, 90, 60]}
          intensity={1.3}
          color="#eaf2fb"
          castShadow
          shadow-mapSize={[2048, 2048]}
          shadow-camera-left={-200}
          shadow-camera-right={200}
          shadow-camera-top={200}
          shadow-camera-bottom={-200}
          shadow-camera-far={600}
          shadow-bias={-0.0015}
          shadow-normalBias={0.4}
        />
        <Suspense fallback={null}>
          <World
            others={others}
            houses={houses}
            onMove={(p) => socket.emit("move", p)}
            appearance={appearance}
            onTerrain={setTerrainMesh}
            placing={placing}
            ghost={ghost}
            onGhostMove={(x, z) => setGhost((g) => ({ ...g, x, z }))}
            onConfirmPlacement={confirmPlacement}
            plateOccupancy={plateOccupancy}
          />
        </Suspense>
        <CameraRig controlsRef={controlsRef} />
        <OrbitControls
          ref={controlsRef}
          enabled={!(caveViewpoint && !followOverride)}
          enablePan={false}
          maxPolarAngle={Math.PI - 0.1}
          minDistance={3}
          maxDistance={1000}
        />
        <CameraTerrainCollision terrainMesh={terrainMesh} controlsRef={controlsRef} />
        <CameraHouseClamp />
        {caveViewpoint && !followOverride && <CaveOverviewCamera viewpoint={caveViewpoint} />}
        <CamDebugCapture />
        <EffectComposer>
          <Bloom luminanceThreshold={0.4} intensity={0.4} mipmapBlur />
          <Vignette eskil={false} offset={0.2} darkness={0.5} />
        </EffectComposer>
      </Canvas>

      <div className="hud">
        <div className="players-count">접속자: {Object.keys(others).length + 1}명</div>
        <button className="house-btn" onClick={openMyHouse}>
          내 집으로
        </button>
        <button className="house-btn" onClick={startPlacing} disabled={placing}>
          여기에 집 짓기
        </button>
        {caveViewpoint && (
          <button className="house-btn" onClick={() => setFollowOverride((v) => !v)}>
            {followOverride ? "전체 보기" : "내 시점으로 보기"}
          </button>
        )}
        {caveViewpoint && followOverride && (
          <div style={{ color: "#fff", fontSize: 12, fontFamily: "monospace" }}>{debugText}</div>
        )}
        {/* shortcut: temporary debug readout for the co-op plate bug, remove once fixed */}
        <div style={{ color: "#fff", fontSize: 12, fontFamily: "monospace" }}>
          plates: {JSON.stringify(plateOccupancy)}
        </div>
      </div>

      {placing && (
        <div className="enter-prompt">
          <div className="style-picker">
            {HOUSE_STYLES.map((s) => (
              <button
                key={s.id}
                className={`style-swatch${ghost.style === s.id ? " selected" : ""}`}
                style={{ background: s.swatch }}
                title={s.label}
                onClick={() => setGhost((g) => ({ ...g, style: s.id }))}
              />
            ))}
          </div>
          <div>클릭: 짓기 &nbsp;·&nbsp; Q/E: 회전 &nbsp;·&nbsp; ESC: 취소</div>
        </div>
      )}

      {!placing && nearbyHouse && (
        <div className="enter-prompt">
          <button onClick={enterNearbyHouse}>
            {nearbyHouse.nickname === nickname ? "내 집 들어가기" : `${nearbyHouse.nickname}님의 집 들어가기`}
          </button>
        </div>
      )}

      {Object.keys(others).length > 0 && (
        <div className="visit-list">
          {Object.values(others).map((p) => {
            const theirHouse = latestHouseOf(p.nickname);
            return (
              <div key={p.id} className="visit-row">
                <span>{p.nickname}</span>
                {theirHouse && <button onClick={() => onOpenHouse(theirHouse.id)}>놀러가기</button>}
              </div>
            );
          })}
        </div>
      )}

      <div className="chat">
        <div className="chat-log">
          {chatLog.map((m, i) => (
            <div key={i}>
              <b>{m.nickname}</b>: {m.text}
            </div>
          ))}
        </div>
        <div className="chat-input">
          <input
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && sendChat()}
            placeholder="메시지를 입력하세요 (이동: WASD, 점프: Space)"
          />
          <button onClick={sendChat}>전송</button>
        </div>
      </div>
    </div>
  );
}
