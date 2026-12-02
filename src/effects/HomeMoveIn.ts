import type { Scene } from '@babylonjs/core/scene';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { ModelParts } from '../models/CityModels';
import { neighbour } from '../models/NeighbourhoodScenes';

function arrivingResident(scene: Scene, child: boolean): Mesh {
  const parts = new ModelParts();
  const size = child ? 0.255 : 0.385;
  neighbour(parts, 0, 0, 0, size, child ? '#f5bb48' : '#298581', '#455474', '#6a493c');
  // A leather case with two pale straps and a handle reaching up to the hand.
  const x = size * 0.30, z = -size * 0.07;
  const leather = child ? '#4673a0' : '#ab5637';
  parts.box(x, z, size * 0.09, size * 0.16, size * 0.38, size * 0.25, leather);
  for (const offset of [-0.105, 0.105]) {
    parts.box(x, z + size * offset, size * 0.09, size * 0.174, size * 0.035, size * 0.255, '#e8c483');
  }
  parts.tube([x, size * 0.33, z], [size * 0.24, size * 0.46, z], size * 0.036, '#554a41', 4);
  const mesh = parts.finish(child ? 'child with satchel' : 'adult with suitcase', scene);
  mesh.isPickable = false;
  mesh.setEnabled(false);
  return mesh;
}

export class HomeMoveIn {
  private readonly scene: Scene;
  private residents?: Mesh[];

  constructor(scene: Scene) {
    this.scene = scene;
  }

  play(home: Mesh): void {
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const camera = this.scene.activeCamera;
    if (!camera) return;

    // Both sides have a stair door. Use the courtyard visible from the player's current view.
    const dx = camera.globalPosition.x - home.position.x;
    const dz = camera.globalPosition.z - home.position.z;
    const cos = Math.cos(home.rotation.y), sin = Math.sin(home.rotation.y);
    const entrance = dx * sin + dz * cos >= 0 ? 1 : -1;
    const corner = dx * cos - dz * sin >= 0 ? 1 : -1;
    this.residents ??= [arrivingResident(this.scene, false), arrivingResident(this.scene, true)];
    const family = this.residents.map((template, index) => {
      const mesh = template.clone('arriving-family-' + home.name + '-' + index, home, true);
      mesh.material = home.material;
      mesh.receiveShadows = true;
      mesh.setEnabled(true);
      return mesh;
    });

    let age = 0;
    const update = () => {
      home.metadata.litLandings = Math.max(0, (age - 2.4) * 2.0);
      family.forEach((resident, index) => {
        const progress = Math.max(0, Math.min(1, (age - 0.45 - index * 0.75) / 4.3));
        const startX = corner * (0.68 + index * 0.34);
        const turn = Math.min(1, progress / 0.68);
        const throughDoor = Math.max(0, (progress - 0.68) / 0.32);
        const outside = entrance * (0.84 - index * 0.10);
        const threshold = entrance > 0 ? 0.27 : -0.36;
        resident.position.x = startX * (1 - turn);
        resident.position.z = outside + (threshold - outside) * throughDoor;
        resident.position.y = Math.abs(Math.sin(progress * Math.PI * 13)) * 0.019 + throughDoor * 0.11;
        const across = corner * Math.PI / 2;
        const toward = entrance === 1 ? 0 : corner * Math.PI;
        resident.rotation.y = across + (toward - across) * Math.max(0, Math.min(1, (progress - 0.6) / 0.16));
        resident.setEnabled(progress < 1);
      });
    };
    update();
    const frame = this.scene.onBeforeRenderObservable.add(() => {
      if (document.hidden) return;
      age += Math.min(0.25, this.scene.getEngine().getDeltaTime() / 1000);
      update();
      if (age >= 6.1) {
        delete home.metadata.litLandings;
        family.forEach(mesh => mesh.dispose());
        frame.remove();
        removed.remove();
      }
    });
    const removed = home.onDisposeObservable.addOnce(() => frame.remove());
  }

  dispose(): void {
    this.residents?.forEach(mesh => mesh.dispose());
    this.residents = undefined;
  }
}
