import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import {
  DEFAULT_APPEARANCE,
  SPEED,
  JUMP_SPEED,
  GRAVITY,
  keys,
  effectiveGroundHeightAt,
  blockedByHouses,
  blockedByCaveWalls,
  blockedByClosedGate,
  localPlayerPos,
} from "./world";

export function Character({ appearance = DEFAULT_APPEARANCE }) {
  const { scene } = useGLTF("/models/character.glb");
  const clone = useMemo(() => {
    const root = scene.clone(true);
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.material = o.material.clone();
      o.castShadow = true;
      o.receiveShadow = true;
      if (o.material.name === "CharSkin") o.material.color.set(appearance.skin);
      if (o.material.name === "CharOutfit") o.material.color.set(appearance.outfit);
      if (o.material.name === "CharHat") o.material.color.set(appearance.hatColor);
      if (o.name === "Char_Hat") o.visible = !!appearance.hat;
    });
    return root;
  }, [scene, appearance.skin, appearance.outfit, appearance.hat, appearance.hatColor]);

  return <primitive object={clone} />;
}
useGLTF.preload("/models/character.glb");

export function GradientSky({ top = "#8fd0e8", bottom = "#fdf3e0" }) {
  return (
    <mesh scale={[1, 1, 1]}>
      <sphereGeometry args={[2800, 16, 16]} />
      <shaderMaterial
        side={THREE.BackSide}
        uniforms={{
          top: { value: new THREE.Color(top) },
          bottom: { value: new THREE.Color(bottom) },
        }}
        vertexShader={`
          varying vec3 vPos;
          void main() {
            vPos = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `}
        fragmentShader={`
          uniform vec3 top;
          uniform vec3 bottom;
          varying vec3 vPos;
          void main() {
            float h = normalize(vPos).y * 0.5 + 0.5;
            gl_FragColor = vec4(mix(bottom, top, h), 1.0);
          }
        `}
      />
    </mesh>
  );
}

export function Player({ position, rotY, appearance }) {
  return (
    <group position={position} rotation={[0, rotY, 0]}>
      <Character appearance={appearance} />
    </group>
  );
}

const UP = new THREE.Vector3(0, 1, 0);
const camForward = new THREE.Vector3();
const camRight = new THREE.Vector3();
const moveVec = new THREE.Vector3();

export function Me({ onMove, bounds, terrainMesh, appearance }) {
  const ref = useRef();
  const pos = useRef(localPlayerPos);
  const jumpVel = useRef(0);
  const grounded = useRef(true);

  useEffect(() => {
    if (terrainMesh) {
      pos.current.y = effectiveGroundHeightAt(terrainMesh, pos.current.x, pos.current.z);
      if (ref.current) ref.current.position.y = pos.current.y;
    }
  }, [terrainMesh]);

  useFrame((state, delta) => {
    const dir = { x: 0, z: 0 };
    if (keys.w) dir.z -= 1;
    if (keys.s) dir.z += 1;
    if (keys.a) dir.x -= 1;
    if (keys.d) dir.x += 1;

    if (dir.x !== 0 || dir.z !== 0) {
      // WASD is relative to where the camera is looking, not world axes
      state.camera.getWorldDirection(camForward);
      camForward.y = 0;
      camForward.normalize();
      camRight.crossVectors(camForward, UP).normalize();

      moveVec
        .set(0, 0, 0)
        .addScaledVector(camForward, -dir.z)
        .addScaledVector(camRight, dir.x)
        .normalize();

      const stepX = moveVec.x * SPEED * delta;
      const stepZ = moveVec.z * SPEED * delta;
      let nx = pos.current.x + stepX;
      let nz = pos.current.z + stepZ;
      if (bounds) {
        nx = Math.max(-bounds, Math.min(bounds, nx));
        nz = Math.max(-bounds, Math.min(bounds, nz));
      }

      // Simple axis-sliding collision: if the full move is blocked, try each axis alone so
      // walking into a house at an angle slides along its wall instead of just stopping dead.
      const blocked = (px, pz) =>
        blockedByHouses(px, pz) ||
        blockedByCaveWalls(px, pz) ||
        blockedByClosedGate(pos.current.x, pos.current.z, px, pz);
      if (blocked(nx, nz)) {
        const xOnly = !blocked(nx, pos.current.z);
        const zOnly = !blocked(pos.current.x, nz);
        if (xOnly) nz = pos.current.z;
        else if (zOnly) nx = pos.current.x;
        else {
          nx = pos.current.x;
          nz = pos.current.z;
        }
      }

      pos.current.x = nx;
      pos.current.z = nz;
      pos.current.rotY = Math.atan2(moveVec.x, moveVec.z);
      onMove?.(pos.current);
    }

    // Y is normally pinned to the ground every frame (terrain, or a house's stairs/platform);
    // a jump briefly overrides that with gravity-driven height until landing.
    const groundY = effectiveGroundHeightAt(terrainMesh, pos.current.x, pos.current.z);
    if (grounded.current && keys.space) {
      jumpVel.current = JUMP_SPEED;
      grounded.current = false;
    }
    if (grounded.current) {
      pos.current.y = groundY;
    } else {
      let offset = pos.current.y - groundY + jumpVel.current * delta;
      jumpVel.current -= GRAVITY * delta;
      if (offset <= 0) {
        offset = 0;
        jumpVel.current = 0;
        grounded.current = true;
      }
      pos.current.y = groundY + offset;
    }

    if (ref.current) {
      ref.current.position.set(pos.current.x, pos.current.y, pos.current.z);
      ref.current.rotation.y = pos.current.rotY;
    }
  });

  return (
    <group ref={ref}>
      {/* debug marker: confirms position is correct independent of the Character model */}
      <Character appearance={appearance} />
    </group>
  );
}
