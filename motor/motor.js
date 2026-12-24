// Lo que la web necesita de fuera, en un solo archivo (web/motor.js) y sin CDN: Three.js, el cargador de .glb y tres
// piezas de Mundos 2.0 (mundos/: cielo con nubes, mar con oleaje y resolución automática).
//   npm install && npm run construir
import * as base from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ponerCompatibilidad } from './compatibilidad.js';
import { CieloDinamico } from './mundos/cielo-dinamico.js';
import { MarOceanico, marOceanicoDisponible } from './mundos/mar-oceanico.js';
import { ResolucionDinamica } from './mundos/resolucion-dinamica.js';

ponerCompatibilidad(base);
window.THREE = Object.assign({}, base, { GLTFLoader });
window.MUNDOS = { CieloDinamico, MarOceanico, marOceanicoDisponible, ResolucionDinamica };
