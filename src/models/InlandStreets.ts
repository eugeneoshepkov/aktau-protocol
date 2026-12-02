import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { CreateGroundVertexData } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import { LAND_Y } from '../grid/TileTypes';
import { boulevardLinks } from '../simulation/Boulevards';
import { gameState } from '../simulation/GameState';
import { STREET_DIRECTIONS } from '../simulation/StreetNetwork';
import { TILE_SIZE } from '../types';
import { ModelParts } from './CityModels';

export const STREET_WIDTH = 0.7;

export function mountInlandStreets(scene: Scene): void {
  const paint = new StandardMaterial('street asphalt', scene);
  paint.specularColor = Color3.Black();
  let mesh: Mesh | undefined;

  const redraw = () => {
    mesh?.dispose();
    mesh = undefined;
    const streets = gameState.getStreets();
    if (!streets.length) return;

    const parts = new ModelParts();
    const strip = (
      x: number,
      z: number,
      y: number,
      width: number,
      depth: number,
      color: string
    ) => {
      parts.add(CreateGroundVertexData({ width, height: depth, subdivisions: 1 }), x, y, z, color);
    };
    const height = LAND_Y + 0.012;
    const asphalt = '#535958';
    const kerb = '#b7a688';
    const narrow = STREET_WIDTH - 0.09;
    for (const { x, z } of streets) {
      const centerX = (x + 0.5) * TILE_SIZE;
      const centerZ = (z + 0.5) * TILE_SIZE;
      strip(centerX, centerZ, height + 0.017, STREET_WIDTH, STREET_WIDTH, kerb);
      strip(centerX, centerZ, height + 0.025, narrow, narrow, asphalt);
      const avenues = boulevardLinks(x, z);
      const links = [];
      for (const [dx, dz] of STREET_DIRECTIONS) {
        const avenue = avenues.find((link) => link.dx === dx && link.dz === dz);
        const distance = Math.max(
          gameState.hasStreet(x + dx, z + dz) ? TILE_SIZE / 2 : 0,
          avenue?.distance ?? 0
        );
        if (!distance) continue;
        links.push([dx, dz]);
        const joint = distance - STREET_WIDTH / 2;
        const armX = centerX + dx * (STREET_WIDTH / 2 + joint / 2);
        const armZ = centerZ + dz * (STREET_WIDTH / 2 + joint / 2);
        strip(
          armX,
          armZ,
          height + 0.017,
          dx ? joint : STREET_WIDTH,
          dz ? joint : STREET_WIDTH,
          kerb
        );
        const lane = distance - narrow / 2;
        const laneX = centerX + dx * (narrow / 2 + lane / 2);
        const laneZ = centerZ + dz * (narrow / 2 + lane / 2);
        strip(laneX, laneZ, height + 0.025, dx ? lane : narrow, dz ? lane : narrow, asphalt);
      }
      if (links.length === 2 && links[0][0] === -links[1][0] && links[0][1] === -links[1][1]) {
        const eastWest = links[0][0] !== 0;
        strip(
          centerX,
          centerZ,
          height + 0.028,
          eastWest ? 0.24 : 0.018,
          eastWest ? 0.018 : 0.24,
          '#e4d3a8'
        );
      }
    }

    mesh = parts.finish('inland roads', scene);
    mesh.material = paint;
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    mesh.freezeWorldMatrix();
  };

  gameState.on('streetsChange', redraw);
  scene.onDisposeObservable.addOnce(() => {
    gameState.off('streetsChange', redraw);
    mesh?.dispose();
    paint.dispose();
  });
  redraw();
}
