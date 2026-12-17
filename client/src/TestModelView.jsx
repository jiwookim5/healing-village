import { Suspense } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls, useGLTF } from "@react-three/drei";

function Model({ url }) {
  const { scene } = useGLTF(url);
  return <primitive object={scene} />;
}

export default function TestModelView() {
  return (
    <Canvas camera={{ position: [45, 35, 45], fov: 50 }}>
      <ambientLight intensity={0.8} />
      <directionalLight position={[10, 10, 5]} intensity={1.2} />
      <Suspense fallback={null}>
        <Model url="/models/houseExterior_mustard.glb" />
      </Suspense>
      <OrbitControls />
    </Canvas>
  );
}
