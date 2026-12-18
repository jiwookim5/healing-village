import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF, useAnimations } from "@react-three/drei";
import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { caveZones, caveWallColliders, caveCoopPlates, caveGates } from "./world";
import { socket } from "./socket";

useGLTF.preload("/models/button.glb");
useGLTF.preload("/models/treasure_chest.glb");

// Cave geometry is now real terrain (carved into terrain.glb in Blender, see PROGRESS.md) — this
// component only registers the invisible gameplay zones that let the player actually walk inside
// it (see the comment above caveZones in world.js for why a plain terrain raycast can't do this)
// and drops in a light so the hand-carved interior isn't pitch black.
const CAVES = [
  {
    id: "cave-east",
    x: 507.362,
    z: -315.175,
    nx: 0.342,
    nz: -0.9397,
    floorY: 42.445,
    // (depth start, depth end, half-width, height) along the tunnel's inward axis. Each halfW/height
    // is the true carved minimum across that span (see the ring list in the Blender script) minus a
    // small ~1.5-2 unit margin for the player's own radius — NOT a blanket shrink, since the real
    // rock is a dome (full width at floor level, narrowing only near the ceiling), so a tight margin
    // still leaves headroom everywhere the zone actually allows walking.
    // d0 for the first zone is exactly 0, confirmed empirically (scanned real terrain.glb with
    // Blender): the natural outer slope rises smoothly from d=-8 up to d=-1 (plain terrain raycast
    // already gets this right on its own, no override needed or wanted), then the carved floor
    // starts dead flat at floorY starting exactly at d=0. The -5..-1 span is the cutter's own
    // "overshoot" (dug a few units past the real rock face purely so the boolean would cleanly
    // open the mouth, see the Blender script) — it was never real ground, just open air in front of
    // the cliff. An earlier version of this zone started at d=-5 to try to fix a different
    // (stutter) bug and ended up overriding that open-air span with the tunnel's floorY, which is
    // *higher* than the real slope there — that's what put the player floating in mid-air outside
    // the mountain.
    // Interior scaled up 15% (re-dug in Blender) past the original figures noted in these
    // comments — halfW/height below already reflect the bigger carve.
    zones: [
      { d0: 0, d1: 18, halfW: 7.5, height: 11.5 }, // entrance passage (true min ~9.2 wide / 13.8 tall)
      // overview: true marks this as a room worth a fixed "see the whole thing" camera
      // (findCaveViewpointAt in world.js), since the usual follow camera has nowhere to back
      // up to in a room this size without immediately hitting a wall.
      { d0: 17, d1: 47, halfW: 8.5, height: 12.5, overview: true }, // inner room (true min ~10.35 wide / 14.95 tall), deepened from d1 38
    ],
    // A one-way ward sealing the room off from the passage — closed by default, blocks going
    // *deeper* only (see blockedByClosedGate in world.js), so someone already inside can always
    // walk back out even while it's shut. Sits right at the passage/room boundary (d=17).
    // halfW/height here are the (conservative) collision footprint; visualHalfW/visualHeight are
    // the *true* carved tunnel cross-section at this depth (d=18 ring: halfw 10.35, height 14.95 —
    // see the Blender script) so the barrier mesh fills the real dome-shaped opening with no gaps
    // at the corners, rather than a plain rectangle that leaves the arched top uncovered.
    gate: { depth: 17, halfW: 7, halfD: 1.5, height: 9, visualHalfW: 10.5, visualHeight: 15 },
    // Two pressure plates in front of the gate (on the passage side — they have to be reachable
    // without the gate already being open, or nobody could ever trigger it). A different player
    // standing on each at the same time opens the gate for a minute (see world.js's
    // caveCoopPlates/caveGates and Scene.jsx's occupancy check).
    // lateral ±7 puts these right up against the passage's side walls (the wall collider itself
    // starts at halfW(7.5)+1.5 — see the side-wall loop below — so 7 is as close as a player can
    // actually stand without being blocked), for a believable wall-mounted look.
    coopPlates: [
      { id: "cave-east-plateA", depth: 11, lateral: -7 },
      { id: "cave-east-plateB", depth: 11, lateral: 7 },
    ],
    // The payoff for getting the gate open — tucked in a back corner of the room, past the
    // widest point, well clear of the overview camera's framing and the gate itself.
    chest: { id: "cave-east-chest", depth: 44, lateral: -7.5 },
  },
  {
    // A second mountain — same recipe as cave-east, but note the entrance point had to be
    // nudged 35 units sideways from where it was first measured: the original spot sat right on
    // top of a pre-existing crack in the decimated terrain mesh (~25 real boundary/open edges
    // within a 60-unit radius), which made every boolean cutter tried there (organic rings, then
    // plain boxes, with both EXACT and MANIFOLD solvers) silently fail to actually remove any
    // material. Confirmed clean (0 boundary edges within 25 units) before digging here.
    id: "cave-north",
    x: -321.055,
    z: 56.824,
    nx: -0.7371,
    nz: -0.6758,
    floorY: 24.924,
    // Enlarged 15% past the figures noted above (re-dug in Blender) — halfW/height below
    // already reflect the bigger carve. A plain 15% size-up (same depths, no bigger) was the
    // one enlargement that actually worked reliably here: two earlier attempts at a visibly
    // bigger/deeper room (same recipe that worked fine for cave-east) silently failed the
    // boolean cut outright and even tore new holes in the terrain mesh nearby, with or without
    // per-vertex jitter — this mountain's geometry near here just doesn't tolerate a much larger
    // cutter the way cave-east's does.
    zones: [
      { d0: 0, d1: 20, halfW: 5.5, height: 7 }, // entrance passage (true min ~6.9 wide / 9.2 tall)
      { d0: 19, d1: 48, halfW: 9, height: 18, overview: true }, // inner room (true min ~10.3 wide / 20.7 tall)
    ],
  },
];

export default function CaveSystem({ plateOccupancy = {} }) {
  const [gateOpenUntil, setGateOpenUntil] = useState({});

  useEffect(() => {
    const addedZones = [];
    const addedWalls = [];
    const addedPlates = [];
    const addedGates = [];
    const gateOpenUntilByGate = {}; // mirrors gateOpenUntil state, read by the ticking interval below

    for (const cave of CAVES) {
      // forward = into the mountain (opposite of the entrance's outward-facing normal);
      // right = perpendicular to forward, in the horizontal plane. Both already unit vectors
      // since (nx, nz) is normalized.
      const fwdX = -cave.nx;
      const fwdZ = -cave.nz;
      const rightX = fwdZ;
      const rightZ = -fwdX;

      for (const z of cave.zones) {
        const centerD = (z.d0 + z.d1) / 2;
        const halfD = (z.d1 - z.d0) / 2;
        const cx = cave.x + fwdX * centerD;
        const cz = cave.z + fwdZ * centerD;
        const zone = {
          x: cx,
          z: cz,
          fwdX,
          fwdZ,
          rightX,
          rightZ,
          halfW: z.halfW,
          halfD,
          floorY: cave.floorY,
          ceilingY: cave.floorY + z.height,
        };
        if (z.overview && cave.id === "cave-east") {
          // Hand-measured in-game (stood at the angle that looked right, read camDebug off the
          // screen — see Scene.jsx's CamDebugCapture) rather than computed from the room's
          // geometry: formula-based guesses kept over/under-shooting the framing the user wanted.
          const measured = [504.61, 46.93, -306.04]; // measured y 44.93, raised a bit
          const yaw = -0.379;
          const pitch = -0.151;
          const dir = [
            Math.sin(yaw) * Math.cos(pitch),
            Math.sin(pitch),
            Math.cos(yaw) * Math.cos(pitch),
          ];
          const forwardStep = 5; // nudged a little further into the room along the same look direction
          const position = [
            measured[0] + dir[0] * forwardStep,
            measured[1] + dir[1] * forwardStep,
            measured[2] + dir[2] * forwardStep,
          ];
          const lookDist = 15;
          zone.viewpoint = {
            position,
            lookAt: [
              position[0] + dir[0] * lookDist,
              position[1] + dir[1] * lookDist,
              position[2] + dir[2] * lookDist,
            ],
          };
        } else if (z.overview) {
          // Not hand-tuned yet (see Scene.jsx's CamDebugCapture to measure a better one in-game)
          // — a generic corner-of-the-room placement in the meantime, same idea as cave-east's
          // first attempt before it was measured.
          const eyeD = z.d0 + 2;
          const eyeLat = -(z.halfW - 2);
          const eyeY = cave.floorY + z.height - 1.5;
          zone.viewpoint = {
            position: [cave.x + fwdX * eyeD + rightX * eyeLat, eyeY, cave.z + fwdZ * eyeD + rightZ * eyeLat],
            lookAt: [cave.x + fwdX * centerD, cave.floorY + 4, cave.z + fwdZ * centerD],
          };
        }
        caveZones.push(zone);
        addedZones.push(zone);

        // side walls, flanking the zone left/right; the mouth (first zone's d0 end) is left open
        for (const side of [1, -1]) {
          const offset = side * (z.halfW + 1.5);
          const wall = {
            x: cx + rightX * offset,
            z: cz + rightZ * offset,
            fwdX,
            fwdZ,
            rightX,
            rightZ,
            halfW: 1.5,
            halfD,
          };
          caveWallColliders.push(wall);
          addedWalls.push(wall);
        }
      }

      // back wall, sealing the far end of the last (deepest) zone
      const last = cave.zones[cave.zones.length - 1];
      const backD = last.d1 + 1.5;
      const backWall = {
        x: cave.x + fwdX * backD,
        z: cave.z + fwdZ * backD,
        fwdX,
        fwdZ,
        rightX,
        rightZ,
        halfW: last.halfW + 2,
        halfD: 1.5,
      };
      caveWallColliders.push(backWall);
      addedWalls.push(backWall);

      for (const p of cave.coopPlates ?? []) {
        const plate = {
          id: p.id,
          caveId: cave.id,
          x: cave.x + fwdX * p.depth + rightX * p.lateral,
          z: cave.z + fwdZ * p.depth + rightZ * p.lateral,
          radius: 3,
        };
        caveCoopPlates.push(plate);
        addedPlates.push(plate);
      }

      if (cave.gate) {
        const g = cave.gate;
        const gateObj = {
          id: `${cave.id}-gate`,
          x: cave.x + fwdX * g.depth,
          z: cave.z + fwdZ * g.depth,
          fwdX,
          fwdZ,
          rightX,
          rightZ,
          halfW: g.halfW,
          halfD: g.halfD,
          closed: true,
        };
        caveGates.push(gateObj);
        addedGates.push(gateObj);
      }
    }

    const onGateOpen = ({ gateId, closesAt }) => {
      gateOpenUntilByGate[gateId] = closesAt;
      setGateOpenUntil((prev) => ({ ...prev, [gateId]: closesAt }));
    };
    socket.on("cave:gate-open", onGateOpen);

    // Owns the actual collision-relevant .closed flag on each registered gate object — kept
    // separate from React state/rendering so the gate reliably re-closes even if this component
    // isn't re-rendering for some other reason.
    const tick = setInterval(() => {
      const now = Date.now();
      for (const g of addedGates) {
        const until = gateOpenUntilByGate[g.id];
        g.closed = !(until && now < until);
      }
    }, 200);

    return () => {
      socket.off("cave:gate-open", onGateOpen);
      clearInterval(tick);
      for (const g of addedGates) {
        const i = caveGates.indexOf(g);
        if (i !== -1) caveGates.splice(i, 1);
      }
      for (const p of addedPlates) {
        const i = caveCoopPlates.indexOf(p);
        if (i !== -1) caveCoopPlates.splice(i, 1);
      }
      for (const z of addedZones) {
        const i = caveZones.indexOf(z);
        if (i !== -1) caveZones.splice(i, 1);
      }
      for (const w of addedWalls) {
        const i = caveWallColliders.indexOf(w);
        if (i !== -1) caveWallColliders.splice(i, 1);
      }
    };
  }, []);

  return (
    <>
      {CAVES.map((cave) => {
        const fwdX = -cave.nx;
        const fwdZ = -cave.nz;
        const rightX = fwdZ;
        const rightZ = -fwdX;
        const lightD = 20;
        return (
          <group key={cave.id}>
            <pointLight
              position={[cave.x + fwdX * lightD, cave.floorY + 10, cave.z + fwdZ * lightD]}
              intensity={25}
              distance={45}
              decay={2}
              color="#ffd9a0"
            />
            {(cave.coopPlates ?? []).map((p) => {
              const side = Math.sign(p.lateral) || 1;
              return (
                <ButtonPlate
                  key={p.id}
                  x={cave.x + fwdX * p.depth + rightX * p.lateral}
                  z={cave.z + fwdZ * p.depth + rightZ * p.lateral}
                  floorY={cave.floorY}
                  // faces into the passage, toward its own side wall's inward normal
                  yaw={Math.atan2(-side * rightX, -side * rightZ)}
                  occupied={!!plateOccupancy[p.id]}
                />
              );
            })}
            {cave.gate && (
              <GateBarrier
                x={cave.x + fwdX * cave.gate.depth}
                z={cave.z + fwdZ * cave.gate.depth}
                floorY={cave.floorY}
                yaw={Math.atan2(fwdX, fwdZ)}
                halfW={cave.gate.visualHalfW}
                height={cave.gate.visualHeight}
                closesAt={gateOpenUntil[`${cave.id}-gate`]}
              />
            )}
            {cave.chest && (
              <TreasureChest
                x={cave.x + fwdX * cave.chest.depth + rightX * cave.chest.lateral}
                z={cave.z + fwdZ * cave.chest.depth + rightZ * cave.chest.lateral}
                floorY={cave.floorY}
                yaw={Math.atan2(fwdX, fwdZ)}
                chestId={cave.chest.id}
              />
            )}
          </group>
        );
      })}
    </>
  );
}

// scifi_button.glb (replaces the old wall-switch model) is a single floor-standing panel, already
// modeled upright with its own base at local y=0 (measured in Blender: spans y 0 to 2.0m) — no
// axis remap needed, just a yaw to face it into the passage. It ships two animation clips ("push"
// and "static"); "push" plays once whenever the plate's occupied state turns on.
const BUTTON_SCALE = 1.4;

function ButtonPlate({ x, z, floorY, yaw, occupied }) {
  const { scene, animations } = useGLTF("/models/button.glb");
  const clone = useMemo(() => cloneSkinned(scene), [scene]); // plain scene.clone(true) leaves a SkinnedMesh bound to the ORIGINAL bones, which can render wrong/invisible
  const { actions } = useAnimations(animations, clone);
  const wasOccupied = useRef(false);

  useEffect(() => {
    if (occupied && !wasOccupied.current) {
      actions?.push?.reset().setLoop(THREE.LoopOnce, 1).play();
    }
    wasOccupied.current = occupied;
  }, [occupied, actions]);

  return (
    <group position={[x, floorY, z]} rotation={[0, yaw, 0]} scale={BUTTON_SCALE}>
      <primitive object={clone} />
      {occupied && <pointLight color="#7fd98a" intensity={8} distance={3} position={[0, 1, 0]} />}
    </group>
  );
}

// treasure_chest.glb, authored at roughly centimeter scale (measured ~91x59x62cm in Blender, no
// skinning) — CHEST_SCALE below both converts that down to metres and sets how big it reads in
// the room. Not a pressure plate: clicking it directly requests the reward (server still owns the
// once-per-day-per-player claim via cave:open-chest/cave:reward, same as the co-op payout), and
// its own "Scene" clip plays the lid popping open as feedback regardless of whether the claim
// actually succeeds (server-side "already claimed today" just skips the reward, not the animation
// — opening an empty chest again is normal, expected feedback, not a bug to prevent).
const CHEST_SCALE = 0.035;

function TreasureChest({ x, z, floorY, yaw, chestId }) {
  const { scene, animations } = useGLTF("/models/treasure_chest.glb");
  const clone = useMemo(() => scene.clone(true), [scene]); // no skin/bones in this model — plain clone is fine
  const { actions } = useAnimations(animations, clone);
  const baseOffset = useMemo(() => {
    const box = new THREE.Box3().setFromObject(clone);
    return -box.min.y;
  }, [clone]);

  const open = () => {
    actions?.Scene?.reset().setLoop(THREE.LoopOnce, 1).play();
    socket.emit("cave:open-chest", { chestId });
  };

  return (
    <>
      <group position={[x, floorY, z]} rotation={[0, yaw, 0]} scale={CHEST_SCALE}>
        <primitive
          object={clone}
          position={[0, baseOffset, 0]}
          onClick={(e) => {
            e.stopPropagation();
            open();
          }}
        />
      </group>
      {/* outside the scaled group — a light's distance/decay aren't affected by parent scale,
          so this needs real (unscaled) world units, unlike the chest model's own position above */}
      <pointLight color="#f2c879" intensity={3} distance={6} position={[x, floorY + 1.2, z]} />
    </>
  );
}

// A thin, glowing ward blocking the passage, shaped to the tunnel's own dome-plus-flat-floor
// cross-section (the same cos/sin profile the rings were dug with in Blender — see halfW/height
// comment above) instead of a plain rectangle, so it fills the arched opening with no gaps at the
// corners. Rises straight up out of the way while open, settles back down once closesAt passes.
// Purely visual; the actual one-way collision lives in world.js's caveGates/blockedByClosedGate,
// driven by the same gate id on its own tick above.
function GateBarrier({ x, z, floorY, yaw, halfW, height, closesAt }) {
  const ref = useRef();
  const shape = useMemo(() => {
    const s = new THREE.Shape();
    const N = 16;
    for (let j = 0; j < N; j++) {
      const theta = (Math.PI * j) / (N - 1);
      const px = halfW * Math.cos(theta);
      const py = height * Math.sin(theta);
      if (j === 0) s.moveTo(px, py);
      else s.lineTo(px, py);
    }
    return s; // last point lands back at (-halfW, 0); Shape closes it to the first point (halfW, 0) — the flat floor
  }, [halfW, height]);

  useFrame(() => {
    if (!ref.current) return;
    const isOpen = closesAt && Date.now() < closesAt;
    const targetY = floorY + (isOpen ? height * 1.3 : 0);
    ref.current.position.y += (targetY - ref.current.position.y) * 0.08;
  });
  return (
    <mesh ref={ref} position={[x, floorY, z]} rotation={[0, yaw, 0]}>
      <shapeGeometry args={[shape]} />
      <meshStandardMaterial
        color="#eaf3ff"
        emissive="#cfe6ff"
        emissiveIntensity={0.5}
        transparent
        opacity={0.35}
        side={THREE.DoubleSide}
        depthWrite={false}
      />
    </mesh>
  );
}
