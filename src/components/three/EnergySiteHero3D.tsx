import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

interface EnergySiteHero3DProps {
  /** Live telemetry alert state to modulate subtle optical status beacons */
  hasActiveAlert?: boolean;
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

function createSolarWaferTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0D0B0A';
  ctx.fillRect(0, 0, 512, 512);

  const cols = 6;
  const rows = 10;
  const cw = 512 / cols;
  const rh = 512 / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const grad = ctx.createLinearGradient(c * cw, r * rh, (c + 1) * cw, (r + 1) * rh);
      if ((r + c) % 2 === 0) {
        grad.addColorStop(0, '#14110F');
        grad.addColorStop(1, '#1E1A16');
      } else {
        grad.addColorStop(0, '#171412');
        grad.addColorStop(1, '#241F1A');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(c * cw + 3, r * rh + 3, cw - 6, rh - 6);

      // Fine photovoltaic silver grid fingers
      ctx.fillStyle = 'rgba(242, 244, 243, 0.08)';
      for (let f = 1; f < 5; f++) {
        ctx.fillRect(c * cw + 4, r * rh + (rh / 5) * f, cw - 8, 0.75);
      }

      // Warm Taupe & Earth Brown precision collector busbars
      ctx.fillStyle = 'rgba(169, 146, 125, 0.42)';
      ctx.fillRect(c * cw + cw * 0.28, r * rh + 3, 1.5, rh - 6);
      ctx.fillStyle = 'rgba(242, 244, 243, 0.22)';
      ctx.fillRect(c * cw + cw * 0.72, r * rh + 3, 1.5, rh - 6);
    }
  }

  ctx.strokeStyle = 'rgba(169, 146, 125, 0.45)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 508, 508);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

function createIndustrialChassisTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#1B1714';
  ctx.fillRect(0, 0, 256, 256);

  for (let y = 0; y < 256; y += 2) {
    const alpha = (Math.sin(y * 0.7) * 0.5 + 0.5) * 0.045;
    ctx.fillStyle = `rgba(242, 244, 243, ${alpha.toFixed(3)})`;
    ctx.fillRect(0, y, 256, 1);
  }
  ctx.strokeStyle = 'rgba(169, 146, 125, 0.18)';
  ctx.lineWidth = 2;
  ctx.strokeRect(6, 6, 244, 244);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(4, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

function createRadialStageTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 36, 128, 128, 128);
  grad.addColorStop(0, 'rgba(22, 18, 15, 0.92)');
  grad.addColorStop(0.65, 'rgba(14, 12, 10, 0.55)');
  grad.addColorStop(1, 'rgba(10, 9, 8, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export const EnergySiteHero3D: React.FC<EnergySiteHero3DProps> = React.memo(
  ({ hasActiveAlert = false }) => {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const [webglFailed, setWebglFailed] = useState(false);

    const alertRef = useRef(hasActiveAlert);
    alertRef.current = hasActiveAlert;

    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const probe = detectSoftwareWebGL();
      if (!probe.supported) {
        setWebglFailed(true);
        return;
      }

      const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const isSoftwareGl = probe.isSoftware;
      const isAndroidOrTouch =
        /Android|Mobi/i.test(navigator.userAgent) ||
        window.matchMedia('(pointer: coarse)').matches;

      const getViewportMetrics = () => {
        const w = Math.max(280, container.clientWidth || window.innerWidth);
        const h = Math.max(240, container.clientHeight || 480);
        return { w, h, narrow: window.innerWidth < 1024 };
      };

      let vp = getViewportMetrics();

      const scene = new THREE.Scene();
      scene.background = null;

      const camera = new THREE.PerspectiveCamera(vp.narrow ? 44 : 38, vp.w / vp.h, 0.25, 55);
      camera.position.set(vp.narrow ? 2.4 : 4.2, vp.narrow ? 4.3 : 3.85, vp.narrow ? 13.0 : 12.6);
      camera.lookAt(vp.narrow ? 0.0 : -0.15, 1.4, 0);

      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
      renderer.setClearColor(0x000000, 0);
      renderer.setSize(vp.w, vp.h);
      renderer.setPixelRatio(
        isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, vp.narrow || isAndroidOrTouch ? 1.5 : 2)
      );
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
      renderer.shadowMap.enabled = !isSoftwareGl && !vp.narrow && !isAndroidOrTouch;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.touchAction = 'pan-y';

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

      // Cinematic Obsidian + Burgundy + Warm Taupe 3-Point Studio Lighting
      const hemi = new THREE.HemisphereLight('#A9927D', '#0A0908', 1.0);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight('#F2F4F3', 2.25);
      keyLight.position.set(9, 13, 8);
      if (renderer.shadowMap.enabled) {
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.set(1024, 1024);
        keyLight.shadow.camera.near = 2;
        keyLight.shadow.camera.far = 36;
        keyLight.shadow.camera.left = -10;
        keyLight.shadow.camera.right = 10;
        keyLight.shadow.camera.top = 10;
        keyLight.shadow.camera.bottom = -10;
        keyLight.shadow.bias = -0.0005;
        keyLight.shadow.normalBias = 0.02;
      }
      scene.add(keyLight);

      // Warm Taupe grazing solar rim
      const taupeRim = new THREE.DirectionalLight('#A9927D', 1.4);
      taupeRim.position.set(-9, 6, -6);
      scene.add(taupeRim);

      // Dramatic Burgundy architectural rim & core ember light
      const burgundyRim = new THREE.DirectionalLight('#9E2A3B', 1.35);
      burgundyRim.position.set(8, 3.5, -7);
      scene.add(burgundyRim);

      const emberPoint = new THREE.PointLight('#8F1D2C', 3.4, 9.5, 1.6);
      emberPoint.position.set(1.2, 1.3, 1.35);
      scene.add(emberPoint);

      // Bounded radial architectural ground shadow disc (preserves alpha transparency outside site)
      const stageTex = createRadialStageTexture();
      const groundMat = new THREE.MeshBasicMaterial({
        map: stageTex,
        transparent: true,
        depthWrite: false,
      });
      const ground = new THREE.Mesh(new THREE.CircleGeometry(9.2, 48), groundMat);
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = -0.04;
      ground.renderOrder = 0;
      scene.add(ground);

      // Non-coplanar foundation pad + trim (strict Y separation prevents Z-fighting on Android)
      const padBorderMat = new THREE.MeshStandardMaterial({
        color: '#5E503F',
        roughness: 0.45,
        metalness: 0.55,
      });
      const padTrim = new THREE.Mesh(new THREE.BoxGeometry(11.96, 0.06, 6.96), padBorderMat);
      padTrim.position.set(0.15, 0.01, 0);
      scene.add(padTrim);

      const padMat = new THREE.MeshStandardMaterial({
        color: '#171412',
        roughness: 0.78,
        metalness: 0.18,
      });
      const pad = new THREE.Mesh(new THREE.BoxGeometry(11.8, 0.12, 6.8), padMat);
      pad.position.set(0.15, 0.1, 0);
      pad.receiveShadow = true;
      scene.add(pad);

      const grid = new THREE.GridHelper(16, 20, '#5E503F', '#241F1A');
      grid.position.y = -0.015;
      grid.renderOrder = 1;
      const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
      gridMats.forEach((m) => {
        m.opacity = 0.26;
        m.transparent = true;
        m.depthWrite = false;
      });
      scene.add(grid);

      // PBR Materials strictly harmonized to Official Brand Palette
      const maxAniso = renderer.capabilities.getMaxAnisotropy();
      const solarTex = createSolarWaferTexture(maxAniso);
      const chassisTex = createIndustrialChassisTexture(maxAniso);

      const chassisMat = new THREE.MeshStandardMaterial({
        map: chassisTex,
        color: '#221D19',
        roughness: 0.38,
        metalness: 0.72,
      });
      const darkSteelMat = new THREE.MeshStandardMaterial({
        color: '#12100E',
        roughness: 0.55,
        metalness: 0.62,
      });
      const brushedTaupeAlloyMat = new THREE.MeshStandardMaterial({
        color: '#8D7B68',
        roughness: 0.28,
        metalness: 0.84,
      });
      const burgundyEmberMat = new THREE.MeshStandardMaterial({
        color: '#8F1D2C',
        roughness: 0.2,
        metalness: 0.25,
        emissive: '#7A1624',
        emissiveIntensity: 1.55,
      });
      const taupeGlowMat = new THREE.MeshStandardMaterial({
        color: '#A9927D',
        roughness: 0.22,
        metalness: 0.45,
        emissive: '#A9927D',
        emissiveIntensity: 0.85,
      });
      const statusBeaconMat = new THREE.MeshStandardMaterial({
        color: '#6B9E78',
        roughness: 0.2,
        metalness: 0.2,
        emissive: '#6B9E78',
        emissiveIntensity: 1.25,
      });
      const solarPanelMat = new THREE.MeshPhysicalMaterial({
        map: solarTex,
        roughness: 0.14,
        metalness: 0.28,
        clearcoat: 0.88,
        clearcoatRoughness: 0.12,
      });

      // 1. COMPOSITE BIFACIAL SOLAR PV ARRAY (Left)
      const solarGroup = new THREE.Group();
      solarGroup.position.set(-3.2, 0.16, 0.15);

      for (let row = 0; row < 2; row++) {
        const zOff = row === 0 ? -1.25 : 1.2;
        for (const xLeg of [-1.45, 0, 1.45]) {
          const foot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.24), darkSteelMat);
          foot.position.set(xLeg, 0.03, zOff);
          solarGroup.add(foot);

          const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 1.08, 10), darkSteelMat);
          leg.position.set(xLeg, 0.55, zOff);
          leg.castShadow = true;
          solarGroup.add(leg);
        }

        const torqueTube = new THREE.Mesh(
          new THREE.CylinderGeometry(0.055, 0.055, 3.65, 12),
          brushedTaupeAlloyMat
        );
        torqueTube.rotation.z = Math.PI / 2;
        torqueTube.position.set(0, 1.1, zOff);
        solarGroup.add(torqueTube);

        for (let p = -1; p <= 1; p++) {
          const panelPivot = new THREE.Group();
          panelPivot.position.set(p * 1.18, 1.2, zOff);
          panelPivot.rotation.x = 0.42;

          const frame = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.055, 1.66), brushedTaupeAlloyMat);
          frame.castShadow = true;
          panelPivot.add(frame);

          const face = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.02, 1.58), solarPanelMat);
          face.position.y = 0.035;
          panelPivot.add(face);

          solarGroup.add(panelPivot);
        }
      }
      scene.add(solarGroup);

      // 2. ARCHITECTURAL STRING INVERTER & POWER CONVERSION MONOLITH (Center)
      const inverterGroup = new THREE.Group();
      inverterGroup.position.set(0.45, 0.16, 0.2);

      const invPlinth = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.18, 1.44), darkSteelMat);
      invPlinth.position.y = 0.09;
      inverterGroup.add(invPlinth);

      const invCore = new THREE.Mesh(new THREE.BoxGeometry(1.52, 2.02, 1.04), chassisMat);
      invCore.position.y = 1.18;
      invCore.castShadow = true;
      inverterGroup.add(invCore);

      const invCap = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.14, 1.14), darkSteelMat);
      invCap.position.y = 2.24;
      inverterGroup.add(invCap);

      const invBurgundyRail = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.055, 1.1), burgundyEmberMat);
      invBurgundyRail.position.y = 2.15;
      inverterGroup.add(invBurgundyRail);

      for (let i = 0; i < 7; i++) {
        const zFin = -0.36 + i * 0.12;
        const finLeft = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.5, 0.045), darkSteelMat);
        finLeft.position.set(-0.82, 1.18, zFin);
        inverterGroup.add(finLeft);

        const finRight = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.5, 0.045), darkSteelMat);
        finRight.position.set(0.82, 1.18, zFin);
        inverterGroup.add(finRight);
      }

      // Precision Optical Status Cluster
      const opticalHousing = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.82, 0.12), darkSteelMat);
      opticalHousing.position.set(-0.36, 1.35, 0.54);
      inverterGroup.add(opticalHousing);

      const lensGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.08, 14);
      lensGeo.rotateX(Math.PI / 2);

      const topBeacon = new THREE.Mesh(lensGeo, statusBeaconMat);
      topBeacon.position.set(-0.36, 1.58, 0.6);
      inverterGroup.add(topBeacon);

      const midBeacon = new THREE.Mesh(lensGeo, taupeGlowMat);
      midBeacon.position.set(-0.36, 1.35, 0.6);
      inverterGroup.add(midBeacon);

      const lowBeacon = new THREE.Mesh(lensGeo, burgundyEmberMat);
      lowBeacon.position.set(-0.36, 1.12, 0.6);
      inverterGroup.add(lowBeacon);

      // Recessed Burgundy-Ember HMI Core
      const hmiBezel = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.36, 0.08), darkSteelMat);
      hmiBezel.position.set(0.3, 1.54, 0.52);
      inverterGroup.add(hmiBezel);

      const hmiScreen = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.26, 0.03), burgundyEmberMat);
      hmiScreen.position.set(0.3, 1.54, 0.56);
      inverterGroup.add(hmiScreen);

      scene.add(inverterGroup);

      // 3. LFP BATTERY MONITORING STORAGE CONTAINER & COOLING UNIT (Right)
      const bmsGroup = new THREE.Group();
      bmsGroup.position.set(3.4, 0.16, -0.05);

      const bmsPlinth = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.2, 1.88), darkSteelMat);
      bmsPlinth.position.y = 0.1;
      bmsGroup.add(bmsPlinth);

      const bmsChassis = new THREE.Mesh(new THREE.BoxGeometry(2.26, 2.85, 1.68), chassisMat);
      bmsChassis.position.y = 1.6;
      bmsChassis.castShadow = true;
      bmsGroup.add(bmsChassis);

      for (let r = 0; r < 6; r++) {
        const yPos = 0.48 + r * 0.41;
        const drawer = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.32, 0.12), darkSteelMat);
        drawer.position.set(0, yPos, 0.84);
        bmsGroup.add(drawer);

        const handle = new THREE.Mesh(
          new THREE.BoxGeometry(0.36, 0.04, 0.06),
          brushedTaupeAlloyMat
        );
        handle.position.set(0.58, yPos, 0.91);
        bmsGroup.add(handle);

        const led = new THREE.Mesh(
          new THREE.BoxGeometry(0.3, 0.045, 0.04),
          r === 2 ? burgundyEmberMat : taupeGlowMat
        );
        led.position.set(-0.64, yPos, 0.905);
        bmsGroup.add(led);
      }

      const hvacShell = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.46, 1.38), darkSteelMat);
      hvacShell.position.y = 3.26;
      hvacShell.castShadow = true;
      bmsGroup.add(hvacShell);

      const hvacShroud = new THREE.Mesh(
        new THREE.TorusGeometry(0.45, 0.05, 12, 26),
        burgundyEmberMat
      );
      hvacShroud.rotation.x = Math.PI / 2;
      hvacShroud.position.set(0, 3.51, 0);
      bmsGroup.add(hvacShroud);

      const fanRotor = new THREE.Group();
      fanRotor.position.set(0, 3.49, 0);
      fanRotor.add(
        new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 12), brushedTaupeAlloyMat)
      );
      for (let b = 0; b < 5; b++) {
        const blade = new THREE.Mesh(
          new THREE.BoxGeometry(0.8, 0.025, 0.11),
          brushedTaupeAlloyMat
        );
        blade.rotation.y = (b * Math.PI * 2) / 5;
        fanRotor.add(blade);
      }
      bmsGroup.add(fanRotor);
      scene.add(bmsGroup);

      // 4. WARM TAUPE & BURGUNDY ENERGY-FLOW CONDUITS & PULSE BEADS
      const curve1 = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-1.68, 0.54, 0.2),
        new THREE.Vector3(-0.9, 0.28, 0.32),
        new THREE.Vector3(-0.3, 0.62, 0.2),
      ]);
      const curve2 = new THREE.CatmullRomCurve3([
        new THREE.Vector3(1.18, 0.64, 0.18),
        new THREE.Vector3(1.82, 0.28, 0.1),
        new THREE.Vector3(2.26, 0.68, -0.05),
      ]);

      const conduitMat = new THREE.MeshStandardMaterial({
        color: '#5E503F',
        roughness: 0.35,
        metalness: 0.78,
      });
      scene.add(
        new THREE.Mesh(new THREE.TubeGeometry(curve1, 24, 0.06, 8, false), conduitMat),
        new THREE.Mesh(new THREE.TubeGeometry(curve2, 24, 0.06, 8, false), conduitMat)
      );

      const pulseBeads: Array<{ mesh: THREE.Mesh; curve: THREE.CatmullRomCurve3; offset: number }> = [];
      const beadGeo = new THREE.SphereGeometry(0.08, 10, 10);
      const beadCount = vp.narrow ? 2 : 3;
      for (let i = 0; i < beadCount; i++) {
        const m1 = new THREE.Mesh(beadGeo, taupeGlowMat);
        const m2 = new THREE.Mesh(beadGeo, burgundyEmberMat);
        scene.add(m1, m2);
        pulseBeads.push({ mesh: m1, curve: curve1, offset: i / beadCount });
        pulseBeads.push({ mesh: m2, curve: curve2, offset: i / beadCount });
      }

      const pointerTarget = { x: 0, y: 0 };
      const pointerCurrent = { x: 0, y: 0 };

      const onPointerMove = (e: PointerEvent) => {
        if (vp.narrow || isAndroidOrTouch || prefersReducedMotion) return;
        const rect = container.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
        pointerTarget.x = THREE.MathUtils.clamp(nx, -1, 1);
        pointerTarget.y = THREE.MathUtils.clamp(ny, -1, 1);
      };
      window.addEventListener('pointermove', onPointerMove, { passive: true });

      const syncResize = () => {
        if (!container) return;
        vp = getViewportMetrics();
        camera.fov = vp.narrow ? 44 : 38;
        camera.aspect = vp.w / vp.h;
        camera.updateProjectionMatrix();
        renderer.setPixelRatio(
          isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, vp.narrow || isAndroidOrTouch ? 1.5 : 2)
        );
        renderer.setSize(vp.w, vp.h);
      };

      const resizeObs = new ResizeObserver(syncResize);
      resizeObs.observe(container);
      window.addEventListener('resize', syncResize);

      const _pos = new THREE.Vector3();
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
        { rootMargin: '200px 0px' }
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

      const animate = () => {
        if (disposed) return;
        const delta = Math.min(0.08, clock.getDelta());

        if ((!isVisible || !isPageVisible) && !prefersReducedMotion) {
          frameId = window.setTimeout(animate, 160);
          return;
        }

        const elapsed = clock.getElapsedTime();

        if (!prefersReducedMotion) {
          fanRotor.rotation.y += delta * 4.8;
          for (const bead of pulseBeads) {
            const u = (elapsed * 0.28 + bead.offset) % 1;
            bead.curve.getPointAt(u, _pos);
            bead.mesh.position.copy(_pos);
          }

          if (alertRef.current) {
            statusBeaconMat.color.set('#C84B59');
            statusBeaconMat.emissive.set('#C84B59');
          } else {
            statusBeaconMat.color.set('#6B9E78');
            statusBeaconMat.emissive.set('#6B9E78');
          }

          pointerCurrent.x = THREE.MathUtils.damp(pointerCurrent.x, pointerTarget.x, 3.0, delta);
          pointerCurrent.y = THREE.MathUtils.damp(pointerCurrent.y, pointerTarget.y, 3.0, delta);

          if (vp.narrow) {
            const orbit = Math.sin(elapsed * 0.14) * 0.14;
            camera.position.set(Math.sin(orbit + 0.2) * 13.0, 4.3, Math.cos(orbit + 0.2) * 13.0);
            camera.lookAt(0.0, 1.35, 0);
          } else {
            const orbit = Math.sin(elapsed * 0.14) * 0.11 + pointerCurrent.x * 0.15;
            const dist = 13.4;
            camera.position.set(
              Math.sin(orbit + 0.34) * dist - 0.15,
              3.75 - pointerCurrent.y * 0.32,
              Math.cos(orbit + 0.34) * dist
            );
            camera.lookAt(-0.15, 1.4, 0.05);
          }
        }

        renderer.render(scene, camera);

        if (prefersReducedMotion) return;
        if (isSoftwareGl) {
          afterDraw(animate);
        } else {
          frameId = requestAnimationFrame(animate);
        }
      };

      animate();

      return () => {
        disposed = true;
        io.disconnect();
        resizeObs.disconnect();
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('resize', syncResize);
        renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
        stageTex.dispose();
        solarTex.dispose();
        chassisTex.dispose();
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

    if (webglFailed) {
      return (
        <div className="w-full h-full flex items-center justify-center bg-[#0A0908] ff-grid-surface p-6">
          <div className="max-w-md text-center space-y-2 border border-[#5E503F] rounded-lg bg-[#12100E] p-6">
            <p className="font-mono-tabular text-xs uppercase tracking-widest text-[#A9927D]">
              3D WebGL Fallback View
            </p>
            <p className="font-display text-base font-semibold text-[#F2F4F3]">
              Solar PV Array · String Inverter · LFP BMS Storage
            </p>
            <p className="text-xs text-[#A9927D]">
              WebGL acceleration is unavailable in this session. All telemetry, RAG, and diagnostic workflows remain operational.
            </p>
          </div>
        </div>
      );
    }

    return (
      <div
        ref={mountRef}
        className="w-full h-full select-none pointer-events-none"
        aria-label="3D Solar PV Array, String Inverter, and LFP Battery Monitoring System installation"
      />
    );
  }
);

EnergySiteHero3D.displayName = 'EnergySiteHero3D';
