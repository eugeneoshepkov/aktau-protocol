import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { STREET_WIDTH } from '../models/InlandStreets';
import { BOULEVARD_ROW } from '../simulation/StreetNetwork';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { CityModels, ModelParts } from '../models/CityModels';
import { melovoyLighthouse, mountLighthouseBeacon, shevchenkoMonument } from '../models/ShevchenkoLandmarks';
import { abayPalace } from '../models/AbayPalace';
import { mountPassengerBus } from '../models/PassengerBus';
import { fertiliserWorks } from '../models/ShevchenkoFactory';
import { melovoyeTower, melovoyeTrace } from '../models/MelovoyeField';
import { createLimestoneShore } from '../models/LimestoneShore';
import { createNeighbourhoodPaths } from '../models/NeighbourhoodPaths';
import {
  apartmentCourtyard, courtyardClub, enamelSign, firstMicrorayonPier, iceCreamCounter,
  kioskAttendant, kioskQueue, kioskShutter, summerAtThePier, toryshStones
} from '../models/NeighbourhoodScenes';
import type { SightId } from '../ui/CitySights';
import {
  CARGO_PIER,
  foliage,
  glidingGull,
  harborLight,
  harborTug,
  limestoneOutcrop,
  marketHall,
  portOffice,
  quay,
  tugFreight,
  workersBus
} from '../models/Harbor';
import { gameState, type Season } from '../simulation/GameState';
import { HARBOR_TRAVEL_DAYS, HARBOR_UNLOCK_ORDERS, harborArrivalDay } from '../simulation/HarborRun';
import { tickSystem } from '../simulation/TickSystem';
import { seasonalCoast, snowOnRoofs } from '../engine/Seasons';
import { GRID_SIZE } from '../types';
import type { Building, TileType } from '../types';

class DecorManagerClass {
  private tileItems = new Map<number, Set<AbstractMesh>>();
  private hiddenByCivicProject = new Set<AbstractMesh>();
  private meshes: Set<AbstractMesh> = new Set();
  private material: StandardMaterial | null = null;
  private shoreMaterial?: StandardMaterial;
  private waterfrontRoofs: Mesh[] = [];
  private beachgoers?: Mesh;
  private paths?: Mesh;
  private updateDusk?: (amount: number, dust: number) => void;
  private vegetation: { mesh: Mesh; positions: Float32Array; colors: Float32Array }[] = [];
  private buildingPlaced = (data: unknown) => {
    const { gridX, gridZ } = data as Building;
    this.removeDecorationAt(gridX, gridZ);
  };

  public initialize(scene: Scene, getTileAt: (x: number, z: number) => TileType | null): void {
    this.material = new StandardMaterial('port paint and stone', scene);
    this.material.specularColor = Color3.Black();
    const shadowMap = scene.getLightByName('sunLight')?.getShadowGenerator()?.getShadowMap();
    const finish = (parts: ModelParts, name: string, castsShadow = true) => {
      const mesh = parts.finish(name, scene);
      mesh.material = this.material;
      mesh.receiveShadows = true;
      mesh.isPickable = false;
      if (castsShadow) shadowMap?.renderList?.push(mesh);
      this.meshes.add(mesh);
      return mesh;
    };
    const place = (
      mesh: AbstractMesh,
      x: number,
      y: number,
      z: number,
      rotation = 0,
      scale = 1
    ) => {
      mesh.position.set(x, y, z);
      mesh.rotation.y = rotation;
      mesh.scaling.setAll(scale);
      mesh.freezeWorldMatrix();
      mesh.isPickable = false;
      this.meshes.add(mesh);
    };
    const register = (mesh: AbstractMesh, x: number, z: number) => {
      const key = Math.floor(x) + Math.floor(z) * GRID_SIZE;
      let items = this.tileItems.get(key);
      if (!items) this.tileItems.set(key, (items = new Set()));
      items.add(mesh);
    };

    const dock = finish(quay(), 'harbor cargo pier');
    place(dock, CARGO_PIER.x, 0, CARGO_PIER.z);
    const tug = finish(harborTug(), 'harbor tug');
    place(tug, 30.95, 0, 7.42, -0.07);
    const light = finish(harborLight(), 'breakwater light');
    place(light, 44.5, 0, 2.84);
    const customs = finish(portOffice(), 'port customs office');
    place(customs, 43.5, 0.15, 12.17);
    const canteen = finish(portOffice(), 'workers canteen');
    place(canteen, 46.1, 0.15, 12.28, Math.PI, 0.88);
    const market = finish(marketHall(), 'covered market');
    place(market, 44.85, 0.15, 15.12, Math.PI);
    const dockShed = finish(marketHall(), 'quayside stores');
    place(dockShed, 33.95, 0.15, 11.65, Math.PI / 2, 0.72);
    this.waterfrontRoofs = [dock, customs, canteen, market, dockShed];
    const registerFootprint = (mesh: Mesh) => {
      const { minimumWorld: min, maximumWorld: max } = mesh.getBoundingInfo().boundingBox;
      const lastX = Math.min(GRID_SIZE - 1, Math.floor(max.x));
      const lastZ = Math.min(GRID_SIZE - 1, Math.floor(max.z));
      for (let x = Math.max(0, Math.floor(min.x)); x <= lastX; x++) {
        for (let z = Math.max(0, Math.floor(min.z)); z <= lastZ; z++) register(mesh, x, z);
      }
    };
    const courtyard = finish(apartmentCourtyard(), 'carpet rail and sandpit');
    place(courtyard, 37.1, 0.15, 16.65, -0.28, 0.72);
    const fixedStructures = [dock, light, customs, canteen, market, dockShed, courtyard];
    this.shoreMaterial = this.material.clone('limestone and dune grass');
    this.shoreMaterial.backFaceCulling = false;
    for (const shelf of createLimestoneShore(scene)) {
      shelf.material = this.shoreMaterial;
      shelf.isPickable = false;
      shelf.receiveShadows = true;
      shelf.freezeWorldMatrix();
      shadowMap?.renderList?.push(shelf);
      this.meshes.add(shelf);
      this.waterfrontRoofs.push(shelf);
      registerFootprint(shelf);
    }
    this.paths = createNeighbourhoodPaths(scene);
    this.meshes.add(this.paths);

    // Two separate circuits, one over the tug's mooring and one off the swimming pier.
    const gull = finish(glidingGull(), 'gull over the quay', false);
    const pierGull = gull.createInstance('gull off the pier');
    pierGull.isPickable = false;
    this.meshes.add(pierGull);
    let flightTime = 0;
    const fly = (bird: AbstractMesh, x: number, span: number, phase: number) => {
      const c = Math.cos(phase), s = Math.sin(phase);
      bird.position.set(x + span * c, 1.55 + 0.42 * Math.sin(phase * 2), 4.7 + 2.05 * s);
      bird.rotation.y = Math.atan2(-span * s, 2.05 * c);
      bird.rotation.z = 0.12 + 0.38 * c * c;
    };
    const glide = scene.onBeforeRenderObservable.add(() => {
      flightTime += Math.min(100, scene.getEngine().getDeltaTime()) * 0.001;
      fly(gull, 37.8, 6.7, 0.3 + flightTime * 0.18);
      fly(pierGull, 50.8, 4.3, 1.02 + flightTime * 0.23);
    });
    gull.onDisposeObservable.addOnce(() => scene.onBeforeRenderObservable.remove(glide));

    // The unlocked tug stays at the pier between supply runs. The wake follows the stern.
    tug.unfreezeWorldMatrix();
    const drums = finish(tugFreight(true), 'tug water drums', false);
    const crates = finish(tugFreight(false), 'tug supply crates', false);
    drums.parent = crates.parent = tug;
    drums.setEnabled(false);
    crates.setEnabled(false);
    const wake = new Mesh('harbor wake', scene);
    const wakeData = new VertexData();
    const wakePoints: number[] = [],
      wakeColors: number[] = [],
      wakeIndices: number[] = [];
    for (const side of [-1, 1]) {
      for (let n = 0; n <= 7; n++) {
        const t = n / 7,
          index = wakePoints.length / 3;
        const x = side * (0.39 + 0.61 * t),
          z = -0.36 - t * 2.65;
        const width = 0.085 * (1 - t) + 0.025;
        wakePoints.push(x, -0.012, z, x + side * width, -0.012, z);
        wakeColors.push(1, 1, 1, 0.66 * (1 - t), 1, 1, 1, 0.05 * (1 - t));
        if (n) wakeIndices.push(index - 2, index - 1, index, index - 1, index + 1, index);
      }
    }
    Object.assign(wakeData, { positions: wakePoints, indices: wakeIndices, colors: wakeColors });
    wakeData.applyToMesh(wake);
    const wakePaint = new StandardMaterial('wake foam', scene);
    wakePaint.disableLighting = true;
    wakePaint.emissiveColor = Color3.FromHexString('#d7eeea');
    wakePaint.backFaceCulling = false;
    wake.material = wakePaint;
    wake.hasVertexAlpha = true;
    wake.isPickable = false;
    wake.parent = tug;
    let sailing = 0;
    let voyage = gameState.getHarborRun();
    let lastDay = gameState.getDay();
    let dayFraction = 0;
    const sail = scene.onBeforeRenderObservable.add(() => {
      const elapsed = Math.min(100, scene.getEngine().getDeltaTime());
      const day = gameState.getDay();
      const run = gameState.getHarborRun();
      const harborOpen = gameState.getCompletedOrders() >= HARBOR_UNLOCK_ORDERS;
      const underway = run !== null && day < harborArrivalDay(run);
      let progress = 0;
      if (!harborOpen) {
        sailing += elapsed * 0.00011;
      } else if (underway) {
        if (day !== lastDay || run !== voyage) dayFraction = 0;
        if (!tickSystem.isPausedState() && !gameState.isGameOver()) {
          dayFraction = Math.min(1, dayFraction + elapsed / tickSystem.getTickRate());
        }
        progress = (day - run.departureDay + dayFraction) / HARBOR_TRAVEL_DAYS;
        sailing = 2 * Math.PI * progress;
      } else {
        sailing = 0;
      }
      voyage = run;
      lastDay = day;
      const outboundWater = run?.cargo === 'batteries' && progress < 0.5;
      const inboundWater = run?.cargo === 'water' && progress >= 0.5;
      drums.setEnabled(underway && (outboundWater || inboundWater));
      crates.setEnabled(underway && progress >= 0.5 && run.cargo !== 'water');
      wake.setEnabled(!harborOpen || underway);
      const c = Math.cos(sailing),
        s = Math.sin(sailing);
      const x = 36.1 - 5.15 * c,
        // Supply runs moor at the seaward end to clear the pump lots beside the pier.
        offshore = harborOpen ? 1.8 : 0,
        radiusZ = 2.23 + offshore,
        z = 5.19 - (harborOpen ? 0.75 : 0) - offshore + radiusZ * c - 1.48 * s;
      tug.position.set(x, 0.009 * Math.sin(sailing * 23), z);
      tug.rotation.y = Math.atan2(5.15 * s, -radiusZ * s - 1.48 * c);
      tug.setEnabled(
        !gameState
          .getBuildings()
          .some(
            (b) => b.type === 'pump' && (b.gridX + 0.5 - x) ** 2 + (b.gridZ + 0.5 - z) ** 2 < 2.1
          )
      );
    });
    tug.onDisposeObservable.addOnce(() => {
      scene.onBeforeRenderObservable.remove(sail);
      wakePaint.dispose();
    });

    // The historic town stands just east of the construction boundary, including in older saves.
    const landmark = (id: SightId, parts: ModelParts, x: number, z: number, angle = 0) => {
      const mesh = finish(parts, id);
      place(mesh, x, 0.15, z, angle);
      mesh.metadata = { sight: id };
      mesh.isPickable = true;
      fixedStructures.push(mesh);
      this.waterfrontRoofs.push(mesh);
      return mesh;
    };
    const lighthouse = landmark('lighthouse', melovoyLighthouse(), 51.45, 10.35, -0.38);
    lighthouse.material = CityModels.forScene(scene).apartmentMaterial;
    const setBeacon = mountLighthouseBeacon(lighthouse);
    landmark('abayPalace', abayPalace(), 59.6, 15.45, -Math.PI / 2);
    landmark('monument', shevchenkoMonument(), 55.2, 10.25, -1.9);
    landmark('factory', fertiliserWorks(), 52.55, 21.35, -0.12);
    const kiosk = landmark('iceCream', iceCreamCounter(), 54, 15.45, -0.64);
    enamelSign(kiosk, 'МОРОЖЕНОЕ', 0, 1.05, 0.118, 1.66, 0.205);
    const attendant = finish(kioskAttendant(), 'kiosk attendant');
    attendant.parent = kiosk;
    const queue = finish(kioskQueue(), 'ice cream queue');
    queue.parent = kiosk;
    queue.metadata = kiosk.metadata;
    queue.isPickable = true;
    const shutter = finish(kioskShutter(), 'kiosk shutter', false);
    shutter.parent = kiosk;
    shutter.position.set(0, 0.864, 0.144);
    this.updateDusk = (amount, dust) => {
      const closed = Math.max(0, Math.min(1, (amount - 0.32) / 0.3));
      shutter.setEnabled(closed > 0);
      shutter.scaling.y = closed;
      // The last customers head back towards the flats as the seller steps inside.
      const departure = Math.max(0, Math.min(1, (amount - 0.25) / 0.30));
      queue.position.z = 0.94 * departure;
      queue.rotation.y = 0.32 * departure;
      queue.visibility = Math.min(1, (1 - departure) * 1.8);
      queue.setEnabled(departure < 1);
      attendant.position.z = -0.22 * Math.min(1, closed * 1.8);
      attendant.setEnabled(closed < 1);
      setBeacon(Math.max(0, Math.min(1, (amount - 0.45) / 0.4)), dust);
    };
    this.setDusk(0);
    const club = landmark('chaika', courtyardClub(), 55.9, 19.72, 1.0);
    enamelSign(club, 'ЧАЙКА', -0.78, 1.013, 0.504, 0.85, 0.183);
    const pier = landmark('swimmingPier', firstMicrorayonPier(), 52.4, 6.65, -0.34);
    this.beachgoers = finish(summerAtThePier(), 'summer on the pier');
    this.beachgoers.parent = pier;
    this.beachgoers.metadata = { sight: 'swimmingPier' };
    this.beachgoers.isPickable = true;
    const torysh = landmark('torysh', toryshStones(), 56.7, 45.1, -1.15);
    const outcrops = finish(toryshStones(true), 'outcrops at Torysh');
    outcrops.parent = torysh;
    outcrops.metadata = { sight: 'torysh' };
    outcrops.isPickable = true;
    this.waterfrontRoofs.push(outcrops);

    const trees = finish(foliage(true), 'Caspian poplar');
    const shrubs = finish(foliage(false), 'steppe shrub');
    const rocks = finish(limestoneOutcrop(), 'limestone outcrop');
    for (const original of [trees, shrubs, rocks]) original.isVisible = false;
    this.vegetation = [trees, shrubs].map((mesh) => ({
      mesh,
      positions: Float32Array.from(mesh.getVerticesData(VertexBuffer.PositionKind)!),
      colors: Float32Array.from(mesh.getVerticesData(VertexBuffer.ColorKind)!)
    }));
    const streetClutter = new Set<AbstractMesh>();
    const plant = (source: Mesh, x: number, y: number, z: number, angle: number, scale: number) => {
      const mesh = source.createInstance(source.name);
      place(mesh, x, y, z, angle, scale);
      if (x >= 0 && x < GRID_SIZE && z >= 0 && z < GRID_SIZE) {
        register(mesh, x, z);
        streetClutter.add(mesh);
        mesh.onDisposeObservable.addOnce(() => streetClutter.delete(mesh));
      }
    };

    // Planted windbreaks follow the street plan. The inner yards remain free to build.
    for (const z of [13.53, 18.45]) {
      for (let x = 25.7; x < 49; x += 1.23) {
        if (
          getTileAt(Math.floor(x), Math.floor(z)) !== 'sand' ||
          Math.abs(x - 33) < 0.7 ||
          Math.abs(x - 41.9) < 0.8
        )
          continue;
        plant(trees, x, 0.15, z, x * 0.5, 0.72 + 0.1 * Math.sin(x));
      }
    }
    for (let z = 6; z < GRID_SIZE; z++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        const type = getTileAt(x, z);
        if (type === 'rock')
          plant(rocks, x + 0.5, 0.15, z + 0.5, x + z, 0.8 + 0.18 * Math.sin(x + z));
        if (type === 'sand' && (x * 23 + z * 43) % 31 === 0) {
          plant(shrubs, x + 0.3, 0.15, z + 0.7, z * 1.7, 0.68 + 0.2 * Math.cos(x));
        }
      }
    }
    // A low limestone breakwater carries the beacon at its seaward end.
    for (let n = 0; n < 18; n++) {
      const t = n / 17;
      plant(rocks, 44.5 + t * 1.65 + 0.14 * Math.sin(n * 5), -0.06, 2.84 + t * 2.62, n * 3, 1.36);
    }

    const streets = new ModelParts();
    const boulevard = (x: number, z: number, length: number, horizontal: boolean) => {
      const dimension = (along: number, across: number): [number, number] =>
        horizontal ? [along, across] : [across, along];
      streets.box(x, z, 0.145, ...dimension(length + 0.14, 0.55), 0.028, '#c4b89e');
      streets.box(x, z, 0.169, ...dimension(length, 0.36), 0.014, '#87877d');
      for (let d = -length / 2 + 0.4; d < length / 2 - 0.2; d += 0.95) {
        streets.box(
          x + (horizontal ? d : 0),
          z + (horizontal ? 0 : d),
          0.185,
          ...dimension(0.24, 0.026),
          0.004,
          '#d9ceb0'
        );
      }
    };
    boulevard(44.75, 14, 25.5, true);
    boulevard(43, BOULEVARD_ROW, 29, true);
    boulevard(32.9, 14.58, 7.55, false);
    boulevard(42, 12.3, 11.55, false);
    boulevard(57.35, 17.26, 11.57, false);
    boulevard(54.18, 23.03, 6.34, true);
    streets.box(52.71, 21.52, 0.15, 4.62, 2.94, 0.018, '#b8b4a3');
    // Paved walks and clipped planting beds wrapped around the palace steps in Shevchenko.
    streets.box(57.89, 15.45, 0.15, 0.54, 3.8, 0.021, '#ccbda2');
    streets.box(58.92, 12.86, 0.15, 2.6, 1.38, 0.021, '#ccbda2');
    for (const x of [58.25, 59.56]) {
      streets.box(x, 13.15, 0.171, 0.94, 0.36, 0.045, '#968a73');
      streets.box(x, 13.15, 0.216, 0.86, 0.28, 0.012, '#807b61');
      for (const dx of [-0.28, 0, 0.28]) plant(shrubs, x + dx, 0.224, 13.15, x, 0.62);
    }
    for (const x of [57.98, 58.6, 59.22, 59.84]) plant(shrubs, x, 0.171, 12.48, x, 1.25);
    // A limestone promenade joins the lighthouse block and the poet's square.
    streets.box(53.85, 10.52, 0.15, 7.05, 2.28, 0.023, '#cec4ab');
    streets.box(53.85, 9.30, 0.15, 7.05, 0.22, 0.013, '#bcb49c');
    for (const x of [53.21, 53.63, 54.05, 55.65, 56.07, 56.49]) {
      streets.box(x, 10.53, 0.173, 0.012, 2.24, 0.002, '#bcb49c');
    }
    streets.box(53.9, 11.48, 0.174, 7.25, 0.46, 0.022, '#d6c9ad');
    streets.box(53.9, 11.26, 0.185, 7.25, 0.035, 0.045, '#e9dabe');
    for (const x of [51.25, 52.78, 54.3, 55.84]) {
      plant(trees, x, 0.15, 23.53, x, 0.86);
    }
    for (const x of [50.55, 52.93, 54.18, 56.65]) {
      plant(trees, x, 0.15, 11.96, x * 0.4, 0.82);
    }
    // Painted crossings and slim street lanterns at the two main intersections.
    for (const x of [32.9, 42]) {
      for (const z of [14, 18]) {
        for (const dx of [-0.52, 0.52]) {
          for (let n = -2; n <= 2; n++)
            streets.box(x + dx, z + n * 0.063, 0.19, 0.17, 0.035, 0.006, '#e4d8bd');
        }
      }
    }
    const roads = finish(streets, 'city boulevards', false);
    roads.freezeWorldMatrix();

    const bus = finish(workersBus(), 'shift bus');
    const fieldBus = bus.createInstance('Melovoye shift bus');
    fieldBus.isPickable = false;
    this.meshes.add(fieldBus);
    const parkInTown = () => {
      if (gameState.getFieldSeason()?.phase !== 'housing') return;
      // Keep the visitors by the sixth block, or use the old-town stop if a saved city built across the street.
      const sites = [...gameState.getBuildings(), gameState.getCivicProject()];
      const occupied = sites.some(
        (site) =>
          site &&
          Math.abs(site.gridX + 0.5 - 40.6) < 1.65 &&
          Math.abs(site.gridZ + 0.5 - 18.1) < 1.35
      );
      fieldBus.unfreezeWorldMatrix();
      place(fieldBus, occupied ? 53.14 : 40.6, 0.19, 18.1, Math.PI / 2, 1.24);
    };
    const tower = landmark('fieldTower', melovoyeTower(), 54.8, 30.3, -0.21);
    const trace = landmark('fieldTrace', melovoyeTrace(), 52.25, 26.8, 0.33);
    const updateField = () => {
      const phase = gameState.getFieldSeason()?.phase;
      fieldBus.setEnabled(phase === 'housing' || phase === 'trial');
      if (phase === 'housing') parkInTown();
      if (phase === 'trial') {
        fieldBus.unfreezeWorldMatrix();
        place(fieldBus, 53.44, 0.15, 30.28, -0.28, 1.24);
      }
      tower.setEnabled(phase === 'tower' || phase === 'returned');
      trace.setEnabled(phase === 'returned');
      for (const site of [tower, trace]) {
        site.isPickable = site.isEnabled();
        site.metadata = site.isPickable ? { sight: site.name } : null;
      }
    };
    updateField();
    gameState.on('fieldSeasonChange', updateField);
    gameState.on('buildingPlaced', parkInTown);
    gameState.on('buildingRemoved', parkInTown);
    gameState.on('civicProjectChange', parkInTown);
    tower.onDisposeObservable.addOnce(() => {
      gameState.off('fieldSeasonChange', updateField);
      gameState.off('buildingPlaced', parkInTown);
      gameState.off('buildingRemoved', parkInTown);
      gameState.off('civicProjectChange', parkInTown);
    });

    mountPassengerBus(bus, finish);

    const pole = new ModelParts();
    pole.cylinder(0, 0, 0, 0.05, 0.029, 0.67, '#667674', 6);
    pole.tube([0, 0.65, 0], [-0.13, 0.73, 0], 0.029, '#667674', 5);
    pole.box(-0.17, 0, 0.705, 0.12, 0.068, 0.04, '#e9d9b5');
    const lamp = finish(pole, 'boulevard light');
    lamp.isVisible = false;
    for (let x = 34.5; x < 50; x += 3.1) {
      for (const z of [14.3, 17.7]) plant(lamp, x, 0.15, z, 0, 1);
    }

    const library = CityModels.forScene(scene);
    gameState.setFixedSiteChecker((type, x, z) =>
      fixedStructures.some(mesh => library.overlapsLot(mesh.getBoundingInfo().boundingBox, type, x, z))
    );
    gameState.setFixedStreetChecker((x, z) =>
      fixedStructures.some(mesh => {
        const bounds = mesh.getBoundingInfo().boundingBox;
        return Math.abs(x + 0.5 - bounds.centerWorld.x) < STREET_WIDTH / 2 + bounds.extendSizeWorld.x &&
          Math.abs(z + 0.5 - bounds.centerWorld.z) < STREET_WIDTH / 2 + bounds.extendSizeWorld.z;
      })
    );
    // Older saves may already have built here. Restore the scenery when the last obstruction goes.
    const syncSavedStructures = () => {
      const buildings = gameState.getBuildings();
      const civic = gameState.getCivicProject();
      for (const mesh of fixedStructures) {
        const bounds = mesh.getBoundingInfo().boundingBox;
        const visible =
          !(civic && library.overlapsLot(bounds, civic.kind, civic.gridX, civic.gridZ)) &&
          !buildings.some(b => library.overlapsLot(bounds, b.type, b.gridX, b.gridZ));
        if (mesh.isVisible === visible) continue;
        mesh.isVisible = visible;
        for (const child of mesh.getChildMeshes()) child.isVisible = visible;
      }
    };
    gameState.on('buildingRemoved', syncSavedStructures);
    // Load emits civicProjectChange after restoring all buildings, including in cities without a project.
    gameState.on('civicProjectChange', syncSavedStructures);
    const coveredVerge = new Set<AbstractMesh>();
    const syncStreetVerge = () => {
      for (const mesh of coveredVerge) if (!mesh.isDisposed()) mesh.isVisible = true;
      coveredVerge.clear();
      for (const { x, z } of gameState.getStreets()) {
        for (const item of this.tileItems.get(x + z * GRID_SIZE) ?? []) {
          if (!streetClutter.has(item)) continue;
          item.isVisible = false;
          coveredVerge.add(item);
        }
      }
    };
    gameState.on('streetsChange', syncStreetVerge);
    syncStreetVerge();
    dock.onDisposeObservable.addOnce(() => {
      gameState.setFixedSiteChecker(undefined);
      gameState.setFixedStreetChecker(undefined);
      gameState.off('buildingRemoved', syncSavedStructures);
      gameState.off('civicProjectChange', syncSavedStructures);
      gameState.off('streetsChange', syncStreetVerge);
    });

    // Beyond the build boundary, the road continues past the existing Soviet town.
    for (const [x, z, angle] of [
      [51.5, 13.3, 0],
      [53.6, 13.3, 0],
      [56, 13.3, 0],
      [52, 17.1, Math.PI / 2],
      [54.5, 17.1, Math.PI / 2],
      [56.4, 16.85, Math.PI / 2]
    ]) {
      const block = library.create('microrayon', 'old town apartments', Math.round(x));
      place(
        block,
        x,
        0.15,
        z,
        angle,
        1.1
      );
      shadowMap?.renderList?.push(block);
    }
    gameState.on('buildingPlaced', this.buildingPlaced);
  }

  public setDusk(amount: number, dust = 0): void {
    this.updateDusk?.(amount, dust);
  }

  public setSeason(season: Season): void {
    this.beachgoers?.setEnabled(season === 'summer');
    if (this.paths) this.paths.visibility = season === 'winter' ? 0.34 : 1;
    const leaf = Color3.FromHexString(seasonalCoast[season].leaf);
    const winter = season === 'winter';
    for (const roof of this.waterfrontRoofs) {
      if (!roof.isDisposed()) snowOnRoofs(roof, winter, roof.name === 'fieldTrace' ? 0 : undefined);
    }
    for (const plant of this.vegetation) {
      const colors = new Float32Array(plant.colors);
      const positions = new Float32Array(plant.positions);
      for (let p = 0, c = 0; p < positions.length; p += 3, c += 4) {
        // Wood keeps its original paint through every season.
        if (colors[c + 1] <= colors[c]) continue;
        const tip = colors[c + 1] * 0.9 + 0.5;
        colors[c] = leaf.r * tip;
        colors[c + 1] = leaf.g * tip;
        colors[c + 2] = leaf.b * tip;
        if (winter) {
          positions[p] *= 0.055;
          positions[p + 2] *= 0.055;
        }
      }
      plant.mesh.setVerticesData(VertexBuffer.ColorKind, colors);
      plant.mesh.setVerticesData(VertexBuffer.PositionKind, positions);
    }
  }

  public removeDecorationAt(gridX: number, gridZ: number): void {
    const key = gridX + gridZ * GRID_SIZE;
    const items = this.tileItems.get(key);
    if (!items) return;
    for (const mesh of items) {
      if (this.meshes.delete(mesh)) mesh.dispose();
    }
    this.tileItems.delete(key);
  }

  public hasDecorationAt(gridX: number, gridZ: number): boolean {
    const items = this.tileItems.get(gridX + gridZ * GRID_SIZE);
    return items ? [...items].some((mesh) => !mesh.isDisposed()) : false;
  }

  public setCivicFootprint(site: { gridX: number; gridZ: number } | null): void {
    for (const item of this.hiddenByCivicProject) {
      if (!item.isDisposed()) item.setEnabled(true);
    }
    this.hiddenByCivicProject.clear();
    if (!site) return;

    const cx = site.gridX + 0.5,
      cz = site.gridZ + 0.5;
    const radius = 0.825;
    for (let z = site.gridZ - 1; z <= site.gridZ + 1; z++) {
      for (let x = site.gridX - 1; x <= site.gridX + 1; x++) {
        for (const item of this.tileItems.get(x + z * GRID_SIZE) ?? []) {
          if (item.isDisposed() || !item.isEnabled()) continue;
          const bounds = item.getBoundingInfo().boundingBox;
          if (
            bounds.maximumWorld.x < cx - radius ||
            bounds.minimumWorld.x > cx + radius ||
            bounds.maximumWorld.z < cz - radius ||
            bounds.minimumWorld.z > cz + radius
          )
            continue;
          item.setEnabled(false);
          this.hiddenByCivicProject.add(item);
        }
      }
    }
  }

  public dispose(): void {
    this.updateDusk = undefined;
    gameState.off('buildingPlaced', this.buildingPlaced);
    for (const mesh of this.meshes) mesh.dispose();
    this.tileItems.clear();
    this.hiddenByCivicProject.clear();
    this.meshes.clear();
    this.material?.dispose();
    this.shoreMaterial?.dispose();
  }
}

export const decorManager = new DecorManagerClass();
