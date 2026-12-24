// Resolución dinámica: baja la resolución de render cuando el equipo no llega a los FPS objetivo y la recupera cuando
// le sobra. Con efectos de imagen el coste va casi en proporción a los píxeles, y una tableta de 3200 × 2136 tiene
// tres veces más que un móvil normal.
//
// La usa Escena3D si se crea (o se le pone después) `o.resolucionDinamica = { objetivo: 60, minima: 0.9 }`; `minima` es
// el pixelRatio más bajo admitido. Sin esa opción no hace nada. Esta clase solo decide: no toca Three.js ni el DOM.
//
//  · Baja en proporción a lo que falta. Si bajar no da más FPS, lo que frena no son los píxeles (es el procesador, o
//    el navegador limita los fotogramas): deshace el cambio y no lo intenta otra vez en un minuto.
//  · Sube enseguida si sobran FPS de verdad (pantallas de 90-144 Hz). En una de 60 Hz no se puede saber cuánto sobra:
//    prueba un paso y, si no aguanta, vuelve y espera el doble antes de la siguiente prueba.
const PASO = 0.05;            // los cambios van por escalones: cada uno obliga a rehacer los búferes
const VENTANA = 1200;         // ms de medida para decidir
const REPOSO = 500;           // ms que se ignoran tras un cambio
const TIRON = 250;            // un fotograma más largo es una carga o una pestaña oculta, no el ritmo normal
const BLOQUEO = 60000;
const SUBIR_CADA = 10000, SUBIR_MAX = 160000;

const escalon = v => Math.round(v / PASO) * PASO;

export class ResolucionDinamica {
  constructor(opciones) {
    this.configurar(opciones, 1);
  }

  // base: pixelRatio de la calidad elegida (factor 1)
  configurar(opciones, base) {
    const o = Object.assign({ objetivo: 60, minima: 0.9 }, opciones || {});
    this.objetivo = o.objetivo;
    this.minimo = Math.min(1, Math.max(0.3, Math.ceil(o.minima / Math.max(0.1, base) / PASO - 1e-6) * PASO));
    this.factor = 1;
    this.fps = 0;
    this._t = null; this._muestras = []; this._suma = 0;
    this._reposoHasta = null; this._reposo = 3000; // al empezar aún se compilan materiales
    this._ultimo = null;       // último cambio: { sentido, desde, fps }
    this._tCambio = 0;
    this._bloqueadoHasta = 0;
    this._subirCada = SUBIR_CADA;
  }

  _vaciar() { this._muestras.length = 0; this._suma = 0; }

  _poner(factor, sentido, ahora) {
    const f = Math.min(1, Math.max(this.minimo, factor));
    if (Math.abs(f - this.factor) < 1e-6) return false;
    this._ultimo = { sentido, desde: this.factor, fps: this.fps };
    this.factor = f;
    this._tCambio = ahora;
    this._reposoHasta = ahora + REPOSO;
    return true;
  }

  // Una llamada por fotograma con el reloj en ms. Devuelve true si `factor` ha cambiado.
  fotograma(ahora) {
    const dt = this._t === null ? 0 : ahora - this._t;
    this._t = ahora;
    if (this._reposoHasta === null) { this._reposoHasta = ahora + this._reposo; this._tCambio = ahora; }
    if (dt <= 0 || ahora < this._reposoHasta) { this._vaciar(); return false; }
    if (dt > TIRON) { this._vaciar(); return false; }
    this._muestras.push(dt); this._suma += dt;
    if (this._suma < VENTANA || this._muestras.length < 12) return false;

    // media sin el 10 % de fotogramas más lentos (tirones sueltos)
    const orden = this._muestras.slice().sort((a, b) => a - b), n = Math.ceil(orden.length * 0.9);
    let s = 0; for (let i = 0; i < n; i++) s += orden[i];
    this.fps = 1000 * n / s;
    this._vaciar();
    return this._decidir(ahora);
  }

  _decidir(ahora) {
    const u = this._ultimo; this._ultimo = null;
    const corto = this.fps < this.objetivo * 0.88;
    if (u && u.sentido === 'baja' && corto && this.fps < u.fps * 1.05) {
      this._bloqueadoHasta = ahora + BLOQUEO;
      const r = this._poner(u.desde, 'deshace', ahora);
      return r;
    }
    if (corto) {
      if (u && u.sentido === 'prueba') { // no aguanta el escalón de más
        this._subirCada = Math.min(SUBIR_MAX, this._subirCada * 2);
        return this._poner(u.desde, 'vuelve', ahora);
      }
      if (ahora < this._bloqueadoHasta) return false;
      const k = Math.max(0.7, Math.min(0.95, Math.sqrt(this.fps / this.objetivo)));
      return this._poner(Math.min(escalon(this.factor - PASO), escalon(this.factor * k)), 'baja', ahora);
    }
    if (this.factor < 1) {
      if (this.fps > this.objetivo * 1.25) return this._poner(Math.max(escalon(this.factor + PASO), escalon(this.factor * Math.min(1.2, Math.sqrt(this.fps / (this.objetivo * 1.15))))), 'sube', ahora);
      if (this.fps > this.objetivo * 0.95 && ahora - this._tCambio > this._subirCada) return this._poner(escalon(this.factor + PASO), 'prueba', ahora);
    }
    return false;
  }
}
