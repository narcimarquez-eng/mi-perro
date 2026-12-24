// El juego se escribió con Three.js 0.147. Esto deja las versiones nuevas con las mismas luces, los mismos colores y el
// mismo descarte de piezas, para que ningún rincón cambie de aspecto sin querer.
function cambiar(trozos, nombre, de, a) {
  if (!trozos[nombre].includes(de)) throw new Error(`Three.js ha cambiado: no encuentro «${de}» en ${nombre}`);
  trozos[nombre] = trozos[nombre].replace(de, a);
}

export function ponerCompatibilidad(THREE) {
  // Colores: el código ya los pasa a lineal a mano donde hace falta
  THREE.ColorManagement.enabled = false;

  // Luces: antes la intensidad iba multiplicada por PI y las bombillas se apagaban poco a poco hasta su alcance
  const T = THREE.ShaderChunk, L = 'lights_pars_begin';
  cambiar(T, L, 'vec3 irradiance = ambientLightColor;', 'vec3 irradiance = ambientLightColor * PI;');
  cambiar(T, L, 'light.color = directionalLight.color;', 'light.color = directionalLight.color * PI;');
  cambiar(T, L, 'light.color = pointLight.color;', 'light.color = pointLight.color * PI;');
  cambiar(T, L, 'light.color = spotLight.color * spotAttenuation;', 'light.color = spotLight.color * spotAttenuation * PI;');
  cambiar(T, L, 'vec3 irradiance = mix( hemiLight.groundColor, hemiLight.skyColor, hemiDiffuseWeight );',
    'vec3 irradiance = mix( hemiLight.groundColor, hemiLight.skyColor, hemiDiffuseWeight ) * PI;');
  T[L] = T[L].replace(/(float getDistanceAttenuation\([^)]*\) \{)[\s\S]*?return distanceFalloff;/, `$1
	if ( cutoffDistance > 0.0 && decayExponent > 0.0 ) return pow( saturate( 1.0 - lightDistance / cutoffDistance ), decayExponent );
	return 1.0;`);
  if (T[L].includes('distanceFalloff')) throw new Error('Three.js ha cambiado: getDistanceAttenuation');

  // Descarte por cámara: antes los grupos de copias se dibujaban siempre y los personajes usaban la esfera de su
  // geometría. Las versiones nuevas guardan una esfera la primera vez y, si luego se mueven, desaparecen
  const esfera = new THREE.Sphere();
  THREE.Frustum.prototype.intersectsObject = function (o) {
    if (o.isInstancedMesh) return true;
    const g = o.geometry;
    if (g.boundingSphere === null) g.computeBoundingSphere();
    return this.intersectsSphere(esfera.copy(g.boundingSphere).applyMatrix4(o.matrixWorld));
  };
  // Lo mismo con las cajas: al entrar en cada zona, el juego decide por ellas qué esconder
  const caja = new THREE.Box3(), medir = THREE.Box3.prototype.expandByObject;
  THREE.Box3.prototype.expandByObject = function (o, exacta) {
    if (exacta) return medir.call(this, o, exacta);
    o.updateWorldMatrix(false, false);
    const g = o.geometry;
    if (g) {
      if (g.boundingBox === null) g.computeBoundingBox();
      this.union(caja.copy(g.boundingBox).applyMatrix4(o.matrixWorld));
    }
    for (const h of o.children) this.expandByObject(h);
    return this;
  };
  for (const C of [THREE.InstancedMesh, THREE.SkinnedMesh]) {
    const tocar = C.prototype.raycast;
    C.prototype.raycast = function (rayo, golpes) { this.boundingSphere = null; tocar.call(this, rayo, golpes); };
  }
}
