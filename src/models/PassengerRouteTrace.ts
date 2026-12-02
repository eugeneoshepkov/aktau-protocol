import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';

type Point = { x: number; z: number };

// A single strip of road paint. The service and this overlay share the same street corners.
export function drawPassengerRouteTrace(scene: Scene, path: readonly Point[]): Mesh {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const edge = Color3.FromHexString('#183e45');
  const amber = Color3.FromHexString('#ffae4d');
  const ivory = Color3.FromHexString('#fff3cf');
  function polygon(vertices: Point[], y: number, ink: Color3) {
    const start = positions.length / 3;
    for (const { x, z } of vertices) {
      positions.push(x, y, z);
      colors.push(ink.r, ink.g, ink.b, 1);
    }
    for (let i = 1; i < vertices.length - 1; i++) indices.push(start, start + i, start + i + 1);
  }
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (!length) continue;
    const dx = (b.x - a.x) / length,
      dz = (b.z - a.z) / length;
    const point = (along: number, across: number) => ({
      x: a.x + dx * along - dz * across,
      z: a.z + dz * along + dx * across
    });
    const strip = (radius: number, y: number, color: Color3) =>
      polygon(
        [
          point(-radius, -radius),
          point(-radius, radius),
          point(length + radius, radius),
          point(length + radius, -radius)
        ],
        y,
        color
      );
    strip(0.19, 0.226, edge);
    strip(0.107, 0.234, amber);
    const arrows = Math.max(1, Math.round(length / 2.45));
    for (let j = 0; j < arrows; j++) {
      const mid = (length * (j + 0.5)) / arrows;
      if (mid < 0.65 || length - mid < 0.65) continue;
      polygon(
        [point(mid - 0.2, -0.22), point(mid + 0.27, 0), point(mid - 0.2, 0.22)],
        0.242,
        ivory
      );
    }
  }
  function disc(at: Point, radius: number, sides: number, y: number, color: Color3) {
    polygon(
      Array.from({ length: sides }, (_, i) => {
        const angle = (2 * Math.PI * i) / sides;
        return { x: at.x + radius * Math.cos(angle), z: at.z + radius * Math.sin(angle) };
      }),
      y,
      color
    );
  }
  const stop = path[0],
    end = path[path.length - 1];
  disc(stop, 0.77, 32, 0.251, edge);
  disc(stop, 0.65, 32, 0.259, ivory);
  disc(stop, 0.45, 32, 0.267, edge);
  disc(end, 0.91, 4, 0.251, edge);
  disc(end, 0.72, 4, 0.259, amber);
  disc(end, 0.28, 4, 0.267, ivory);

  const mesh = new Mesh('passenger route preview', scene);
  const geometry = new VertexData();
  Object.assign(geometry, { positions, indices, colors });
  geometry.applyToMesh(mesh);
  const paint = new StandardMaterial('passenger route ink', scene);
  paint.disableLighting = true;
  paint.backFaceCulling = false;
  paint.emissiveColor = Color3.White();
  mesh.material = paint;
  mesh.isPickable = false;
  mesh.freezeWorldMatrix();
  return mesh;
}
