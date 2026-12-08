"use client";

// Disco 3D de fondo del juego: el mismo vinilo que los albumes de Farreo
// (components/AlbumDiscBackdrop.tsx) con la portada de la cancion, muy tenue
// para no distraer: gira despacio (una vuelta cada 16 tiempos) y apenas brilla.

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { getMediaUrl } from "@/lib/radioApi";
import type { RitmoDiscMotion } from "@/lib/ritmo/engine";

const RADIUS = 2.42;
const THICKNESS = 0.034;
const HALF = THICKNESS / 2;
const HOLE = 0.145;
// Giro lento y constante: acompaña sin llamar la atención.
const BEATS_PER_TURN = 16;
// Antes de conocer el BPM (pantalla de carga) gira despacio.
const FALLBACK_BPM = 100;

function fallbackTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const context = canvas.getContext("2d");
  if (context) {
    const gradient = context.createRadialGradient(256, 220, 20, 256, 256, 330);
    gradient.addColorStop(0, "#2ee87a");
    gradient.addColorStop(0.38, "#173c29");
    gradient.addColorStop(1, "#050706");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 512, 512);
    context.fillStyle = "rgba(255, 255, 255, 0.9)";
    context.font = "italic 900 230px sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText("F", 256, 260);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function holeMask() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = "#fff";
    context.fillRect(0, 0, 512, 512);
    context.fillStyle = "#000";
    context.beginPath();
    context.arc(256, 256, 16, 0, Math.PI * 2);
    context.fill();
  }
  return new THREE.CanvasTexture(canvas);
}

/** En la pista tactil el disco es algo mayor: es el origen de los carriles. */
const FLAT_SCALE = 1.25;

export default function RitmoDisc({
  artworkUrl,
  bpm,
  motion,
  className,
  onUnavailable,
  flat = false,
}: {
  artworkUrl?: string | null;
  bpm: number;
  /** Estado del motor en cada fotograma (null si aun no hay motor). */
  motion: () => RitmoDiscMotion | null;
  className?: string;
  /** Sin WebGL: el juego vuelve a su disco 2D. */
  onUnavailable?: () => void;
  /** Pista tactil en perspectiva: disco recto y tumbado en el plano de los carriles. */
  flat?: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const bpmRef = useRef(bpm);
  const motionRef = useRef(motion);
  const flatRef = useRef(flat);
  const unavailableRef = useRef(onUnavailable);
  const faceRef = useRef<{ material: THREE.MeshStandardMaterial; fallback: THREE.Texture; renderer: THREE.WebGLRenderer } | null>(null);
  const loadedRef = useRef<THREE.Texture | null>(null);

  useEffect(() => {
    bpmRef.current = bpm;
    motionRef.current = motion;
    flatRef.current = flat;
    unavailableRef.current = onUnavailable;
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
    } catch {
      unavailableRef.current?.();
      return;
    }
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.setAttribute("aria-hidden", "true");
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 40);
    // Visto desde arriba y delante: el vinilo queda tumbado bajo los carriles.
    camera.position.set(0, 6.4, 6.6);
    camera.lookAt(0, -0.6, 0);

    const pivot = new THREE.Group();
    pivot.rotation.z = -0.12;
    pivot.position.y = -0.55;
    scene.add(pivot);
    const spinning = new THREE.Group();
    pivot.add(spinning);

    const fallback = fallbackTexture();
    const mask = holeMask();
    const faceMaterial = new THREE.MeshStandardMaterial({
      map: fallback,
      alphaMap: mask,
      alphaTest: 0.5,
      // Solido como el vinilo de los albumes; la portada se oscurece un poco
      // para que las flechas sigan mandando.
      color: 0x9a9a9a,
      roughness: 0.58,
      metalness: 0.2,
    });
    faceRef.current = { material: faceMaterial, fallback, renderer };
    const edgeMaterial = new THREE.MeshStandardMaterial({
      color: 0x202523,
      roughness: 0.85,
      metalness: 0.15,
      side: THREE.DoubleSide,
    });
    const undersideMaterial = new THREE.MeshStandardMaterial({
      color: 0x090b0a,
      roughness: 0.36,
      metalness: 0.82,
      side: THREE.DoubleSide,
    });
    const holeRimMaterial = new THREE.MeshStandardMaterial({ color: 0x111412, roughness: 0.48, metalness: 0.45 });
    const ringMaterial = new THREE.MeshStandardMaterial({
      color: 0xc8d1cc,
      roughness: 0.7,
      metalness: 0.25,
      transparent: true,
      opacity: 0.22,
    });

    const geometries: THREE.BufferGeometry[] = [];
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, setup: (mesh: THREE.Mesh) => void) => {
      geometries.push(geometry);
      const mesh = new THREE.Mesh(geometry, material);
      setup(mesh);
      spinning.add(mesh);
    };
    add(new THREE.CircleGeometry(RADIUS, 96), faceMaterial, (mesh) => {
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = HALF + 0.001;
    });
    add(new THREE.RingGeometry(HOLE, RADIUS, 96, 1), undersideMaterial, (mesh) => {
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = -(HALF + 0.001);
    });
    add(new THREE.CylinderGeometry(RADIUS, RADIUS, THICKNESS, 96, 1, true), edgeMaterial, () => undefined);
    add(new THREE.CylinderGeometry(HOLE, HOLE, THICKNESS, 48, 1, true), edgeMaterial, () => undefined);
    add(new THREE.TorusGeometry(HOLE, 0.012, 8, 48), holeRimMaterial, (mesh) => {
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = HALF + 0.002;
    });
    for (const radius of [0.64, 1.12, 1.58, 1.97, 2.27]) {
      add(new THREE.TorusGeometry(radius, radius === 2.27 ? 0.026 : 0.012, 8, 96), ringMaterial, (mesh) => {
        mesh.rotation.x = Math.PI / 2;
        mesh.position.y = HALF + 0.003;
      });
    }

    scene.add(new THREE.HemisphereLight(0xffffff, 0x07110b, 0.75));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1);
    keyLight.position.set(-3.5, 6, 4.5);
    scene.add(keyLight);
    const tintLight = new THREE.PointLight(0x1ed760, 1.5, 15);
    tintLight.position.set(3.8, 1.8, 3.2);
    scene.add(tintLight);
    // Destello blanco al pulsar (solo pista tactil): esta escena solo tiene el
    // disco, asi que la luz no toca nada mas.
    const pressLight = new THREE.PointLight(0xffffff, 0, 9, 1.6);
    pressLight.position.set(0, 2.6, 1.2);
    scene.add(pressLight);
    const green = new THREE.Color(0x1ed760);
    const red = new THREE.Color(0xff4b4b);

    let lastSize = { width: 0, height: 0 };
    let baseScale = 1;
    let appliedFlat = false;
    const resize = () => {
      const { width, height } = host.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      if (Math.abs(width - lastSize.width) < 1 && Math.abs(height - lastSize.height) < 1) return;
      lastSize = { width, height };
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      // En pantallas estrechas el disco se encoge para seguir viendose entero.
      baseScale = Math.min(0.78, Math.max(0.5, camera.aspect * 0.45));
      pivot.scale.setScalar(baseScale * (appliedFlat ? FLAT_SCALE : 1));
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    let frame = 0;
    let last = 0;
    const render = (time: number) => {
      frame = requestAnimationFrame(render);
      if (document.hidden) {
        last = 0;
        return;
      }
      const dt = last ? Math.min(0.1, (time - last) / 1000) : 0;
      last = time;
      const state = motionRef.current() ?? { speed: 0.35, pulse: 0, low: false, press: 0 };
      const beatsPerSecond = (bpmRef.current || FALLBACK_BPM) / 60;
      spinning.rotation.y -= dt * state.speed * ((Math.PI * 2 * beatsPerSecond) / BEATS_PER_TURN);

      // Luz fija (sin latido); solo cambia a rojo con poca vida.
      tintLight.color.copy(state.low ? red : green);
      const press = flatRef.current ? state.press : 0;
      pressLight.intensity = press * press * 9;
      // Camara segun la vista: en la pista tactil, mas baja (mismo angulo rasante
      // que los carriles) y sin ladeo, centrado con la pista.
      const flatView = flatRef.current;
      if (flatView !== appliedFlat) {
        appliedFlat = flatView;
        if (flatView) camera.position.set(0, 3.1, 8.9);
        else camera.position.set(0, 6.4, 6.6);
        camera.lookAt(0, -0.6, 0);
        pivot.rotation.z = flatView ? 0 : -0.12;
        pivot.scale.setScalar(baseScale * (flatView ? FLAT_SCALE : 1));
      }
      renderer.render(scene, camera);
    };
    frame = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      geometries.forEach((geometry) => geometry.dispose());
      [faceMaterial, edgeMaterial, undersideMaterial, holeRimMaterial, ringMaterial].forEach((material) => material.dispose());
      fallback.dispose();
      mask.dispose();
      loadedRef.current?.dispose();
      loadedRef.current = null;
      faceRef.current = null;
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  // Portada de la cancion actual como cara del vinilo.
  useEffect(() => {
    const face = faceRef.current;
    if (!face) return;
    const url = artworkUrl ? getMediaUrl(artworkUrl) : "";
    if (!url) {
      face.material.map = face.fallback;
      face.material.needsUpdate = true;
      loadedRef.current?.dispose();
      loadedRef.current = null;
      return;
    }
    let cancelled = false;
    new THREE.TextureLoader().load(url, (texture) => {
      if (cancelled || faceRef.current !== face) {
        texture.dispose();
        return;
      }
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = Math.min(4, face.renderer.capabilities.getMaxAnisotropy());
      const previous = loadedRef.current;
      loadedRef.current = texture;
      face.material.map = texture;
      face.material.needsUpdate = true;
      previous?.dispose();
    });
    return () => {
      cancelled = true;
    };
  }, [artworkUrl]);

  return <div ref={hostRef} className={className} aria-hidden="true" />;
}
