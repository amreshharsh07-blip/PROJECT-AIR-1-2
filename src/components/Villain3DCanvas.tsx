import { type ReactNode, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RotateCcw } from 'lucide-react';
import { VillainAccent } from '../lib/types';

interface Villain3DCanvasProps {
  level: 1 | 2 | 3 | 4 | 5;
  power: number;
  accent?: VillainAccent;
  absorbNonce?: number;
  heightClass?: string;
  compact?: boolean;
  label?: ReactNode;
  onReady?: () => void;
}

const ACCENT_PALETTE: Record<
  VillainAccent,
  { primary: number; secondary: number; eye: number; rim: number; hex: string; hex2: string }
> = {
  purple: { primary: 0x8b5cf6, secondary: 0x3b82f6, eye: 0x38bdf8, rim: 0xa78bfa, hex: '#8b5cf6', hex2: '#38bdf8' },
  indigo: { primary: 0x6366f1, secondary: 0x7c3aed, eye: 0xa5b4fc, rim: 0x818cf8, hex: '#6366f1', hex2: '#a855f7' },
  cyan: { primary: 0x0ea5e9, secondary: 0x6366f1, eye: 0x67e8f9, rim: 0x38bdf8, hex: '#0ea5e9', hex2: '#6366f1' },
  teal: { primary: 0x14b8a6, secondary: 0x3b82f6, eye: 0x5eead4, rim: 0x2dd4bf, hex: '#14b8a6', hex2: '#38bdf8' },
};

function makeFallbackSvg(level: number, accent: VillainAccent) {
  const p = ACCENT_PALETTE[accent];
  return (
    <div className="w-full h-full flex items-center justify-center bg-gradient-to-b from-[#0c1021] via-[#12162e] to-[#070913] relative overflow-hidden">
      <svg viewBox="0 0 240 240" className="w-48 h-48 sm:w-56 sm:h-56 drop-shadow-[0_0_24px_rgba(139,92,246,0.4)]">
        <defs>
          <radialGradient id={`vGlow_${accent}_${level}`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={p.hex} stopOpacity="0.45" />
            <stop offset="100%" stopColor={p.hex} stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`vArmor_${accent}_${level}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#1e293b" />
            <stop offset="100%" stopColor="#090d16" />
          </linearGradient>
        </defs>
        <circle cx="120" cy="118" r={56 + level * 11} fill={`url(#vGlow_${accent}_${level})`} />
        {level >= 3 && (
          <ellipse
            cx="120"
            cy="94"
            rx={62 + level * 5}
            ry="20"
            fill="none"
            stroke={p.hex}
            strokeWidth="2.2"
            strokeOpacity="0.7"
            transform="rotate(-14 120 94)"
          />
        )}
        {level >= 4 && (
          <>
            <path d="M90 112 L28 62 L52 128 L88 136 Z" fill={p.hex} fillOpacity="0.28" stroke={p.hex2} strokeWidth="1.5" />
            <path d="M150 112 L212 62 L188 128 L152 136 Z" fill={p.hex} fillOpacity="0.28" stroke={p.hex2} strokeWidth="1.5" />
          </>
        )}
        {/* Pedestal */}
        <ellipse cx="120" cy="198" rx="58" ry="12" fill="#0f172a" stroke={p.hex} strokeOpacity="0.6" strokeWidth="1.5" />
        {/* Torso & shoulders */}
        <path
          d="M72 108 L92 92 L148 92 L168 108 L152 166 L120 184 L88 166 Z"
          fill={`url(#vArmor_${accent}_${level})`}
          stroke={p.hex}
          strokeWidth="1.6"
        />
        {/* Core Crystal */}
        <polygon points="120,108 136,130 120,154 104,130" fill={p.hex2} fillOpacity="0.9" />
        {/* Head & horns */}
        <path d="M98 86 L104 56 L120 48 L136 56 L142 86 L120 96 Z" fill="#111827" stroke={p.hex} strokeWidth="1.5" />
        <path
          d={level >= 2 ? 'M102 62 L80 28 L110 56 Z' : 'M104 62 L94 42 L112 58 Z'}
          fill={p.hex}
          fillOpacity="0.85"
        />
        <path
          d={level >= 2 ? 'M138 62 L160 28 L130 56 Z' : 'M136 62 L146 42 L128 58 Z'}
          fill={p.hex}
          fillOpacity="0.85"
        />
        {/* Eyes */}
        <polygon points="106,74 116,78 108,82" fill={p.hex2} />
        <polygon points="134,74 124,78 132,82" fill={p.hex2} />
        {level >= 5 && (
          <polygon points="120,24 127,38 120,46 113,38" fill={p.hex2} stroke="#fff" strokeWidth="1" />
        )}
      </svg>
    </div>
  );
}

export function Villain3DCanvas({
  level,
  power,
  accent = 'purple',
  absorbNonce = 0,
  heightClass = 'h-[340px] sm:h-[400px]',
  compact = false,
  label,
  onReady,
}: Villain3DCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const [webglError, setWebglError] = useState(false);

  // Live animation refs updated via props without rebuilding WebGL scene
  const levelRef = useRef(level);
  const powerRef = useRef(power);
  const accentRef = useRef<VillainAccent>(accent);
  const burstRef = useRef(0);
  const levelUpFlashRef = useRef(0);
  const prevLevelRef = useRef(level);
  const prevPowerRef = useRef(power);
  const prevAbsorbNonceRef = useRef(absorbNonce);

  useEffect(() => {
    levelRef.current = level;
    if (level > prevLevelRef.current) {
      levelUpFlashRef.current = 1.0;
      burstRef.current = 1.0;
    }
    prevLevelRef.current = level;
  }, [level]);

  useEffect(() => {
    powerRef.current = power;
    if (power > prevPowerRef.current) {
      burstRef.current = Math.max(burstRef.current, 0.85);
    }
    prevPowerRef.current = power;
  }, [power]);

  useEffect(() => {
    accentRef.current = accent;
  }, [accent]);

  useEffect(() => {
    if (absorbNonce !== prevAbsorbNonceRef.current) {
      burstRef.current = 1.0;
      prevAbsorbNonceRef.current = absorbNonce;
    }
  }, [absorbNonce]);

  const handleResetView = () => {
    if (!cameraRef.current || !controlsRef.current) return;
    cameraRef.current.position.set(0, compact ? 1.75 : 1.9, compact ? 5.6 : 5.4);
    controlsRef.current.target.set(0, 1.35, 0);
    controlsRef.current.update();
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let renderer: THREE.WebGLRenderer | null = null;
    let rafId = 0;
    let timeoutId = 0;
    let softwareTimerId = 0;
    let teardown: (() => void) | null = null;
    let isVisible = true;
    let contextLost = false;
    let pmremTarget: THREE.WebGLRenderTarget | null = null;

    timeoutId = window.setTimeout(() => {
      if (disposed || !container) return;

    // Track disposable resources
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };

    try {
      const width = Math.max(160, container.clientWidth);
      const height = Math.max(160, container.clientHeight);

      // Probe WebGL renderer string safely before configuring AA/shadows
      const probeCanvas = document.createElement('canvas');
      const probeGl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
      if (!probeGl) {
        setWebglError(true);
        return;
      }
      const debugInfo = probeGl.getExtension('WEBGL_debug_renderer_info');
      const rendererStr = debugInfo ? String(probeGl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)) : '';
      const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);

      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.18;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;

      const canvas = renderer.domElement;
      canvas.style.display = 'block';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.outline = 'none';
      container.innerHTML = '';
      container.appendChild(canvas);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        contextLost = true;
      };
      const handleContextRestored = () => {
        contextLost = false;
      };
      canvas.addEventListener('webglcontextlost', handleContextLost);
      canvas.addEventListener('webglcontextrestored', handleContextRestored);

      // Scene & moody obsidian indigo backdrop
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x090c18);
      scene.fog = new THREE.FogExp2(0x090c18, 0.085);

      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      pmremTarget = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = pmremTarget.texture;
      scene.environmentIntensity = 0.72;
      roomEnv.dispose();
      pmrem.dispose();

      // Camera & OrbitControls
      const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 80);
      camera.position.set(0, compact ? 1.75 : 1.9, compact ? 5.6 : 5.4);
      cameraRef.current = camera;

      const controls = new OrbitControls(camera, canvas);
      controls.enableDamping = true;
      controls.dampingFactor = 0.06;
      controls.enablePan = false;
      controls.minDistance = 3.2;
      controls.maxDistance = 8.6;
      controls.minPolarAngle = Math.PI * 0.22;
      controls.maxPolarAngle = Math.PI * 0.56;
      controls.target.set(0, 1.35, 0);
      controls.update();
      controlsRef.current = controls;

      // 3-point cinematic lighting rig
      const hemi = new THREE.HemisphereLight(0x93c5fd, 0x1e1b4b, 0.85);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xe0e7ff, 2.1);
      keyLight.position.set(4, 6, 5);
      keyLight.castShadow = !isSoftwareGl;
      if (!isSoftwareGl) {
        keyLight.shadow.mapSize.set(1024, 1024);
        keyLight.shadow.bias = -0.0005;
      }
      scene.add(keyLight);

      const palInit = ACCENT_PALETTE[accentRef.current];
      const rimLight = new THREE.DirectionalLight(palInit.rim, 1.85);
      rimLight.position.set(-4, 4, -4);
      scene.add(rimLight);

      const underGlow = new THREE.PointLight(palInit.primary, 2.2, 8, 1.6);
      underGlow.position.set(0, 0.65, 1.1);
      scene.add(underGlow);

      const coreLight = new THREE.PointLight(palInit.eye, 1.8, 6, 1.8);
      coreLight.position.set(0, 1.75, 0.9);
      scene.add(coreLight);

      // Materials
      const armorMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x161b2e,
          metalness: 0.78,
          roughness: 0.28,
        })
      );
      const armorDarkMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x0b0f1c,
          metalness: 0.68,
          roughness: 0.4,
        })
      );
      const trimMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: palInit.primary,
          emissive: palInit.primary,
          emissiveIntensity: 0.7,
          metalness: 0.45,
          roughness: 0.22,
        })
      );
      const eyeMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: palInit.eye,
          emissiveIntensity: 2.2,
          roughness: 0.1,
        })
      );
      const wingMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: palInit.primary,
          emissive: palInit.secondary,
          emissiveIntensity: 0.95,
          transparent: true,
          opacity: 0.78,
          side: THREE.DoubleSide,
          roughness: 0.2,
          metalness: 0.35,
        })
      );
      const ringMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: palInit.eye,
          emissive: palInit.primary,
          emissiveIntensity: 1.25,
          transparent: true,
          opacity: 0.85,
          roughness: 0.15,
          metalness: 0.5,
        })
      );

      // Grounded Pedestal + Floor Arena
      const floorGeo = trackGeo(new THREE.CircleGeometry(12, 48));
      const floorMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x090d1a,
          roughness: 0.82,
          metalness: 0.2,
        })
      );
      const floor = new THREE.Mesh(floorGeo, floorMat);
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = 0;
      floor.receiveShadow = !isSoftwareGl;
      scene.add(floor);

      const pedestalBase = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(1.45, 1.75, 0.22, 8)),
        armorDarkMat
      );
      pedestalBase.position.y = 0.11;
      pedestalBase.receiveShadow = !isSoftwareGl;
      scene.add(pedestalBase);

      const pedestalRing = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(1.52, 0.032, 12, 64)),
        ringMat
      );
      pedestalRing.rotation.x = Math.PI / 2;
      pedestalRing.position.y = 0.23;
      scene.add(pedestalRing);

      // Shockwave ring for absorption / level-up transformations
      const shockMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: palInit.eye,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      const shockRing = new THREE.Mesh(trackGeo(new THREE.RingGeometry(0.6, 0.85, 48)), shockMat);
      shockRing.rotation.x = -Math.PI / 2;
      shockRing.position.y = 0.35;
      scene.add(shockRing);

      // Composite Sovereign Villain Character Group
      const villainRoot = new THREE.Group();
      villainRoot.position.y = 0.25;
      scene.add(villainRoot);

      // Lower floating obsidian skirt / tail
      const robe = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.62, 1.15, 6)), armorDarkMat);
      robe.position.y = 0.68;
      robe.rotation.x = Math.PI;
      robe.castShadow = !isSoftwareGl;
      villainRoot.add(robe);

      // Armored waist belt
      const belt = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.46, 0.36, 0.2, 6)), armorMat);
      belt.position.y = 1.08;
      villainRoot.add(belt);

      // Sculpted torso
      const torso = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.68, 0.44, 0.9, 6)), armorMat);
      torso.position.y = 1.62;
      torso.scale.set(1.06, 1, 0.72);
      torso.castShadow = !isSoftwareGl;
      villainRoot.add(torso);

      // Chest core energy crystal
      const coreCrystal = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.24, 0)), eyeMat);
      coreCrystal.position.set(0, 1.66, 0.42);
      coreCrystal.scale.set(0.85, 1.28, 0.65);
      villainRoot.add(coreCrystal);

      const coreBezel = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.27, 0.032, 8, 6)), trimMat);
      coreBezel.position.set(0, 1.66, 0.38);
      villainRoot.add(coreBezel);

      // Collar / Neck guard
      const collar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.42, 0.56, 0.22, 6)), armorDarkMat);
      collar.position.y = 2.08;
      villainRoot.add(collar);

      // Head Group
      const headGroup = new THREE.Group();
      headGroup.position.y = 2.42;
      villainRoot.add(headGroup);

      const skull = new THREE.Mesh(trackGeo(new THREE.DodecahedronGeometry(0.36, 0)), armorMat);
      skull.scale.set(0.92, 1.08, 0.96);
      skull.castShadow = !isSoftwareGl;
      headGroup.add(skull);

      // Face visor plate
      const visor = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.44, 0.26, 0.26)), armorDarkMat);
      visor.position.set(0, -0.04, 0.24);
      headGroup.add(visor);

      // Glowing Eyes
      const eyeGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.048, 0.06));
      const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
      leftEye.position.set(-0.11, -0.01, 0.36);
      leftEye.rotation.z = -0.18;
      headGroup.add(leftEye);
      const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
      rightEye.position.set(0.11, -0.01, 0.36);
      rightEye.rotation.z = 0.18;
      headGroup.add(rightEye);

      // Evolving Horns (grow taller & curve sharply with level)
      const hornGeo = trackGeo(new THREE.ConeGeometry(0.085, 0.65, 5));
      const leftHorn = new THREE.Mesh(hornGeo, trimMat);
      leftHorn.position.set(-0.28, 0.36, 0.02);
      leftHorn.rotation.z = 0.42;
      leftHorn.rotation.x = -0.15;
      headGroup.add(leftHorn);
      const rightHorn = new THREE.Mesh(hornGeo, trimMat);
      rightHorn.position.set(0.28, 0.36, 0.02);
      rightHorn.rotation.z = -0.42;
      rightHorn.rotation.x = -0.15;
      headGroup.add(rightHorn);

      // Shoulder Pauldrons
      const pauldronGeo = trackGeo(new THREE.OctahedronGeometry(0.32, 0));
      const leftPauldron = new THREE.Mesh(pauldronGeo, armorMat);
      leftPauldron.position.set(-0.84, 1.94, 0);
      leftPauldron.scale.set(1.2, 0.8, 0.9);
      leftPauldron.rotation.z = 0.35;
      leftPauldron.castShadow = !isSoftwareGl;
      villainRoot.add(leftPauldron);

      const rightPauldron = new THREE.Mesh(pauldronGeo, armorMat);
      rightPauldron.position.set(0.84, 1.94, 0);
      rightPauldron.scale.set(1.2, 0.8, 0.9);
      rightPauldron.rotation.z = -0.35;
      rightPauldron.castShadow = !isSoftwareGl;
      villainRoot.add(rightPauldron);

      // Floating Shoulder Spikes (Level 2+)
      const spikeGroup = new THREE.Group();
      const spikeGeo = trackGeo(new THREE.ConeGeometry(0.075, 0.55, 4));
      const lSpike = new THREE.Mesh(spikeGeo, trimMat);
      lSpike.position.set(-1.05, 2.28, 0);
      lSpike.rotation.z = 0.45;
      const rSpike = new THREE.Mesh(spikeGeo, trimMat);
      rSpike.position.set(1.05, 2.28, 0);
      rSpike.rotation.z = -0.45;
      spikeGroup.add(lSpike, rSpike);
      villainRoot.add(spikeGroup);

      // Floating Gauntlets / Arms
      const gauntletGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.16, 0.56, 6));
      const leftArm = new THREE.Mesh(gauntletGeo, armorMat);
      leftArm.position.set(-1.04, 1.38, 0.18);
      leftArm.rotation.z = 0.18;
      leftArm.rotation.x = -0.35;
      villainRoot.add(leftArm);
      const rightArm = new THREE.Mesh(gauntletGeo, armorMat);
      rightArm.position.set(1.04, 1.38, 0.18);
      rightArm.rotation.z = -0.18;
      rightArm.rotation.x = -0.35;
      villainRoot.add(rightArm);

      // Level 3+: Orbital Halo Ring & Rune Shards
      const haloGroup = new THREE.Group();
      haloGroup.position.set(0, 1.9, -0.25);
      const haloRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(1.45, 0.035, 10, 64)), ringMat);
      haloGroup.add(haloRing);
      const runeGeo = trackGeo(new THREE.OctahedronGeometry(0.1, 0));
      for (let i = 0; i < 6; i++) {
        const angle = (i / 6) * Math.PI * 2;
        const rune = new THREE.Mesh(runeGeo, eyeMat);
        rune.position.set(Math.cos(angle) * 1.45, Math.sin(angle) * 1.45, 0);
        haloGroup.add(rune);
      }
      villainRoot.add(haloGroup);

      // Level 4+: Bladed Void Wings
      const wingsGroup = new THREE.Group();
      wingsGroup.position.set(0, 1.72, -0.45);
      const buildWingShape = () => {
        const s = new THREE.Shape();
        s.moveTo(0, 0);
        s.lineTo(1.65, 1.15);
        s.lineTo(1.18, 0.2);
        s.lineTo(1.88, -0.05);
        s.lineTo(0.95, -0.58);
        s.lineTo(0.15, -0.42);
        s.closePath();
        return s;
      };
      const wingGeo = trackGeo(new THREE.ShapeGeometry(buildWingShape()));
      const rightWing = new THREE.Mesh(wingGeo, wingMat);
      rightWing.position.set(0.28, 0, 0);
      rightWing.rotation.y = -0.28;
      const leftWing = new THREE.Mesh(wingGeo, wingMat);
      leftWing.position.set(-0.28, 0, 0);
      leftWing.scale.x = -1;
      leftWing.rotation.y = 0.28;
      wingsGroup.add(leftWing, rightWing);
      villainRoot.add(wingsGroup);

      // Level 5: Sovereign Floating Crown & Second Astral Ring
      const finalFormGroup = new THREE.Group();
      const astralRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(1.92, 0.025, 8, 64)), ringMat);
      astralRing.position.set(0, 1.9, -0.22);
      finalFormGroup.add(astralRing);
      const crown = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.18, 0)), eyeMat);
      crown.position.set(0, 3.12, 0.02);
      crown.scale.set(0.9, 1.5, 0.9);
      finalFormGroup.add(crown);
      villainRoot.add(finalFormGroup);

      // Floating Energy Particles (BufferGeometry Points)
      const particleCount = isSoftwareGl ? 60 : 120;
      const pPositions = new Float32Array(particleCount * 3);
      const pSpeeds = new Float32Array(particleCount);
      for (let i = 0; i < particleCount; i++) {
        const radius = 1.0 + Math.random() * 2.2;
        const theta = Math.random() * Math.PI * 2;
        pPositions[i * 3] = Math.cos(theta) * radius;
        pPositions[i * 3 + 1] = Math.random() * 3.8;
        pPositions[i * 3 + 2] = Math.sin(theta) * radius;
        pSpeeds[i] = 0.25 + Math.random() * 0.55;
      }
      const particleGeo = trackGeo(new THREE.BufferGeometry());
      particleGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
      const particleMat = trackMat(
        new THREE.PointsMaterial({
          color: palInit.eye,
          size: isSoftwareGl ? 0.06 : 0.055,
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      const particles = new THREE.Points(particleGeo, particleMat);
      scene.add(particles);

      // Resize observer
      const resizeObserver = new ResizeObserver(() => {
        if (disposed || !renderer || !container) return;
        const w = Math.max(160, container.clientWidth);
        const h = Math.max(160, container.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      });
      resizeObserver.observe(container);

      // IntersectionObserver to pause rendering when scrolled offscreen
      const io = new IntersectionObserver(
        (entries) => {
          isVisible = entries.some((e) => e.isIntersecting);
        },
        { threshold: 0.05 }
      );
      io.observe(container);

      // Animation loop
      const clock = new THREE.Clock();
      let readyFired = false;

      const scheduleNext = (cb: () => void) => {
        if (disposed) return;
        if (isSoftwareGl) {
          // Software WebGL pacing: never run synchronous tight loop
          softwareTimerId = window.setTimeout(() => {
            if (!disposed) rafId = window.requestAnimationFrame(cb);
          }, 90);
        } else {
          rafId = window.requestAnimationFrame(cb);
        }
      };

      const renderFrame = () => {
        if (disposed || !renderer) return;
        if (!isVisible || contextLost || document.hidden) {
          scheduleNext(renderFrame);
          return;
        }

        const dt = Math.min(clock.getDelta(), 0.05);
        const t = clock.elapsedTime;
        const lvl = levelRef.current;
        const pal = ACCENT_PALETTE[accentRef.current];

        // Sync palette smoothly
        trimMat.color.setHex(pal.primary);
        trimMat.emissive.setHex(pal.primary);
        eyeMat.emissive.setHex(pal.eye);
        wingMat.color.setHex(pal.primary);
        wingMat.emissive.setHex(pal.secondary);
        ringMat.color.setHex(pal.eye);
        ringMat.emissive.setHex(pal.primary);
        particleMat.color.setHex(pal.eye);
        rimLight.color.setHex(pal.rim);
        underGlow.color.setHex(pal.primary);
        coreLight.color.setHex(pal.eye);
        shockMat.color.setHex(pal.eye);

        // Decay burst & level-up flash
        burstRef.current = Math.max(0, burstRef.current - dt * 1.15);
        levelUpFlashRef.current = Math.max(0, levelUpFlashRef.current - dt * 0.65);
        const burst = burstRef.current;

        // Level-driven character evolution
        const scaleBase = 0.94 + (lvl - 1) * 0.055;
        const pulse = Math.sin(t * (1.8 + lvl * 0.28)) * 0.035;
        villainRoot.position.y = 0.25 + Math.sin(t * 1.5) * 0.09 + burst * 0.14;
        villainRoot.scale.setScalar(scaleBase + pulse + burst * 0.07);
        villainRoot.rotation.y = Math.sin(t * 0.42) * 0.14;

        // Horns evolve
        const hornScale = 0.72 + (lvl - 1) * 0.28;
        leftHorn.scale.set(1, hornScale, 1);
        rightHorn.scale.set(1, hornScale, 1);
        leftHorn.position.y = 0.3 + (lvl - 1) * 0.035;
        rightHorn.position.y = 0.3 + (lvl - 1) * 0.035;

        // Energy intensity grows with level & bursts
        trimMat.emissiveIntensity = 0.45 + lvl * 0.22 + burst * 1.8;
        eyeMat.emissiveIntensity = 1.6 + lvl * 0.35 + burst * 2.4;
        coreLight.intensity = 1.2 + lvl * 0.45 + burst * 4.5;
        underGlow.intensity = 1.4 + lvl * 0.35 + burst * 3.0;

        // Subtle animated parts
        coreCrystal.rotation.y = t * (0.9 + lvl * 0.25);
        coreBezel.rotation.z = -t * 0.45;
        headGroup.rotation.y = Math.sin(t * 0.7) * 0.12;
        headGroup.rotation.x = Math.sin(t * 1.1) * 0.04;
        leftArm.position.y = 1.38 + Math.sin(t * 1.8 + 1) * 0.06;
        rightArm.position.y = 1.38 + Math.sin(t * 1.8 + 2.2) * 0.06;

        // Level-gated visual upgrades
        spikeGroup.visible = lvl >= 2;
        haloGroup.visible = lvl >= 3;
        wingsGroup.visible = lvl >= 4;
        finalFormGroup.visible = lvl >= 5;

        if (haloGroup.visible) {
          haloGroup.rotation.z = t * (0.35 + burst * 1.4);
          haloGroup.rotation.x = 0.24 + Math.sin(t * 0.8) * 0.08;
        }
        if (wingsGroup.visible) {
          const flap = Math.sin(t * (1.8 + lvl * 0.25)) * 0.12;
          const wingScale = lvl >= 5 ? 1.16 : 0.96;
          leftWing.rotation.y = 0.28 + flap;
          rightWing.rotation.y = -0.28 - flap;
          wingsGroup.scale.setScalar(wingScale + burst * 0.12);
        }
        if (finalFormGroup.visible) {
          astralRing.rotation.z = -t * 0.52;
          astralRing.rotation.y = Math.sin(t * 0.5) * 0.32;
          crown.rotation.y = t * 1.4;
          crown.position.y = 3.1 + Math.sin(t * 2.4) * 0.08;
        }

        // Shockwave burst ring
        if (burst > 0.01) {
          const prog = 1 - burst;
          shockRing.visible = true;
          shockRing.scale.setScalar(0.8 + prog * 3.8);
          shockRing.position.y = 0.35 + prog * 1.8;
          shockMat.opacity = burst * (levelUpFlashRef.current > 0 ? 0.95 : 0.65);
        } else {
          shockRing.visible = false;
        }

        // Rising particle drift
        const posAttr = particleGeo.getAttribute('position') as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const speedBoost = 1 + lvl * 0.18 + burst * 2.2;
        for (let i = 0; i < particleCount; i++) {
          arr[i * 3 + 1] += pSpeeds[i] * dt * speedBoost;
          if (arr[i * 3 + 1] > 4.0) {
            arr[i * 3 + 1] = 0.15;
          }
        }
        posAttr.needsUpdate = true;
        particles.rotation.y = t * 0.12;
        particleMat.opacity = 0.42 + lvl * 0.08 + burst * 0.35;

        controls.update();
        renderer.render(scene, camera);

        if (!readyFired) {
          readyFired = true;
          onReady?.();
        }
        scheduleNext(renderFrame);
      };

      teardown = () => {
        window.cancelAnimationFrame(rafId);
        window.clearTimeout(softwareTimerId);
        resizeObserver.disconnect();
        io.disconnect();
        canvas.removeEventListener('webglcontextlost', handleContextLost);
        canvas.removeEventListener('webglcontextrestored', handleContextRestored);
        controls.dispose();
        controlsRef.current = null;
        cameraRef.current = null;
        geometries.forEach((g) => g.dispose());
        materials.forEach((m) => m.dispose());
        pmremTarget?.dispose();
        renderer?.dispose();
      };

      renderFrame();
    } catch {
      setWebglError(true);
      renderer?.dispose();
    }
    }, 15);

    return () => {
      disposed = true;
      window.clearTimeout(timeoutId);
      window.clearTimeout(softwareTimerId);
      teardown?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compact]);

  return (
    <div
      className={`relative w-full ${heightClass} rounded-2xl overflow-hidden border border-slate-800/80 bg-[#090c18] select-none`}
    >
      {webglError ? (
        makeFallbackSvg(level, accent)
      ) : (
        <div ref={containerRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
      )}

      {/* Minimal corner overlay — NO backdrop-blur over WebGL, NO animated dots */}
      {label && (
        <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-[#090c18]/85 border border-white/10 text-[11px] font-semibold text-slate-200 pointer-events-none">
          {label}
        </div>
      )}

      {!webglError && (
        <button
          type="button"
          onClick={handleResetView}
          title="Reset camera view"
          className="absolute bottom-3 right-3 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#090c18]/85 border border-white/15 text-[11px] font-medium text-slate-200 hover:bg-slate-900 transition-colors cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
          Reset
        </button>
      )}
    </div>
  );
}
