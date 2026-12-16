import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Layers,
  PauseCircle,
  RotateCcw,
  Tag,
  Thermometer,
} from 'lucide-react';
import {
  DigitalTwinArchitecture,
  DigitalTwinComponentState,
  DigitalTwinStatePayload,
  DigitalTwinVisualState,
  EquipmentAsset,
} from '../../types/fieldfix';

interface TwinSwitchOption {
  id: string;
  label: string;
  subLabel?: string;
}

interface DigitalTwinViewport3DProps {
  asset: EquipmentAsset;
  selectedComponentId: string;
  onSelectComponent: (componentId: string) => void;
  onSwitchTwinAsset: (assetId: string) => void;
  provenanceLabel?: string;
  twinState?: DigitalTwinStatePayload | null;
  twinLoading?: boolean;
  twinOptions?: TwinSwitchOption[];
  activeTwinOptionId?: string;
  onSelectTwinOption?: (id: string) => void;
}

function detectSoftwareWebGL(): { supported: boolean; isSoftware: boolean } {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return { supported: false, isSoftware: true };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return {
      supported: true,
      isSoftware: /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu),
    };
  } catch {
    return { supported: false, isSoftware: true };
  }
}

function createPvTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0D0B0A';
  ctx.fillRect(0, 0, 512, 512);
  const cols = 6;
  const rows = 10;
  const cw = 512 / cols;
  const rh = 512 / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      ctx.fillStyle = (r + col) % 2 === 0 ? '#15120F' : '#1E1A16';
      ctx.fillRect(col * cw + 3, r * rh + 3, cw - 6, rh - 6);
      ctx.fillStyle = 'rgba(169, 146, 125, 0.38)';
      ctx.fillRect(col * cw + cw * 0.33, r * rh + 3, 1.5, rh - 6);
      ctx.fillStyle = 'rgba(242, 244, 243, 0.2)';
      ctx.fillRect(col * cw + cw * 0.66, r * rh + 3, 1.5, rh - 6);
    }
  }
  ctx.strokeStyle = 'rgba(169, 146, 125, 0.45)';
  ctx.lineWidth = 5;
  ctx.strokeRect(2, 2, 508, 508);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  return tex;
}

function resolveArchitectureFromProps(
  asset: EquipmentAsset,
  twinState?: DigitalTwinStatePayload | null
): DigitalTwinArchitecture {
  if (twinState?.twinArchitecture) return twinState.twinArchitecture;
  if (asset.twinModel === 'bms') return 'bms';
  if (asset.category === 'solar_array') return 'solar_pv';
  if (asset.category === 'solar_inverter') return 'inverter';
  return 'solar_pv';
}

function resolveVisualStateFromProps(
  asset: EquipmentAsset,
  twinState?: DigitalTwinStatePayload | null
): DigitalTwinVisualState {
  if (twinState?.visualState) return twinState.visualState;
  if (asset.healthStatus === 'critical') return 'CRITICAL_ESCALATION';
  if (asset.healthStatus === 'warning') return 'ATTENTION_REQUIRED';
  return 'NORMAL';
}

const ARCH_ANCHORS: Record<
  DigitalTwinArchitecture,
  Array<{ idMatch: string[]; label: string; pos: [number, number, number] }>
> = {
  bms: [
    { idMatch: ['bms_hvac'], label: 'HVAC', pos: [0, 3.85, 0] },
    { idMatch: ['bms_master'], label: 'MASTER', pos: [0, 3.05, 0.85] },
    { idMatch: ['bms_rack_3', 'bms_rack_1', 'bms_rack_2'], label: 'RACK', pos: [0, 1.35, 0.9] },
    { idMatch: ['bms_busbar'], label: 'BUSBAR', pos: [1.18, 1.7, -0.5] },
  ],
  solar_pv: [
    { idMatch: ['pv_string_a', 'pv_array'], label: 'STR-A', pos: [-0.4, 1.65, -1.05] },
    { idMatch: ['pv_string_b', 'pv_thermal'], label: 'STR-B', pos: [-0.4, 1.65, 1.05] },
    { idMatch: ['pv_combiner', 'dc_combiner'], label: 'COMBINER', pos: [2.5, 1.68, 0.25] },
  ],
  inverter: [
    { idMatch: ['inv_dc_input', 'dc_combiner'], label: 'DC IN', pos: [-1.02, 1.6, 0.62] },
    { idMatch: ['inv_igbt', 'inv_ac_output'], label: 'IGBT', pos: [0.5, 1.6, 0.72] },
    { idMatch: ['inv_fan'], label: 'BLOWER', pos: [0.5, 2.95, 0] },
  ],
  lfp_battery: [
    { idMatch: ['lfp_hv_terminal'], label: 'HV BUS', pos: [0, 3.3, 0] },
    { idMatch: ['lfp_pack_core'], label: 'CELLS', pos: [0, 1.68, 0.78] },
    { idMatch: ['lfp_thermal_plate'], label: 'COLD PLATE', pos: [-1.42, 1.65, 0] },
  ],
};

export const DigitalTwinViewport3D: React.FC<DigitalTwinViewport3DProps> = ({
  asset,
  selectedComponentId,
  onSelectComponent,
  onSwitchTwinAsset,
  provenanceLabel,
  twinState,
  twinLoading,
  twinOptions,
  activeTwinOptionId,
  onSelectTwinOption,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const hudRef = useRef<HTMLDivElement | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);
  const uiBoundsRef = useRef({
    hudRight: 0,
    hudBottom: 0,
    dockLeft: 9999,
    dockRight: 0,
    dockTop: 9999,
  });
  const labelPinRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [exploded, setExploded] = useState(false);
  const [thermalOverlay, setThermalOverlay] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [demoArchOverride, setDemoArchOverride] = useState<DigitalTwinArchitecture | null>(null);
  const [cameraPreset, setCameraPreset] = useState<'overview' | 'front' | 'top'>('overview');
  const [dockOpen, setDockOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 640 : true
  );
  const [webglFailed, setWebglFailed] = useState(false);

  const propArchitecture = resolveArchitectureFromProps(asset, twinState);
  const activeArchitecture = demoArchOverride || propArchitecture;
  const visualState = resolveVisualStateFromProps(asset, twinState);
  const animationsAllowed = twinState ? twinState.animationsAllowed : visualState === 'NORMAL';

  useEffect(() => {
    setDemoArchOverride(null);
  }, [asset.id, twinState?.equipmentId]);

  const displayComponents: DigitalTwinComponentState[] = useMemo(() => {
    if (twinState?.components && twinState.components.length > 0) {
      return twinState.components;
    }
    return asset.components.map((c) => ({
      id: c.id,
      name: c.name,
      code: c.code,
      subsystem: c.subsystem,
      status: c.status,
      statusLabel: c.status.toUpperCase(),
      readingLabel: c.currentReadingLabel,
      specRangeLabel: c.nominalRange,
    }));
  }, [twinState?.components, asset.components]);

  const activeCallouts = useMemo(() => {
    const anchors = ARCH_ANCHORS[activeArchitecture] || [];
    return anchors.map((anchor) => {
      const matched =
        displayComponents.find((c) => anchor.idMatch.includes(c.id)) || displayComponents[0];
      return {
        key: anchor.idMatch[0],
        targetId: matched?.id || anchor.idMatch[0],
        shortCode: matched?.code || anchor.label,
        status: matched?.status || 'nominal',
        reading: matched?.readingLabel || '',
        pos: anchor.pos,
      };
    });
  }, [activeArchitecture, displayComponents]);

  const stateRef = useRef({
    asset,
    selectedComponentId,
    exploded,
    thermalOverlay,
    showLabels,
    cameraPreset,
    activeArchitecture,
    visualState,
    animationsAllowed,
    displayComponents,
    activeCallouts,
  });
  stateRef.current = {
    asset,
    selectedComponentId,
    exploded,
    thermalOverlay,
    showLabels,
    cameraPreset,
    activeArchitecture,
    visualState,
    animationsAllowed,
    displayComponents,
    activeCallouts,
  };

  const onSelectRef = useRef(onSelectComponent);
  onSelectRef.current = onSelectComponent;

  const presetTriggerRef = useRef(0);
  const triggerCameraPreset = (preset: 'overview' | 'front' | 'top') => {
    setCameraPreset(preset);
    presetTriggerRef.current += 1;
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const updateUiBounds = () => {
      const cRect = container.getBoundingClientRect();
      const hRect = hudRef.current?.getBoundingClientRect();
      const dRect = dockRef.current?.getBoundingClientRect();
      uiBoundsRef.current = {
        hudRight: hRect ? hRect.right - cRect.left + 8 : 0,
        hudBottom: hRect ? hRect.bottom - cRect.top + 8 : 0,
        dockLeft: dRect ? dRect.left - cRect.left - 8 : 9999,
        dockRight: dRect ? dRect.right - cRect.left + 8 : 0,
        dockTop: dRect ? dRect.top - cRect.top - 8 : 9999,
      };
    };
    const rafBounds = requestAnimationFrame(updateUiBounds);
    return () => cancelAnimationFrame(rafBounds);
  }, [dockOpen, twinState, twinLoading, activeArchitecture, showLabels]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const probe = detectSoftwareWebGL();
    if (!probe.supported) {
      setWebglFailed(true);
      return;
    }

    const isSoftwareGl = probe.isSoftware;
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isMobile = window.innerWidth < 768;
    const isAndroidOrTouch =
      /Android|Mobi/i.test(navigator.userAgent) ||
      window.matchMedia('(pointer: coarse)').matches;

    const width = Math.max(280, container.clientWidth || 720);
    const height = Math.max(280, container.clientHeight || 480);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0A0908');
    scene.fog = new THREE.FogExp2('#0A0908', 0.032);

    const camera = new THREE.PerspectiveCamera(isMobile ? 48 : 42, width / height, 0.25, 48);
    camera.position.set(isMobile ? 6.2 : 5.4, isMobile ? 4.0 : 3.6, isMobile ? 7.4 : 6.2);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, isMobile || isAndroidOrTouch ? 1.5 : 2)
    );
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = !isSoftwareGl && !isMobile && !isAndroidOrTouch;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';

    container.replaceChildren(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglFailed(true);
    };
    const onContextRestored = () => {
      setWebglFailed(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.enablePan = true;
    controls.minDistance = 3.0;
    controls.maxDistance = 15;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.target.set(0, 1.4, 0);

    let cameraTransitionActive = false;
    let lastPresetCount = presetTriggerRef.current;
    controls.addEventListener('start', () => {
      cameraTransitionActive = false;
    });

    // Architectural Studio Lighting Rig
    scene.add(new THREE.HemisphereLight('#A9927D', '#0A0908', 1.0));
    const keyLight = new THREE.DirectionalLight('#F2F4F3', 2.25);
    keyLight.position.set(7, 11, 7);
    if (renderer.shadowMap.enabled) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#9E2A3B', 1.25);
    rimLight.position.set(-7, 5, -6);
    scene.add(rimLight);

    // Turntable Concrete Plinth + Synchronized State Ring
    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(5.6, 5.8, 0.14, 48),
      new THREE.MeshStandardMaterial({ color: '#14110F', roughness: 0.88, metalness: 0.14 })
    );
    floor.position.y = -0.07;
    floor.receiveShadow = true;
    scene.add(floor);

    const ringMat = new THREE.MeshBasicMaterial({
      color: '#A9927D',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(4.2, 4.3, 64), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.025;
    ring.renderOrder = 1;
    scene.add(ring);

    const componentMaterials = new Map<string, THREE.MeshStandardMaterial[]>();
    const registerSelectable = (
      mesh: THREE.Mesh,
      componentId: string,
      mat: THREE.MeshStandardMaterial
    ) => {
      mesh.userData.componentId = componentId;
      const list = componentMaterials.get(componentId) || [];
      list.push(mat);
      componentMaterials.set(componentId, list);
    };

    const steelMat = new THREE.MeshStandardMaterial({ color: '#241F1A', roughness: 0.42, metalness: 0.68 });
    const darkMat = new THREE.MeshStandardMaterial({ color: '#12100E', roughness: 0.58, metalness: 0.5 });
    const taupeMetalMat = new THREE.MeshStandardMaterial({ color: '#A9927D', roughness: 0.28, metalness: 0.8 });

    // =========================================================================
    // ARCHITECTURE 1: BATTERY MANAGEMENT SYSTEM (BMS) CABINET
    // =========================================================================
    const bmsRoot = new THREE.Group();
    const bmsPlinth = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.2, 2.0), darkMat);
    bmsPlinth.position.y = 0.1;
    bmsRoot.add(bmsPlinth);

    const backWall = new THREE.Mesh(new THREE.BoxGeometry(2.36, 3.0, 0.12), steelMat);
    backWall.position.set(0, 1.7, -0.86);
    backWall.castShadow = true;
    bmsRoot.add(backWall);

    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.12, 3.0, 1.8), steelMat);
    leftWall.position.set(-1.14, 1.7, 0);
    leftWall.castShadow = true;
    bmsRoot.add(leftWall);

    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.12, 3.0, 1.8), steelMat);
    rightWall.position.set(1.14, 1.7, 0);
    rightWall.castShadow = true;
    bmsRoot.add(rightWall);

    const topPlate = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.12, 1.84), steelMat);
    topPlate.position.set(0, 3.22, 0);
    bmsRoot.add(topPlate);

    const bmsMasterMat = new THREE.MeshStandardMaterial({ color: '#241F1A', roughness: 0.34, metalness: 0.62 });
    const bmsMasterUnit = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.24, 1.48), bmsMasterMat);
    bmsMasterUnit.position.set(0, 3.0, 0.02);
    registerSelectable(bmsMasterUnit, 'bms_master', bmsMasterMat);
    bmsRoot.add(bmsMasterUnit);

    const doorPivot = new THREE.Group();
    doorPivot.position.set(-1.12, 1.7, 0.92);
    const doorFrame = new THREE.Mesh(
      new THREE.BoxGeometry(2.24, 2.94, 0.06),
      new THREE.MeshStandardMaterial({
        color: '#5E503F',
        roughness: 0.25,
        metalness: 0.45,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      })
    );
    doorFrame.position.set(1.12, 0, 0);
    doorFrame.renderOrder = 2;
    doorFrame.userData.nonOccluder = true;
    doorPivot.add(doorFrame);
    bmsRoot.add(doorPivot);

    const rackGroups: THREE.Group[] = [];
    for (let i = 0; i < 6; i++) {
      const rackId = `bms_rack_${i + 1}`;
      const rg = new THREE.Group();
      rg.position.set(0, 0.42 + i * 0.41, 0.02);

      const rackMat = new THREE.MeshStandardMaterial({ color: '#241F1A', roughness: 0.36, metalness: 0.58 });
      const rackBody = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.32, 1.48), rackMat);
      rackBody.castShadow = true;
      registerSelectable(rackBody, rackId, rackMat);
      rg.add(rackBody);

      const plate = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.24, 0.06), darkMat);
      plate.position.set(0, 0, 0.75);
      plate.userData.componentId = rackId;
      rg.add(plate);

      const statusBarMat = new THREE.MeshStandardMaterial({
        color: '#A9927D',
        emissive: '#A9927D',
        emissiveIntensity: 0.45,
        roughness: 0.25,
      });
      const statusBar = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.05, 0.04), statusBarMat);
      statusBar.position.set(-0.62, 0, 0.785);
      registerSelectable(statusBar, rackId, statusBarMat);
      rg.add(statusBar);

      rackGroups.push(rg);
      bmsRoot.add(rg);
    }

    const busMat = taupeMetalMat.clone();
    const busbar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.55, 0.24), busMat);
    busbar.position.set(1.02, 1.65, -0.58);
    registerSelectable(busbar, 'bms_busbar', busMat);
    bmsRoot.add(busbar);

    const hvacGroup = new THREE.Group();
    hvacGroup.position.set(0, 3.52, 0);
    const hvacMat = new THREE.MeshStandardMaterial({ color: '#241F1A', roughness: 0.45, metalness: 0.62 });
    const hvacHousing = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.48, 1.45), hvacMat);
    hvacHousing.castShadow = true;
    registerSelectable(hvacHousing, 'bms_hvac', hvacMat);
    hvacGroup.add(hvacHousing);

    const bmsFan = new THREE.Group();
    bmsFan.position.set(0, 0.27, 0);
    for (let b = 0; b < 5; b++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.03, 0.13), taupeMetalMat);
      blade.rotation.y = (b * Math.PI) / 5;
      bmsFan.add(blade);
    }
    hvacGroup.add(bmsFan);
    bmsRoot.add(hvacGroup);
    scene.add(bmsRoot);

    // =========================================================================
    // ARCHITECTURE 2: SOLAR PV ARRAY ASSEMBLY
    // =========================================================================
    const solarRoot = new THREE.Group();
    const pvTex = createPvTexture(renderer.capabilities.getMaxAnisotropy());
    const pvArrayPivots: THREE.Group[] = [];

    const buildPvRow = (zPos: number, primaryCompId: string, aliasCompId: string) => {
      const rowGroup = new THREE.Group();
      rowGroup.position.set(-0.4, 0, zPos);

      for (const xLeg of [-1.8, -0.6, 0.6, 1.8]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.12, 8), darkMat);
        leg.position.set(xLeg, 0.56, 0);
        rowGroup.add(leg);
      }
      const rail = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.08, 0.1), steelMat);
      rail.position.set(0, 1.12, 0);
      rowGroup.add(rail);

      const panelMat = new THREE.MeshStandardMaterial({
        map: pvTex,
        roughness: 0.24,
        metalness: 0.3,
      });

      for (let p = -1.5; p <= 1.5; p += 1) {
        const pivot = new THREE.Group();
        pivot.position.set(p * 1.18, 1.2, 0);
        pivot.rotation.x = 0.42;

        const frame = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.06, 1.72), steelMat);
        frame.castShadow = true;
        pivot.add(frame);

        const surface = new THREE.Mesh(new THREE.BoxGeometry(1.03, 0.03, 1.62), panelMat);
        surface.position.y = 0.04;
        registerSelectable(surface, primaryCompId, panelMat);
        registerSelectable(surface, aliasCompId, panelMat);
        pivot.add(surface);

        pvArrayPivots.push(pivot);
        rowGroup.add(pivot);
      }
      return rowGroup;
    };

    solarRoot.add(buildPvRow(-1.05, 'pv_string_a', 'pv_array'));
    solarRoot.add(buildPvRow(1.05, 'pv_string_b', 'pv_thermal'));

    const combinerPedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.9, 10), darkMat);
    combinerPedestal.position.set(2.5, 0.45, 0);
    solarRoot.add(combinerPedestal);

    const combinerMat = new THREE.MeshStandardMaterial({ color: '#241F1A', roughness: 0.42, metalness: 0.62 });
    const combinerBox = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.95, 0.48), combinerMat);
    combinerBox.position.set(2.5, 1.12, 0);
    combinerBox.castShadow = true;
    registerSelectable(combinerBox, 'pv_combiner', combinerMat);
    registerSelectable(combinerBox, 'dc_combiner', combinerMat);
    solarRoot.add(combinerBox);

    const combinerLedMat = new THREE.MeshStandardMaterial({
      color: '#A9927D',
      emissive: '#A9927D',
      emissiveIntensity: 0.55,
      roughness: 0.25,
    });
    const combinerLed = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, 0.04), combinerLedMat);
    combinerLed.position.set(2.5, 1.38, 0.25);
    registerSelectable(combinerLed, 'pv_combiner', combinerLedMat);
    solarRoot.add(combinerLed);
    scene.add(solarRoot);

    // =========================================================================
    // ARCHITECTURE 3: INVERTER SKID ASSEMBLY
    // =========================================================================
    const inverterRoot = new THREE.Group();
    const invSkidBase = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.18, 2.0), darkMat);
    invSkidBase.position.y = 0.09;
    inverterRoot.add(invSkidBase);

    const invDcMat = new THREE.MeshStandardMaterial({ color: '#241F1A', roughness: 0.45, metalness: 0.58 });
    const invDcBox = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.55, 1.15), invDcMat);
    invDcBox.position.set(-1.02, 0.96, 0);
    invDcBox.castShadow = true;
    registerSelectable(invDcBox, 'inv_dc_input', invDcMat);
    registerSelectable(invDcBox, 'dc_combiner', invDcMat);
    inverterRoot.add(invDcBox);

    const dcSwitch = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.36, 0.12), taupeMetalMat);
    dcSwitch.position.set(-1.02, 1.05, 0.61);
    inverterRoot.add(dcSwitch);

    const invBodyMat = new THREE.MeshStandardMaterial({ color: '#241F1A', roughness: 0.35, metalness: 0.68 });
    const invBody = new THREE.Mesh(new THREE.BoxGeometry(1.75, 2.35, 1.32), invBodyMat);
    invBody.position.set(0.5, 1.35, 0);
    invBody.castShadow = true;
    registerSelectable(invBody, 'inv_igbt', invBodyMat);
    registerSelectable(invBody, 'inv_ac_output', invBodyMat);
    inverterRoot.add(invBody);

    for (let f = 0; f < 7; f++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.78, 0.28), invBodyMat);
      fin.position.set(-0.15 + f * 0.22, 1.38, -0.76);
      fin.userData.componentId = 'inv_igbt';
      inverterRoot.add(fin);
    }

    const invDisplayMat = new THREE.MeshStandardMaterial({
      color: '#8F1D2C',
      emissive: '#7A1624',
      emissiveIntensity: 0.85,
      roughness: 0.2,
    });
    const invDisplay = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.28, 0.05), invDisplayMat);
    invDisplay.position.set(0.5, 1.78, 0.67);
    registerSelectable(invDisplay, 'inv_ac_output', invDisplayMat);
    inverterRoot.add(invDisplay);

    const invFanMat = new THREE.MeshStandardMaterial({ color: '#12100E', roughness: 0.45, metalness: 0.6 });
    const invBlowerGroup = new THREE.Group();
    invBlowerGroup.position.set(0.5, 2.66, 0);
    const invFanDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.3, 24), invFanMat);
    registerSelectable(invFanDrum, 'inv_fan', invFanMat);
    invBlowerGroup.add(invFanDrum);

    const invRotor = new THREE.Group();
    invRotor.position.set(0, 0.17, 0);
    for (let b = 0; b < 5; b++) {
      const bl = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.03, 0.11), taupeMetalMat);
      bl.rotation.y = (b * Math.PI) / 5;
      invRotor.add(bl);
    }
    invBlowerGroup.add(invRotor);
    inverterRoot.add(invBlowerGroup);
    scene.add(inverterRoot);

    // =========================================================================
    // ARCHITECTURE 4: LFP BATTERY PACK RACK
    // =========================================================================
    const lfpRoot = new THREE.Group();
    const lfpSkid = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.22, 1.85), darkMat);
    lfpSkid.position.y = 0.11;
    lfpRoot.add(lfpSkid);

    for (const cx of [-1.25, 1.25]) {
      for (const cz of [-0.78, 0.78]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.85, 0.1), steelMat);
        post.position.set(cx, 1.62, cz);
        lfpRoot.add(post);
      }
    }

    const lfpTrayGroups: THREE.Group[] = [];
    for (let i = 0; i < 4; i++) {
      const tg = new THREE.Group();
      tg.position.set(0, 0.56 + i * 0.56, 0);
      const packMat = new THREE.MeshStandardMaterial({ color: '#241F1A', roughness: 0.36, metalness: 0.62 });
      const packBox = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.42, 1.42), packMat);
      packBox.castShadow = true;
      registerSelectable(packBox, 'lfp_pack_core', packMat);
      tg.add(packBox);

      const frontSocBarMat = new THREE.MeshStandardMaterial({
        color: '#6B9E78',
        emissive: '#6B9E78',
        emissiveIntensity: 0.45,
        roughness: 0.25,
      });
      const socBar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.07, 0.05), frontSocBarMat);
      socBar.position.set(0, 0, 0.72);
      registerSelectable(socBar, 'lfp_pack_core', frontSocBarMat);
      tg.add(socBar);

      lfpTrayGroups.push(tg);
      lfpRoot.add(tg);
    }

    const thermalPlateMat = new THREE.MeshStandardMaterial({ color: '#241F1A', roughness: 0.38, metalness: 0.65 });
    const thermalPlate = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.35, 1.38), thermalPlateMat);
    thermalPlate.position.set(-1.32, 1.5, 0);
    registerSelectable(thermalPlate, 'lfp_thermal_plate', thermalPlateMat);
    lfpRoot.add(thermalPlate);

    const hvTermMat = taupeMetalMat.clone();
    const hvTerminal = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.34, 0.85), hvTermMat);
    hvTerminal.position.set(0, 3.06, 0);
    registerSelectable(hvTerminal, 'lfp_hv_terminal', hvTermMat);
    lfpRoot.add(hvTerminal);
    scene.add(lfpRoot);

    const collectOccluders = (rootGroup: THREE.Group) => {
      const list: THREE.Mesh[] = [];
      rootGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh && !obj.userData?.nonOccluder) {
          list.push(obj as THREE.Mesh);
        }
      });
      return list;
    };

    const occludersByArch: Record<DigitalTwinArchitecture, THREE.Mesh[]> = {
      bms: collectOccluders(bmsRoot),
      solar_pv: collectOccluders(solarRoot),
      inverter: collectOccluders(inverterRoot),
      lfp_battery: collectOccluders(lfpRoot),
    };

    const raycaster = new THREE.Raycaster();
    const occlusionRaycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };
    let lastHoverCheck = 0;

    const getActiveArchGroup = () => {
      const arch = stateRef.current.activeArchitecture;
      return arch === 'bms'
        ? bmsRoot
        : arch === 'solar_pv'
          ? solarRoot
          : arch === 'inverter'
            ? inverterRoot
            : lfpRoot;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (isAndroidOrTouch) return;
      const now = performance.now();
      if (now - lastHoverCheck < 50) return;
      lastHoverCheck = now;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(getActiveArchGroup().children, true);
      const hitComp = hits.find((h) => Boolean(h.object.userData?.componentId));
      renderer.domElement.style.cursor = hitComp ? 'pointer' : 'grab';
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (dist > 8) return;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(getActiveArchGroup().children, true);
      for (const hit of hits) {
        const compId = hit.object.userData?.componentId;
        if (compId) {
          onSelectRef.current(compId);
          break;
        }
      }
    };

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const syncUiBoundsFromDom = () => {
      const cRect = container.getBoundingClientRect();
      const hRect = hudRef.current?.getBoundingClientRect();
      const dRect = dockRef.current?.getBoundingClientRect();
      uiBoundsRef.current = {
        hudRight: hRect ? hRect.right - cRect.left + 8 : 0,
        hudBottom: hRect ? hRect.bottom - cRect.top + 8 : 0,
        dockLeft: dRect ? dRect.left - cRect.left - 8 : 9999,
        dockRight: dRect ? dRect.right - cRect.left + 8 : 0,
        dockTop: dRect ? dRect.top - cRect.top - 8 : 9999,
      };
    };

    const onResize = () => {
      if (!container) return;
      const w = Math.max(280, container.clientWidth || 720);
      const h = Math.max(280, container.clientHeight || 460);
      const mobileNow = window.innerWidth < 768;
      camera.fov = w < 640 ? 48 : 42;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(
        isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, mobileNow || isAndroidOrTouch ? 1.5 : 2)
      );
      renderer.setSize(w, h);
      syncUiBoundsFromDom();
    };
    const resizeObs = new ResizeObserver(onResize);
    resizeObs.observe(container);
    window.addEventListener('resize', onResize);

    // Pre-allocated helpers harmonized to Official Brand Palette
    const _targetCamPos = new THREE.Vector3();
    const _targetLook = new THREE.Vector3();
    const _projVec = new THREE.Vector3();
    const _anchorWorld = new THREE.Vector3();
    const _occDir = new THREE.Vector3();
    const _lastOccCamPos = new THREE.Vector3(999, 999, 999);
    const _lastOccCamQuat = new THREE.Quaternion();
    const pinOccludedCache = new Map<string, boolean>();
    let lastOccCheckMs = 0;
    let lastOccArch: DigitalTwinArchitecture | null = null;
    let lastOccExploded: boolean | null = null;
    let lastOccSelected: string | null = null;

    const _colorNominal = new THREE.Color('#241F1A');
    const _colorWarn = new THREE.Color('#C68B45');
    const _colorCrit = new THREE.Color('#C84B59');
    const _colorUnavailable = new THREE.Color('#3B332B');
    const _emissiveNone = new THREE.Color('#000000');
    const _emissiveSelected = new THREE.Color('#A9927D');
    const _emissiveWarn = new THREE.Color('#C68B45');
    const _emissiveCrit = new THREE.Color('#8F1D2C');
    const _ringNominal = new THREE.Color('#A9927D');
    const _ringWarn = new THREE.Color('#C68B45');
    const _ringCrit = new THREE.Color('#C84B59');
    const _ringUnavailable = new THREE.Color('#5E503F');

    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;
    let isVisible = true;
    let isPageVisible = !document.hidden;

    const onVisibilityChange = () => {
      isPageVisible = !document.hidden;
      if (isPageVisible) {
        clock.getDelta();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const io = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      },
      { rootMargin: '180px 0px' }
    );
    io.observe(container);

    function afterDraw(cb: () => void) {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 8);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 85);
          }
        };
        frameId = window.setTimeout(poll, 8);
      } else {
        frameId = window.setTimeout(cb, 110);
      }
    }

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const resolveAnchorWorld = (
      arch: DigitalTwinArchitecture,
      pinKey: string,
      fallbackPos: [number, number, number],
      targetCompId: string,
      out: THREE.Vector3
    ) => {
      if (arch === 'bms') {
        if (pinKey === 'bms_hvac') {
          hvacGroup.getWorldPosition(out);
          out.y += 0.36;
          return;
        }
        if (pinKey === 'bms_master') {
          bmsMasterUnit.getWorldPosition(out);
          out.z += 0.84;
          return;
        }
        if (pinKey === 'bms_rack_3') {
          const rackIdxMatch = /^bms_rack_(\d+)$/.exec(targetCompId);
          const idx = rackIdxMatch ? Math.min(5, Math.max(0, Number(rackIdxMatch[1]) - 1)) : 2;
          rackGroups[idx].getWorldPosition(out);
          out.z += 0.84;
          return;
        }
        if (pinKey === 'bms_busbar') {
          busbar.getWorldPosition(out);
          out.z += 0.18;
          return;
        }
      } else if (arch === 'inverter') {
        if (pinKey === 'inv_fan') {
          invBlowerGroup.getWorldPosition(out);
          out.y += 0.34;
          return;
        }
      } else if (arch === 'lfp_battery') {
        if (pinKey === 'lfp_pack_core') {
          lfpTrayGroups[1].getWorldPosition(out);
          out.z += 0.78;
          return;
        }
      }
      out.set(fallbackPos[0], fallbackPos[1], fallbackPos[2]);
    };

    const tick = () => {
      if (disposed) return;
      const delta = Math.min(0.08, clock.getDelta());
      if (!isVisible || !isPageVisible) {
        frameId = window.setTimeout(tick, 160);
        return;
      }
      const cur = stateRef.current;

      bmsRoot.visible = cur.activeArchitecture === 'bms';
      solarRoot.visible = cur.activeArchitecture === 'solar_pv';
      inverterRoot.visible = cur.activeArchitecture === 'inverter';
      lfpRoot.visible = cur.activeArchitecture === 'lfp_battery';

      if (cur.visualState === 'CRITICAL_ESCALATION' || cur.visualState === 'FAULT_DETECTED') {
        ringMat.color.lerp(_ringCrit, 0.14);
      } else if (cur.visualState === 'ATTENTION_REQUIRED') {
        ringMat.color.lerp(_ringWarn, 0.14);
      } else if (cur.visualState === 'DATA_UNAVAILABLE') {
        ringMat.color.lerp(_ringUnavailable, 0.14);
      } else {
        ringMat.color.lerp(_ringNominal, 0.14);
      }

      doorPivot.rotation.y = THREE.MathUtils.damp(doorPivot.rotation.y, cur.exploded ? -1.48 : 0, 5.5, delta);
      rackGroups.forEach((rg, idx) => {
        const isSel = cur.selectedComponentId === `bms_rack_${idx + 1}`;
        const targetZ = cur.exploded ? 0.58 + (isSel ? 0.36 : 0) : isSel ? 0.24 : 0.02;
        rg.position.z = THREE.MathUtils.damp(rg.position.z, targetZ, 6, delta);
      });
      hvacGroup.position.y = THREE.MathUtils.damp(hvacGroup.position.y, cur.exploded ? 3.92 : 3.52, 5.5, delta);
      invBlowerGroup.position.y = THREE.MathUtils.damp(
        invBlowerGroup.position.y,
        cur.exploded ? 3.05 : 2.66,
        5.5,
        delta
      );
      lfpTrayGroups.forEach((tg, idx) => {
        const targetZ = cur.exploded ? 0.48 + (idx % 2 === 0 ? 0.16 : -0.05) : 0;
        tg.position.z = THREE.MathUtils.damp(tg.position.z, targetZ, 5.5, delta);
      });

      if (!prefersReducedMotion && cur.animationsAllowed) {
        const rpmScale = Math.max(0.45, (cur.asset.latest.fanRpm || 1900) / 520);
        bmsFan.rotation.y += delta * rpmScale;
        invRotor.rotation.y += delta * rpmScale;
      }

      componentMaterials.forEach((mats, compId) => {
        let status: 'nominal' | 'warning' | 'critical' | 'unavailable' =
          cur.visualState === 'DATA_UNAVAILABLE' ? 'unavailable' : 'nominal';

        for (let i = 0; i < cur.displayComponents.length; i += 1) {
          if (cur.displayComponents[i].id === compId) {
            status = cur.displayComponents[i].status;
            break;
          }
        }
        const isSelected = cur.selectedComponentId === compId;

        for (const mat of mats) {
          if (status === 'unavailable' || cur.visualState === 'DATA_UNAVAILABLE') {
            if (!mat.map) mat.color.lerp(_colorUnavailable, 0.16);
            mat.emissive.lerp(isSelected ? _emissiveSelected : _emissiveNone, 0.16);
            mat.emissiveIntensity = isSelected ? 0.32 : 0;
          } else if (cur.thermalOverlay) {
            if (status === 'critical') {
              mat.color.lerp(_colorCrit, 0.16);
              mat.emissive.lerp(_emissiveCrit, 0.16);
              mat.emissiveIntensity = isSelected ? 0.95 : 0.65;
            } else if (status === 'warning') {
              mat.color.lerp(_colorWarn, 0.16);
              mat.emissive.lerp(isSelected ? _emissiveSelected : _emissiveWarn, 0.16);
              mat.emissiveIntensity = isSelected ? 0.65 : 0.34;
            } else {
              if (!mat.map) mat.color.lerp(_colorNominal, 0.16);
              mat.emissive.lerp(isSelected ? _emissiveSelected : _emissiveNone, 0.16);
              mat.emissiveIntensity = isSelected ? 0.42 : 0;
            }
          } else {
            if (!mat.map) mat.color.lerp(_colorNominal, 0.16);
            mat.emissive.lerp(isSelected ? _emissiveSelected : _emissiveNone, 0.16);
            mat.emissiveIntensity = isSelected ? 0.45 : 0;
          }
        }
      });

      if (presetTriggerRef.current !== lastPresetCount) {
        lastPresetCount = presetTriggerRef.current;
        cameraTransitionActive = true;
      }
      if (cameraTransitionActive) {
        if (cur.cameraPreset === 'front') {
          _targetCamPos.set(0, 2.0, 6.8);
          _targetLook.set(0, 1.45, 0);
        } else if (cur.cameraPreset === 'top') {
          _targetCamPos.set(0.1, 7.6, 2.8);
          _targetLook.set(0, 1.0, 0);
        } else {
          _targetCamPos.set(cur.activeArchitecture === 'solar_pv' ? 5.8 : 5.1, 3.5, 6.0);
          _targetLook.set(0, 1.4, 0);
        }
        camera.position.lerp(_targetCamPos, 1 - Math.exp(-5.5 * delta));
        controls.target.lerp(_targetLook, 1 - Math.exp(-5.5 * delta));
        if (camera.position.distanceTo(_targetCamPos) < 0.04) {
          cameraTransitionActive = false;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (cur.showLabels) {
        const cw = container.clientWidth || 720;
        const ch = container.clientHeight || 460;
        const nowMs = performance.now();
        const camMoved =
          _lastOccCamPos.distanceToSquared(camera.position) > 0.0005 ||
          _lastOccCamQuat.angleTo(camera.quaternion) > 0.003;
        const stateChanged =
          lastOccArch !== cur.activeArchitecture ||
          lastOccExploded !== cur.exploded ||
          lastOccSelected !== cur.selectedComponentId;
        const shouldRunOcclusion =
          stateChanged || (camMoved && nowMs - lastOccCheckMs >= 65) || nowMs - lastOccCheckMs >= 160;

        if (shouldRunOcclusion) {
          getActiveArchGroup().updateMatrixWorld(true);
          _lastOccCamPos.copy(camera.position);
          _lastOccCamQuat.copy(camera.quaternion);
          lastOccCheckMs = nowMs;
          lastOccArch = cur.activeArchitecture;
          lastOccExploded = cur.exploded;
          lastOccSelected = cur.selectedComponentId;
        }

        const occluders = occludersByArch[cur.activeArchitecture];
        const uiBounds = uiBoundsRef.current;

        for (const pin of cur.activeCallouts) {
          const btn = labelPinRefs.current[pin.key];
          if (!btn) continue;

          resolveAnchorWorld(
            cur.activeArchitecture,
            pin.key,
            pin.pos,
            pin.targetId,
            _anchorWorld
          );

          if (shouldRunOcclusion) {
            _occDir.copy(_anchorWorld).sub(camera.position);
            const anchorDist = _occDir.length();
            let occluded = false;
            if (anchorDist > 0.08) {
              _occDir.divideScalar(anchorDist);
              occlusionRaycaster.set(camera.position, _occDir);
              occlusionRaycaster.near = 0.05;
              occlusionRaycaster.far = Math.max(0.06, anchorDist - 0.24);
              const hits = occlusionRaycaster.intersectObjects(occluders, false);
              occluded = hits.length > 0;
            }
            pinOccludedCache.set(pin.key, occluded);
          }

          if (pinOccludedCache.get(pin.key)) {
            btn.style.opacity = '0';
            btn.style.pointerEvents = 'none';
            continue;
          }

          _projVec.copy(_anchorWorld).project(camera);
          if (_projVec.z > 1 || _projVec.z < -1) {
            btn.style.opacity = '0';
            btn.style.pointerEvents = 'none';
            continue;
          }
          const sx = (_projVec.x * 0.5 + 0.5) * cw;
          const sy = (-_projVec.y * 0.5 + 0.5) * ch;

          // Hide pin if outside viewport safe margin or overlapping HUD / Bottom Dock
          const outOfBounds = sx < 18 || sx > cw - 18 || sy < 24 || sy > ch - 18;
          const hitsHud = sx < uiBounds.hudRight && sy < uiBounds.hudBottom;
          const hitsDock =
            sy > uiBounds.dockTop && sx > uiBounds.dockLeft && sx < uiBounds.dockRight;

          if (outOfBounds || hitsHud || hitsDock) {
            btn.style.opacity = '0';
            btn.style.pointerEvents = 'none';
            continue;
          }

          btn.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
          btn.style.opacity = '1';
          btn.style.pointerEvents = 'auto';
        }
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else if (prefersReducedMotion) {
        frameId = window.setTimeout(tick, 140);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      io.disconnect();
      resizeObs.disconnect();
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      pvTex.dispose();
      envTex.dispose();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
          if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
          else m.material.dispose();
        }
      });
      renderer.dispose();
    };
  }, []);

  const visualBadgeClass =
    visualState === 'CRITICAL_ESCALATION' || visualState === 'FAULT_DETECTED'
      ? 'bg-[#49111C]/70 border-[#C84B59]/70 text-[#F2F4F3]'
      : visualState === 'ATTENTION_REQUIRED'
        ? 'bg-[#C68B45]/15 border-[#C68B45]/60 text-[#C68B45]'
        : visualState === 'DATA_UNAVAILABLE'
          ? 'bg-[#181412] border-[#5E503F] text-[#A9927D]'
          : 'bg-[#6B9E78]/15 border-[#6B9E78]/50 text-[#6B9E78]';

  const headerTitle = twinState ? `${twinState.assetCode} · ${twinState.equipmentName}` : `${asset.assetCode} · ${asset.name}`;
  const lastUpdatedLabel = twinState
    ? twinState.lastUpdatedTimestamp
      ? new Date(twinState.lastUpdatedTimestamp).toLocaleString()
      : 'No telemetry recorded'
    : new Date(asset.latest.timestamp).toLocaleTimeString();

  if (webglFailed) {
    return (
      <div className="relative w-full min-h-[380px] sm:min-h-[460px] bg-[#0A0908] border border-[#5E503F]/60 rounded-lg flex flex-col items-center justify-center p-6 text-center space-y-4">
        <div className="space-y-1">
          <p className="font-mono-tabular text-xs uppercase tracking-widest text-[#A9927D]">
            2D Synchronized Component View (WebGL Unavailable)
          </p>
          <p className="text-sm text-[#F2F4F3] font-medium">{headerTitle}</p>
          <div className="flex flex-wrap justify-center gap-2 pt-1 font-mono-tabular text-[11px]">
            <span className={`px-2 py-0.5 rounded border ${visualBadgeClass}`}>{visualState}</span>
            {twinState?.isSimulated && (
              <span className="px-2 py-0.5 rounded border border-[#C68B45]/50 text-[#C68B45]">SIMULATED</span>
            )}
            {twinState?.isStale && (
              <span className="px-2 py-0.5 rounded border border-[#C68B45]/50 text-[#C68B45]">STALE TELEMETRY</span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-xl text-left">
          {displayComponents.map((comp) => (
            <button
              key={comp.id}
              type="button"
              onClick={() => onSelectComponent(comp.id)}
              className={`p-3 rounded text-xs font-mono-tabular border transition-colors cursor-pointer ${
                selectedComponentId === comp.id
                  ? 'bg-[#49111C] text-[#F2F4F3] border-[#A9927D]'
                  : 'bg-[#12100E] text-[#A9927D] border-[#5E503F]/60 hover:border-[#A9927D]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#F2F4F3]">{comp.code}</span>
                <span className="uppercase text-[10px]">{comp.statusLabel}</span>
              </div>
              <p className="mt-1 text-[11px] text-[#A9927D] truncate">{comp.name}</p>
              <p className="mt-0.5 text-[11px] text-[#F2F4F3]">{comp.readingLabel}</p>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="relative isolate w-full h-[410px] sm:h-[470px] lg:h-[540px] bg-[#0A0908] border border-[#5E503F]/60 rounded-lg overflow-hidden">
      {/* Isolated WebGL canvas container */}
      <div ref={mountRef} className="relative z-0 w-full h-full cursor-grab active:cursor-grabbing" />

      {/* Projected 3D Component Callout Pins (Occlusion & Safe-Zone Filtered) */}
      {showLabels && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden z-[5]">
          {activeCallouts.map((pin) => {
            const isSelected = selectedComponentId === pin.targetId;
            return (
              <button
                key={pin.key}
                ref={(el) => {
                  labelPinRefs.current[pin.key] = el;
                }}
                type="button"
                onClick={() => onSelectComponent(pin.targetId)}
                style={{ opacity: 0, transition: 'opacity 140ms ease' }}
                className={`absolute top-0 left-0 px-2 py-0.5 rounded text-[10px] font-mono-tabular border cursor-pointer whitespace-nowrap shadow-md ${
                  isSelected
                    ? 'bg-[#49111C] text-[#F2F4F3] border-[#A9927D] font-semibold'
                    : pin.status === 'critical'
                      ? 'bg-[#0A0908]/95 text-[#E07A86] border-[#C84B59]/75'
                      : pin.status === 'warning'
                        ? 'bg-[#0A0908]/95 text-[#C68B45] border-[#C68B45]/75'
                        : 'bg-[#0A0908]/92 text-[#F2F4F3] border-[#5E503F] hover:border-[#A9927D]'
                }`}
              >
                {pin.shortCode}
                {pin.reading ? ` · ${pin.reading}` : ''}
              </button>
            );
          })}
        </div>
      )}

      {/* Top-Left Synchronized Asset Context (Explicitly Layered Above 3D Canvas & Callouts) */}
      <div
        ref={hudRef}
        className="pointer-events-none absolute top-3 left-3 z-10 bg-[#0A0908]/95 border border-[#5E503F]/75 rounded-md px-3.5 py-2.5 max-w-[min(92%,500px)] space-y-1.5"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#A9927D]">
            3D Twin ({activeArchitecture.replace('_', ' ').toUpperCase()}) ·{' '}
            <span className="text-[#F2F4F3]">{headerTitle}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono-tabular text-[10px]">
          <span className={`px-1.5 py-0.5 rounded border font-semibold ${visualBadgeClass}`}>
            {twinState?.visualStateLabel || visualState.replace(/_/g, ' ')}
          </span>
          <span className="px-1.5 py-0.5 rounded border border-[#5E503F] text-[#A9927D] bg-[#12100E]">
            {provenanceLabel || (twinState?.isSimulated ? 'SIMULATED' : asset.provenance.toUpperCase())}
          </span>
          {twinState?.isStale && (
            <span className="px-1.5 py-0.5 rounded border border-[#C68B45]/60 bg-[#C68B45]/15 text-[#C68B45]">
              STALE TELEMETRY
            </span>
          )}
          {!animationsAllowed && (
            <span className="px-1.5 py-0.5 rounded border border-[#5E503F] text-[#A9927D] inline-flex items-center gap-1">
              <PauseCircle className="w-3 h-3" /> ANIMATIONS HALTED
            </span>
          )}
        </div>

        <p className="font-mono-tabular text-[10px] text-[#8A7A68]">
          {twinLoading ? 'Syncing twin telemetry...' : `Last Updated: ${lastUpdatedLabel}`}
        </p>

        {twinState?.statusWarnings && twinState.statusWarnings.length > 0 && (
          <p className="text-[11px] text-[#C68B45] flex items-start gap-1">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{twinState.statusWarnings[0]}</span>
          </p>
        )}
      </div>

      {/* Collapsible Unified Bottom Control Dock */}
      <div
        ref={dockRef}
        className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 w-[min(95%,780px)] flex flex-col items-center"
      >
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          className="px-3 py-1 rounded-t-md bg-[#0A0908]/95 border border-b-0 border-[#5E503F]/75 text-[11px] font-mono-tabular text-[#A9927D] hover:text-[#F2F4F3] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          {dockOpen ? 'Hide 3D Controls & Labels' : 'Show 3D Controls & Labels'}
        </button>

        {dockOpen && (
          <div className="w-full bg-[#12100E]/96 border border-[#5E503F]/75 rounded-md px-3 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-[#5E503F]/45">
              {displayComponents.slice(0, 6).map((comp) => {
                const isSel = selectedComponentId === comp.id;
                return (
                  <button
                    key={comp.id}
                    type="button"
                    onClick={() => onSelectComponent(comp.id)}
                    className={`px-2 py-1 rounded text-[10px] font-mono-tabular border transition-colors cursor-pointer ${
                      isSel
                        ? 'bg-[#49111C] text-[#F2F4F3] border-[#A9927D] font-semibold'
                        : comp.status === 'critical'
                          ? 'bg-[#49111C]/35 text-[#E07A86] border-[#C84B59]/55'
                          : comp.status === 'warning'
                            ? 'bg-[#C68B45]/15 text-[#C68B45] border-[#C68B45]/50'
                            : comp.status === 'unavailable'
                              ? 'bg-[#0A0908] text-[#8A7A68] border-[#5E503F]/50'
                              : 'bg-[#0A0908] text-[#A9927D] border-[#5E503F]/60 hover:border-[#A9927D]'
                    }`}
                  >
                    {comp.code} · {comp.statusLabel} · {comp.readingLabel}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {twinOptions && twinOptions.length > 0 && onSelectTwinOption ? (
                  <select
                    aria-label="Select equipment for 3D Digital Twin"
                    value={activeTwinOptionId || ''}
                    onChange={(e) => onSelectTwinOption(e.target.value)}
                    className="bg-[#0A0908] border border-[#5E503F] rounded px-2.5 py-1.5 text-xs font-mono-tabular text-[#F2F4F3] max-w-[230px]"
                  >
                    {twinOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setDemoArchOverride(null);
                        onSwitchTwinAsset('bess-01');
                      }}
                      className={`px-2.5 py-1.5 rounded text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                        activeArchitecture === 'bms'
                          ? 'bg-[#49111C] text-[#F2F4F3] border border-[#7A2334] font-semibold'
                          : 'bg-[#0A0908] text-[#A9927D] border border-[#5E503F]/50 hover:text-[#F2F4F3]'
                      }`}
                    >
                      BMS
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSwitchTwinAsset('bess-01');
                        setDemoArchOverride('lfp_battery');
                      }}
                      className={`px-2.5 py-1.5 rounded text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                        activeArchitecture === 'lfp_battery'
                          ? 'bg-[#49111C] text-[#F2F4F3] border border-[#7A2334] font-semibold'
                          : 'bg-[#0A0908] text-[#A9927D] border border-[#5E503F]/50 hover:text-[#F2F4F3]'
                      }`}
                    >
                      LFP Battery
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDemoArchOverride(null);
                        onSwitchTwinAsset('inv-04');
                      }}
                      className={`px-2.5 py-1.5 rounded text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                        activeArchitecture === 'inverter'
                          ? 'bg-[#49111C] text-[#F2F4F3] border border-[#7A2334] font-semibold'
                          : 'bg-[#0A0908] text-[#A9927D] border border-[#5E503F]/50 hover:text-[#F2F4F3]'
                      }`}
                    >
                      Inverter
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDemoArchOverride(null);
                        onSwitchTwinAsset('pv-02');
                      }}
                      className={`px-2.5 py-1.5 rounded text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                        activeArchitecture === 'solar_pv'
                          ? 'bg-[#49111C] text-[#F2F4F3] border border-[#7A2334] font-semibold'
                          : 'bg-[#0A0908] text-[#A9927D] border border-[#5E503F]/50 hover:text-[#F2F4F3]'
                      }`}
                    >
                      Solar PV
                    </button>
                  </>
                )}
              </div>

              {/* Inspection Toggles */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setExploded((v) => !v)}
                  className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 whitespace-nowrap border transition-colors cursor-pointer ${
                    exploded
                      ? 'bg-[#49111C] text-[#F2F4F3] border-[#A9927D]'
                      : 'bg-[#0A0908] text-[#A9927D] border-[#5E503F]/60 hover:border-[#A9927D]'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  {exploded ? 'Assembled' : 'Exploded'}
                </button>
                <button
                  type="button"
                  onClick={() => setThermalOverlay((v) => !v)}
                  className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 whitespace-nowrap border transition-colors cursor-pointer ${
                    thermalOverlay
                      ? 'bg-[#49111C]/70 text-[#F2F4F3] border-[#7A2334]'
                      : 'bg-[#0A0908] text-[#A9927D] border-[#5E503F]/60 hover:border-[#A9927D]'
                  }`}
                >
                  <Thermometer className="w-3.5 h-3.5" />
                  Thermal
                </button>
                <button
                  type="button"
                  onClick={() => setShowLabels((v) => !v)}
                  className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 whitespace-nowrap border transition-colors cursor-pointer ${
                    showLabels
                      ? 'bg-[#181412] text-[#F2F4F3] border-[#A9927D]'
                      : 'bg-[#0A0908] text-[#A9927D] border-[#5E503F]/60 hover:border-[#A9927D]'
                  }`}
                >
                  <Tag className="w-3.5 h-3.5" />
                  Labels
                </button>
              </div>

              {/* Camera Presets + Reset */}
              <div className="flex items-center gap-1">
                {(['overview', 'front', 'top'] as const).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => triggerCameraPreset(preset)}
                    className={`px-2 py-1.5 text-[11px] font-mono-tabular uppercase whitespace-nowrap transition-colors cursor-pointer ${
                      cameraPreset === preset
                        ? 'text-[#F2F4F3] underline underline-offset-4 decoration-[#A9927D]'
                        : 'text-[#8A7A68] hover:text-[#F2F4F3]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => triggerCameraPreset('overview')}
                  title="Reset camera"
                  className="p-1.5 text-[#A9927D] hover:text-[#F2F4F3] cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
