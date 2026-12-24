// Mar oceánico: oleaje FFT de Ultra Water (MIT, copia local en js/vendor/ultrawater/) para el agua general del escenario.
//   - OceanSim (sin cambios): 4 cascadas de olas de 600 / 85 / 12 / 2,1 m, espectro JONSWAP según el viento, espuma por el jacobiano
//   - malla polar centrada en la cámara (adaptada de OceanSurface.js): anillos que crecen con la distancia, desplazamiento
//     filtrado por la separación de vértices (textureLod), así no «nada» al mover la cámara
//   - material: el MeshStandardMaterial del motor (niebla, sombras, CSM, reflejo del cielo) con normales y rugosidad por
//     píxel sacadas de las pendientes de las 4 cascadas, color por hondura y espuma en crestas y orilla
//   - las olas se amansan en lo somero (mapa de hondura sacado del terreno) y nunca bajan del fondo
// La física (nadar, flotar, barcos) sigue con el nivel plano del agua: las olas son solo visuales.
import * as THREE from 'three';
import { OceanSim, defaultOceanParams, N } from './vendor/ultrawater/water/OceanSim.js';


// ¿Puede este renderer simular el oleaje? (WebGL2 y render a texturas de coma flotante)
export function marOceanicoDisponible(renderer) {
  try {
    if (!renderer || !renderer.capabilities || !renderer.capabilities.isWebGL2) return false;
    return !!(renderer.extensions && renderer.extensions.has('EXT_color_buffer_float'));
  } catch (e) { return false; }
}

// Malla polar: centro + anillos de radio geométrico (celdas casi cuadradas), y una falda lejana hasta el horizonte
const INTERIOR = 1, EXTERIOR = 3000, FALDA = 40000;
function mallaPolar(angular) {
  const q = 1 + (2 * Math.PI) / angular, radios = [];
  for (let r = INTERIOR / 16; r < INTERIOR * 0.99; r *= 1.12) radios.push(r);
  for (let r = INTERIOR; r < EXTERIOR; r *= q) radios.push(r);
  radios.push(FALDA);
  const v = new Float32Array((1 + radios.length * angular) * 3);
  let k = 3;
  for (const r of radios) for (let a = 0; a < angular; a++) {
    const t = (a / angular) * Math.PI * 2;
    v[k++] = Math.cos(t) * r; v[k++] = 0; v[k++] = Math.sin(t) * r;
  }
  const idx = [];
  for (let a = 0; a < angular; a++) idx.push(0, 1 + ((a + 1) % angular), 1 + a);
  for (let anillo = 0; anillo < radios.length - 1; anillo++) {
    const i0 = 1 + anillo * angular, i1 = i0 + angular;
    for (let a = 0; a < angular; a++) {
      const b = (a + 1) % angular;
      idx.push(i0 + a, i0 + b, i1 + a, i0 + b, i1 + b, i1 + a);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(v, 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), FALDA);
  return g;
}

// Hondura (nivel del agua − terreno) y amortiguado de las cascadas: el mar de fondo desaparece en lo somero, el picado aguanta
const GLSL_COMUN = /* glsl */`
uniform sampler2D uDisp0, uDisp1, uDisp2;
uniform sampler2D uSlope0, uSlope1, uSlope2, uSlope3;
uniform vec4 uLongitudes;
uniform sampler2D uFondo;
uniform vec4 uFondoRect;   // x0, z0, tamaño, (res-1)/res
uniform vec2 uFondoFuera;  // hondura fuera del terreno, metros de transición
uniform vec2 uAmortigua;   // hondura a la que el mar de fondo existe entero, fuerza del picado en lo somero
float honduraEn(vec2 xz) {
  vec2 uv = (xz - uFondoRect.xy) / uFondoRect.z;
  vec2 uvt = uv * uFondoRect.w + 0.5 * (1.0 - uFondoRect.w);
  float h = texture(uFondo, clamp(uvt, 0.0, 1.0)).r;
  vec2 fuera = max(max(-uv, uv - 1.0), 0.0) * uFondoRect.z;
  float d = max(fuera.x, fuera.y);
  return d > 0.0 ? mix(h, max(h, uFondoFuera.x), smoothstep(0.0, uFondoFuera.y, d)) : h;
}
vec3 amortiguado(float prof) {
  float fondo = smoothstep(1.5, uAmortigua.x, prof);
  float picado = smoothstep(-0.3, 1.5, prof) * mix(uAmortigua.y, 1.0, smoothstep(0.0, 8.0, prof));
  return vec3(fondo, picado, picado);
}
`;

const VERT_CABECERA = GLSL_COMUN + /* glsl */`
uniform vec2 uMalla;       // escala de la malla (con la altura de la cámara), paso angular
varying vec2 vXZ;
varying float vProfO;
varying float vAlturaO;
`;
const VERT_POSICION = /* glsl */`
  vec2 localO = position.xz;
  float rO = length(localO);
  float escO = rO > ${(EXTERIOR * 2).toFixed(1)} ? 1.0 : uMalla.x;
  vec2 xzO = cameraPosition.xz + localO * escO;
  float celdaO = max(rO, ${INTERIOR.toFixed(1)}) * uMalla.y * escO;
  float profO = honduraEn(xzO);
  vec3 amO = amortiguado(profO);
  vec3 lodO = log2(celdaO * ${N.toFixed(1)} / uLongitudes.xyz) + 1.0;
  vec3 dO = textureLod(uDisp0, xzO / uLongitudes.x, max(lodO.x, 0.0)).xyz * amO.x
          + textureLod(uDisp1, xzO / uLongitudes.y, max(lodO.y, 0.0)).xyz * amO.y
          + textureLod(uDisp2, xzO / uLongitudes.z, max(lodO.z, 0.0)).xyz * amO.z;
  vec3 transformed = vec3(xzO.x + dO.x, dO.y, xzO.y + dO.z);
  // el agua no baja del fondo: un seno sobre una barra solo adelgaza la lámina
  transformed.y = max(transformed.y, min(-profO + 0.04, 0.0));
  vXZ = xzO; vProfO = profO; vAlturaO = dO.y;
`;

const FRAG_CABECERA = GLSL_COMUN + /* glsl */`
uniform vec3 uSomero, uHondo, uDirSol, uColorSol;
uniform float uTiempoMar;
uniform vec4 uEspuma;      // umbral del jacobiano, escala, brillo, ancho de la espuma de orilla (m)
varying vec2 vXZ;
varying float vProfO;
varying float vAlturaO;
float ruidoMar(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453), b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5453);
  float c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5453), d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
`;
// pendientes (y su varianza, de los mips) de las 4 cascadas, espuma y color por hondura
const FRAG_COLOR = /* glsl */`
  vec3 amF = amortiguado(vProfO);
  vec4 s0 = texture(uSlope0, vXZ / uLongitudes.x) * amF.x;
  vec4 s1 = texture(uSlope1, vXZ / uLongitudes.y) * amF.y;
  vec4 s2 = texture(uSlope2, vXZ / uLongitudes.z) * amF.z;
  vec4 s3 = texture(uSlope3, vXZ / uLongitudes.w) * amF.z;
  s0.zw *= amF.x; s1.zw *= amF.y; s2.zw *= amF.z; s3.zw *= amF.z;
  vec2 pendO = s0.xy + s1.xy + s2.xy + s3.xy;
  vec2 varO = max(s0.zw - s0.xy * s0.xy, 0.0) + max(s1.zw - s1.xy * s1.xy, 0.0)
            + max(s2.zw - s2.xy * s2.xy, 0.0) + max(s3.zw - s3.xy * s3.xy, 0.0);
  vec3 nMundoO = normalize(vec3(-pendO.x, 1.0, -pendO.y));
  float t0 = texture(uDisp0, vXZ / uLongitudes.x).w, t1 = texture(uDisp1, vXZ / uLongitudes.y).w, t2 = texture(uDisp2, vXZ / uLongitudes.z).w;
  float jacO = mix(1.0, t0, amF.x) + mix(1.0, t1, amF.y) + mix(1.0, t2, amF.z) - 2.0;
  float espumaO = clamp((uEspuma.x - jacO) * uEspuma.y, 0.0, 1.0);
  // espuma de orilla: una franja rota que respira con las olas
  float bandaO = 1.0 - smoothstep(0.0, uEspuma.w * (0.6 + 0.8 * ruidoMar(vXZ * 0.15 + 3.1)), vProfO);
  float hiloO = smoothstep(0.35, 0.75, ruidoMar(vXZ * 0.9 + vec2(uTiempoMar * 0.25, -uTiempoMar * 0.18)));
  float olaO = 0.55 + 0.45 * sin(uTiempoMar * 0.9 - vProfO * 3.0 + ruidoMar(vXZ * 0.05) * 6.0);
  espumaO = max(espumaO, bandaO * mix(0.35, 1.0, hiloO) * olaO * step(-0.2, vProfO));
  {
    float hO = max(vProfO, 0.0);
    diffuseColor.rgb = mix(uSomero, uHondo, smoothstep(0.0, 6.0, hO));
    diffuseColor.rgb *= mix(1.0, 0.6, smoothstep(6.0, 40.0, hO));
    diffuseColor.a = mix(0.5, 0.96, smoothstep(0.0, 3.0, hO));
    // las crestas, más claras (la luz atraviesa la ola)
    diffuseColor.rgb += uSomero * 0.35 * smoothstep(0.0, 1.5, vAlturaO) * amF.x;
    float textura = smoothstep(0.25, 0.7, ruidoMar(vXZ * 1.7 + pendO * 3.0));
    float cubre = espumaO * mix(0.55, 1.0, textura);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.95, 0.96) * uEspuma.z, cubre);
    diffuseColor.a = max(diffuseColor.a, cubre);
    diffuseColor.a *= smoothstep(-0.3, 0.02, vProfO);
  }
`;
const FRAG_RUGOSIDAD = /* glsl */`
  roughnessFactor = clamp(sqrt(roughnessFactor * roughnessFactor + (varO.x + varO.y) * 1.6), 0.02, 0.6);
  roughnessFactor = mix(roughnessFactor, 0.75, clamp(espumaO, 0.0, 1.0));
`;
const FRAG_NORMAL = /* glsl */`
  normal = normalize((viewMatrix * vec4(nMundoO, 0.0)).xyz);
  #ifdef DOUBLE_SIDED
    normal *= faceDirection;
  #endif
`;
const FRAG_DESTELLO = /* glsl */`
  {
    vec3 V = normalize(vViewPosition), L = normalize(mat3(viewMatrix) * uDirSol);
    float rs = max(dot(reflect(-L, normal), V), 0.0), arriba = step(0.0, uDirSol.y);
    float sinEspuma = 1.0 - clamp(espumaO, 0.0, 1.0);
    totalEmissiveRadiance += uColorSol * pow(rs, 600.0) * 4.0 * arriba * sinEspuma;
    float bajo = 1.0 - smoothstep(0.08, 0.45, uDirSol.y);
    float fres = pow(1.0 - max(dot(normal, V), 0.0), 3.0);
    totalEmissiveRadiance += uColorSol * vec3(1.0, 0.82, 0.6) * pow(rs, 8.0) * mix(0.2, 1.0, fres) * 0.5 * bajo * arriba * sinEspuma;
  }
`;

// Intensidad del mar a partir del viento del ambiente (0–1): calma 0 → 2 m/s, 0,35 → 8,3 m/s, 1 → 20 m/s
export function vientoMar(oceano, ambiente) {
  const o = oceano && typeof oceano === 'object' ? oceano : {};
  if (Number.isFinite(Number(o.viento))) return THREE.MathUtils.clamp(Number(o.viento), 0.5, 30);
  const v = ambiente && ambiente.viento != null ? Number(ambiente.viento) : 0.35;
  return 2 + THREE.MathUtils.clamp(Number.isFinite(v) ? v : 0.35, 0, 1) * 18;
}

export class MarOceanico {
  constructor(renderer, opts) {
    opts = opts || {};
    this.renderer = renderer;
    this.params = defaultOceanParams();
    this.params.fetchKm = 60;
    this.sim = new OceanSim(renderer, this.params);
    const lon = new THREE.Vector4(...this.sim.lengths);
    this.u = {
      uDisp0: { value: null }, uDisp1: { value: null }, uDisp2: { value: null },
      uSlope0: { value: null }, uSlope1: { value: null }, uSlope2: { value: null }, uSlope3: { value: null },
      uLongitudes: { value: lon },
      uFondo: { value: null },
      uFondoRect: { value: new THREE.Vector4(-100, -100, 200, 1) },
      uFondoFuera: { value: new THREE.Vector2(60, 250) },
      uAmortigua: { value: new THREE.Vector2(22, 0.55) },
      uMalla: { value: new THREE.Vector2(1, (2 * Math.PI) / 256) },
      uSomero: { value: new THREE.Color(opts.colorSomero || '#3f8f8a') },
      uHondo: { value: new THREE.Color(opts.colorHondo || '#0b2e3d') },
      uDirSol: { value: new THREE.Vector3(0.3, 0.8, 0.3) }, uColorSol: { value: new THREE.Color('#fff4e0') },
      uTiempoMar: opts.tiempo || { value: 0 },
      uEspuma: { value: new THREE.Vector4(0.05, 1.3, 1.0, 0.9) }
    };
    this._crearFondoVacio();
    const m = new THREE.MeshStandardMaterial({
      color: '#ffffff', roughness: 0.03, metalness: 0, transparent: true, depthWrite: false,
      side: THREE.DoubleSide, envMapIntensity: 0.32
    });
    const u = this.u;
    m.userData.u = u;
    m.userData.marOceanico = true;
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = VERT_CABECERA + sh.vertexShader
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);\n#ifdef USE_TANGENT\nvec3 objectTangent = vec3(1.0, 0.0, 0.0);\n#endif')
        .replace('#include <begin_vertex>', VERT_POSICION);
      sh.fragmentShader = FRAG_CABECERA + sh.fragmentShader
        .replace('#include <color_fragment>', '#include <color_fragment>\n' + FRAG_COLOR)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + FRAG_RUGOSIDAD)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FRAG_NORMAL)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + FRAG_DESTELLO);
    };
    m.customProgramCacheKey = () => 'mar-oceanico-v1';
    this.material = m;
    this.mallas = [mallaPolar(256), mallaPolar(128)];
    this.mesh = new THREE.Mesh(this.mallas[0], m);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.name = 'agua';
    this.mesh.renderOrder = 2;
    this.mesh.userData.marOceanico = this;
    this._viento = -1; this._dir = null;
  }

  _crearFondoVacio() {
    const t = new THREE.DataTexture(new Uint16Array([THREE.DataUtils.toHalfFloat(60)]), 1, 1, THREE.RedFormat, THREE.HalfFloatType);
    t.needsUpdate = true;
    this.u.uFondo.value = t;
  }

  // Mapa de hondura (nivel − terreno) a partir de la rejilla de alturas del escenario
  actualizarFondo(esc) {
    const t = esc.terreno, r = t.res, nivel = t.agua.nivel || 0, al = t.alturas;
    if (!al || !r) return;
    const datos = new Uint16Array(r * r);
    for (let k = 0; k < r * r; k++) datos[k] = THREE.DataUtils.toHalfFloat(THREE.MathUtils.clamp(nivel - al[k], -60, 200));
    const tex = new THREE.DataTexture(datos, r, r, THREE.RedFormat, THREE.HalfFloatType);
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    const viejo = this.u.uFondo.value;
    this.u.uFondo.value = tex;
    if (viejo) viejo.dispose();
    this.u.uFondoRect.value.set(-t.tam / 2, -t.tam / 2, t.tam, (r - 1) / r);
    // fuera del terreno, mar abierto (o tierra si el borde está seco: el borde manda hasta 250 m)
    this.u.uFondoFuera.value.set(60, Math.max(120, t.tam * 0.25));
    this._nivelFondo = nivel;
  }

  // oceano: true | { viento (m/s), direccion (grados, hacia donde sopla), picado (0–1,5), mar de fondo (0–1.5) }
  configurar(oceano, ambiente) {
    const o = oceano && typeof oceano === 'object' ? oceano : {};
    const p = this.params;
    const viento = vientoMar(o, ambiente);
    const dir = Number.isFinite(Number(o.direccion)) ? Number(o.direccion) : 20;
    const picado = Number.isFinite(Number(o.picado)) ? THREE.MathUtils.clamp(Number(o.picado), 0, 1.5) : 0.85;
    const fondo = Number.isFinite(Number(o.marDeFondo)) ? THREE.MathUtils.clamp(Number(o.marDeFondo), 0, 1.5) : 0.7;
    if (Math.abs(viento - this._viento) > 0.05 || dir !== this._dir || fondo !== this._fondo) {
      p.windSpeed = viento; p.windDirection = dir; p.swellDirection = dir - 35; p.swellScale = fondo;
      p.swellWindSpeed = Math.max(4, viento * 0.8);
      this.sim.dirty = true;
      this._viento = viento; this._dir = dir; this._fondo = fondo;
    }
    p.choppiness = picado;
  }

  setColores(somero, hondo) {
    if (somero) this.u.uSomero.value.set(somero);
    if (hondo) this.u.uHondo.value.set(hondo);
  }

  actualizar(dt, camara) {
    const r = this.renderer;
    const prev = r.getRenderTarget(), xr = r.xr && r.xr.enabled;
    if (r.xr) r.xr.enabled = false;
    this.sim.update(Math.min(dt, 0.1));
    r.setRenderTarget(prev);
    if (r.xr) r.xr.enabled = xr;
    const u = this.u, s = this.sim;
    u.uDisp0.value = s.displacement[0]; u.uDisp1.value = s.displacement[1]; u.uDisp2.value = s.displacement[2];
    u.uSlope0.value = s.slope[0]; u.uSlope1.value = s.slope[1]; u.uSlope2.value = s.slope[2]; u.uSlope3.value = s.slope[3];
    if (camara) {
      const alto = Math.abs(camara.position.y - this.mesh.position.y);
      u.uMalla.value.x = Math.max(1, alto / 2);
      // malla de media densidad con la cámara alta (con histéresis para no alternar en el umbral)
      const gruesa = +(alto > 60 * (this.mesh.geometry === this.mallas[1] ? 0.85 : 1.15));
      this.mesh.geometry = this.mallas[gruesa];
      u.uMalla.value.y = (2 * Math.PI) / (256 >> gruesa);
    }
  }

  dispose() {
    for (const g of this.mallas) g.dispose();
    this.material.dispose();
    if (this.u.uFondo.value) this.u.uFondo.value.dispose();
    const s = this.sim;
    s.h0RT.dispose(); s.ping.dispose(); s.pong.dispose();
    for (const par of s.out) for (const rt of par) rt.dispose();
    for (const m of [s.initMat, s.evolveMat, s.fftMat, s.assembleMat]) m.dispose();
  }
}

export default MarOceanico;
