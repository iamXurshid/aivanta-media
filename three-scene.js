import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

const orb = document.querySelector('#hero-orb');
if (orb) {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let renderer, scene, camera, core, halo, rings = [], raf = 0;
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };

  function mount() {
    if (!orb.querySelector('canvas[data-aivanta-scene]')) {
      const canvas = document.createElement('canvas');
      canvas.dataset.aivantaScene = 'true';
      canvas.setAttribute('aria-hidden', 'true');
      orb.appendChild(canvas);
    }
    const canvas = orb.querySelector('canvas[data-aivanta-scene]');
    if (!renderer) {
      try {
        renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
      } catch (error) {
        console.warn('AIVANTA 3D scene unavailable; CSS artwork remains visible.', error);
        return;
      }
      const smallScreen = window.matchMedia('(max-width: 760px)').matches;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, smallScreen ? 1.25 : 1.8));
      renderer.setClearColor(0x000000, 0);
      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
      camera.position.set(0, 0, 6.8);

      scene.add(new THREE.AmbientLight(0x9c83ff, 1.5));
      const violet = new THREE.PointLight(0x995cff, 34, 12);
      violet.position.set(2.5, 2.2, 3);
      scene.add(violet);
      const cyan = new THREE.PointLight(0x50ddff, 22, 10);
      cyan.position.set(-2.2, -1.5, 2);
      scene.add(cyan);

      const group = new THREE.Group();
      scene.add(group);

      core = new THREE.Mesh(
        new THREE.IcosahedronGeometry(1.18, 4),
        new THREE.MeshPhysicalMaterial({
          color: 0x8c63df, metalness: 0.72, roughness: 0.22,
          transmission: 0.12, thickness: 0.8, clearcoat: 1,
          emissive: 0x241044, emissiveIntensity: 0.8,
          wireframe: false
        })
      );
      group.add(core);

      const inner = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.82, 2),
        new THREE.MeshBasicMaterial({ color: 0xbca3ff, wireframe: true, transparent: true, opacity: 0.24 })
      );
      group.add(inner);

      const haloGeo = new THREE.SphereGeometry(1.32, 48, 48);
      halo = new THREE.Mesh(haloGeo, new THREE.MeshBasicMaterial({
        color: 0x8b5cf6, transparent: true, opacity: 0.055, side: THREE.BackSide
      }));
      group.add(halo);

      const ringMaterial = new THREE.MeshBasicMaterial({ color: 0x8f71ff, transparent: true, opacity: 0.72 });
      [
        [1.72, 0.035, [1.05, 0.12, 0.35]],
        [1.95, 0.018, [0.35, 1.15, -0.25]],
        [1.48, 0.012, [0.55, -0.82, 0.6]]
      ].forEach(([radius, tube, rotation], index) => {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 8, 180), ringMaterial.clone());
        ring.rotation.set(...rotation);
        ring.userData.speed = index % 2 ? -0.0025 : 0.0018;
        group.add(ring);
        rings.push(ring);
      });

      const starGeometry = new THREE.BufferGeometry();
      const positions = [];
      for (let i = 0; i < 420; i++) {
        const r = 2.05 + Math.random() * 1.15;
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        positions.push(
          r * Math.sin(phi) * Math.cos(theta),
          r * Math.sin(phi) * Math.sin(theta),
          r * Math.cos(phi)
        );
      }
      starGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      const stars = new THREE.Points(starGeometry, new THREE.PointsMaterial({
        color: 0xb9a3ff, size: 0.018, transparent: true, opacity: 0.8, sizeAttenuation: true
      }));
      group.add(stars);
      group.userData.stars = stars;
      orb.classList.add('aivanta-3d-ready');
    }

    const width = Math.max(1, orb.clientWidth);
    const height = Math.max(1, orb.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    draw();
  }

  function draw() {
    if (!renderer || !scene) return;
    pointer.x += (pointer.tx - pointer.x) * 0.035;
    pointer.y += (pointer.ty - pointer.y) * 0.035;
    const scroll = Number(getComputedStyle(document.documentElement).getPropertyValue('--cinema-progress')) || 0;
    const phase = scroll * Math.PI * 2;
    core.parent.rotation.y = pointer.x * 0.22 + phase * 0.22;
    core.parent.rotation.x = pointer.y * 0.16 + Math.sin(phase) * 0.08;
    core.parent.rotation.z = Math.sin(phase * 0.5) * 0.07;
    core.rotation.y += reducedMotion ? 0 : 0.002 + scroll * 0.0015;
    core.rotation.x += reducedMotion ? 0 : 0.001;
    core.scale.setScalar(1 + Math.sin(phase) * 0.055);
    core.material.color.setHSL(0.73 - scroll * 0.12, 0.62 + scroll * 0.12, 0.62);
    halo.scale.setScalar(1 + (reducedMotion ? 0 : Math.sin(performance.now() * 0.0007) * 0.025) + scroll * 0.12);
    rings.forEach((ring, index) => {
      if (!reducedMotion) ring.rotation.z += ring.userData.speed * (1 + scroll * (index + 1) * 0.65);
      ring.material.opacity = 0.72 - scroll * 0.2 + index * 0.025;
    });
    renderer.render(scene, camera);
    if (!reducedMotion) raf = requestAnimationFrame(draw);
  }

  orb.addEventListener('pointermove', event => {
    const rect = orb.getBoundingClientRect();
    pointer.tx = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
    pointer.ty = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
  });
  orb.addEventListener('pointerleave', () => { pointer.tx = 0; pointer.ty = 0; });

  const observer = new MutationObserver(() => {
    if (!orb.querySelector('canvas[data-aivanta-scene]')) mount();
  });
  observer.observe(orb, { childList: true });
  mount();
  new ResizeObserver(() => mount()).observe(orb);
  let onScreen = true;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && raf) { cancelAnimationFrame(raf); raf = 0; }
    else if (!document.hidden && !reducedMotion && onScreen) draw();
  });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      onScreen = entries[0].isIntersecting;
      if (!onScreen && raf) { cancelAnimationFrame(raf); raf = 0; }
      else if (onScreen && !document.hidden && !reducedMotion && renderer) draw();
    }, { threshold: 0.01 }).observe(orb);
  }
}
