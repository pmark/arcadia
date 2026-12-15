// The moving 3D background, drawn by Three.js behind the game.
// Turn it off with FANCY_BACKGROUND = false in game-settings.js.
import * as THREE from "three";
import { SKY_TOP, SKY_BOTTOM, BACKGROUND_STYLE } from "./game-settings.js";

export function startBackground(holder) {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "low-power" });
  // A low resolution is plenty for a soft background, and saves the battery.
  renderer.setPixelRatio(1);
  holder.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = skyTexture();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.z = 10;

  const bubbles = BACKGROUND_STYLE === "bubbles";
  const count = bubbles ? 60 : 400;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 40;
    positions[i * 3 + 1] = (Math.random() - 0.5) * 30;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 20;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const points = new THREE.Points(
    geometry,
    new THREE.PointsMaterial({ color: 0xffffff, size: bubbles ? 0.8 : 0.12, transparent: true, opacity: bubbles ? 0.35 : 0.9 })
  );
  scene.add(points);

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = holder;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(holder);
  resize();

  // About 30 frames a second is enough for a background. The loop stops on its own when the tab is hidden.
  let last = 0;
  renderer.setAnimationLoop((time) => {
    if (time - last < 33) return;
    last = time;
    points.rotation.y = time * 0.00003;
    const p = geometry.attributes.position;
    for (let i = 0; i < count; i++) {
      let y = p.getY(i) + (bubbles ? 0.03 : -0.01);
      if (y > 15) y = -15;
      if (y < -15) y = 15;
      p.setY(i, y);
    }
    p.needsUpdate = true;
    renderer.render(scene, camera);
  });
}

function skyTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 2;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, 0, 256);
  gradient.addColorStop(0, SKY_TOP);
  gradient.addColorStop(1, SKY_BOTTOM);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 2, 256);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
