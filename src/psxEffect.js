import * as THREE from 'three';

// ═══════════════════════════════════════════════════════════════════
// TWEAK — PSX STYLE. Every knob here is safe to tune.
// ═══════════════════════════════════════════════════════════════════
const PSX_RES_SCALE = 0.49;
const VERTEX_SNAP_PIXELS = 4.0;
const VERTEX_JITTER_PIXELS = 2.0;
const VERTEX_JITTER_SPEED = 0.55;
const COLOR_BITS = 5;
const DITHER = 0.5;
const FORCE_NEAREST_TEXTURES = true;

export function createPSXEffect(renderer, scene, camera) {
  let target;
  const makeTarget = (w, h) => new THREE.WebGLRenderTarget(
    Math.max(1, Math.floor(w * PSX_RES_SCALE)),
    Math.max(1, Math.floor(h * PSX_RES_SCALE)),
    {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
    },
  );
  const dpr = renderer.getPixelRatio();
  const startW = renderer.domElement.width / dpr;
  const startH = renderer.domElement.height / dpr;
  target = makeTarget(startW, startH);

  const uResolution = { value: new THREE.Vector2(target.width, target.height) };
  const uSnapPixels = { value: VERTEX_SNAP_PIXELS };
  const uJitterPixels = { value: VERTEX_JITTER_PIXELS };
  const uTime = { value: 0 };

  const postScene = new THREE.Scene();
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const postMat = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: target.texture },
      uColorSteps: { value: Math.max(1, Math.pow(2, COLOR_BITS) - 1) },
      uDither: { value: DITHER },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float uColorSteps;
      uniform float uDither;
      varying vec2 vUv;

      float bayer4(vec2 p) {
        int x = int(mod(p.x, 4.0));
        int y = int(mod(p.y, 4.0));
        int i = y * 4 + x;
        float m =
          i == 0  ? 0.0  : i == 1  ? 8.0  : i == 2  ? 2.0  : i == 3  ? 10.0 :
          i == 4  ? 12.0 : i == 5  ? 4.0  : i == 6  ? 14.0 : i == 7  ? 6.0  :
          i == 8  ? 3.0  : i == 9  ? 11.0 : i == 10 ? 1.0  : i == 11 ? 9.0  :
          i == 12 ? 15.0 : i == 13 ? 7.0  : i == 14 ? 13.0 :                 5.0;
        return (m / 16.0) - 0.5;
      }

      void main() {
        vec4 c = texture2D(tDiffuse, vUv);
        c.rgb = pow(max(c.rgb, vec3(0.0)), vec3(1.0 / 2.2));
        if (uColorSteps > 0.5) {
          float d = bayer4(gl_FragCoord.xy) * uDither / uColorSteps;
          c.rgb = clamp(c.rgb + d, 0.0, 1.0);
          c.rgb = floor(c.rgb * uColorSteps + 0.5) / uColorSteps;
        }
        gl_FragColor = c;
      }
    `,
  });
  const postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat);
  postScene.add(postQuad);

  function patchMaterial(mat) {
    if (!mat || mat.userData.psxPatchedVersion === 2) return;
    const previousOBC = mat.userData.psxPatchedVersion ? null : mat.onBeforeCompile;
    mat.userData.psxPatchedVersion = 2;
    mat.userData.psxPatched = true;
    mat.onBeforeCompile = (shader) => {
      if (previousOBC) previousOBC(shader);
      shader.uniforms.uSnapPixels = uSnapPixels;
      shader.uniforms.uJitterPixels = uJitterPixels;
      shader.uniforms.uResolution = uResolution;
      shader.uniforms.uTime = uTime;
      shader.vertexShader = 'uniform float uSnapPixels;\nuniform float uJitterPixels;\nuniform vec2 uResolution;\nuniform float uTime;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        `
        #include <project_vertex>
        if (uSnapPixels > 0.5) {
          vec2 ndc = gl_Position.xy / gl_Position.w;
          vec2 pixel = (ndc * 0.5 + 0.5) * uResolution;
          float slowTime = uTime * ${VERTEX_JITTER_SPEED.toFixed(3)};
          vec2 jitter = vec2(
            sin(slowTime * 1.7 + pixel.y * 0.011) + sin(slowTime * 0.43 + pixel.x * 0.004),
            cos(slowTime * 1.3 + pixel.x * 0.009) + sin(slowTime * 0.37 + pixel.y * 0.005)
          ) * uJitterPixels;
          pixel = floor((pixel + jitter) / uSnapPixels + 0.5) * uSnapPixels;
          ndc = (pixel / uResolution - 0.5) * 2.0;
          gl_Position.xy = ndc * gl_Position.w;
        }
        `,
      );
    };
    mat.needsUpdate = true;
  }

  function nearestifyTexture(tex) {
    if (!tex || !FORCE_NEAREST_TEXTURES) return;
    if (tex.userData.psxNearest) return;
    // Skip photo textures - they should remain smooth
    if (tex.userData.isPhotoTexture) return;
    tex.userData.psxNearest = true;
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    if (tex.image || tex.isCanvasTexture || tex.isVideoTexture) {
      tex.needsUpdate = true;
    }
  }

  const TEXTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap'];
  function processMesh(o) {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      patchMaterial(m);
      for (const k of TEXTURE_SLOTS) nearestifyTexture(m[k]);
    }
  }

  scene.traverse(processMesh);

  function rescan() {
    scene.traverse(processMesh);
  }

  const autoRescanInterval = 120;
  let frameCount = 0;

  function setSize(w, h) {
    target.dispose();
    target = makeTarget(w, h);
    postMat.uniforms.tDiffuse.value = target.texture;
    uResolution.value.set(target.width, target.height);
  }

  function render() {
    frameCount++;
    if (frameCount % autoRescanInterval === 0) rescan();
    uTime.value = performance.now() * 0.001;
    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(prevTarget);
    renderer.render(postScene, postCam);
  }

  return { render, setSize, rescan };
}
