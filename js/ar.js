/* Realidad aumentada sobre WebXR.

   Flujo en obra: se abre la cámara, se busca una superficie (el suelo),
   aparece una retícula, y al tocar la pantalla el modelo queda anclado ahí.
   A partir de ese momento tocar la pantalla selecciona elementos, igual
   que en la vista 3D normal.

   Requiere un navegador con WebXR e 'immersive-ar' (Chrome sobre Android
   con ARCore). El WebView de un APK hecho con Capacitor normalmente NO lo
   expone: para eso está la ruta TWA descrita en apk/LEEME-APK.md. */

import * as THREE from 'three';

const UA = navigator.userAgent || '';

/* Samsung Internet (también cuando hace de motor de la app de Play, si es
   el navegador predeterminado del teléfono) y los WebView dicen que tienen
   'immersive-ar' pero la sesión no arranca: piden la cámara y no pasa nada.
   Sólo Chrome lo hace bien. */
export function navegadorSinAR() {
  return /Android/.test(UA) && (!/Chrome\/\d+/.test(UA) || /SamsungBrowser|EdgA|OPR|YaBrowser|; wv\)/.test(UA));
}

/* Abrir esta misma página en Chrome (Android). */
export function enlaceChrome() {
  return `intent://${location.host}${location.pathname}${location.search}#Intent;scheme=https;package=com.android.chrome;end`;
}

/* El motivo de un fallo, en palabras de obra. */
export function explicarError(e) {
  const nombre = (e && e.name) || '';
  const texto = (e && e.message) || String(e || '');
  if (nombre === 'NotAllowedError' || /permission|denied|gesture|activation/i.test(texto)) {
    return 'El teléfono no dejó usar la cámara. Si acabas de darle permiso, vuelve a pulsar «Ver en obra». Si no, actívalo en Ajustes → Aplicaciones → Chrome → Permisos → Cámara.';
  }
  if (nombre === 'NotSupportedError' || /not supported|unsupported|ARCore|hit-test/i.test(texto)) {
    return 'Este teléfono no puede abrir la realidad aumentada. Comprueba que tienes instalado «Servicios de Google Play para RA» (ARCore) en Play Store y usa Chrome.';
  }
  if (nombre === 'SinImagen') return texto;
  return `No se pudo abrir la realidad aumentada (${nombre || 'error'}: ${texto}). Prueba en Chrome con «Servicios de Google Play para RA» instalado.`;
}

/* Alineación por dos puntos. a y b son dos puntos del modelo (en
   coordenadas del modelo, sin colocar); a2 y b2, los mismos puntos tocados
   en obra (en el espacio de la cámara). Devuelve el giro sobre la vertical
   y el desplazamiento que llevan a, b sobre a2, b2 a escala 1:1, y la
   diferencia entre la separación en planta del modelo y la medida en obra
   (la comprobación de que se marcó bien). Objetos {x, y, z}. */
export function calcularAlineacion(a, b, a2, b2) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const dx2 = b2.x - a2.x, dz2 = b2.z - a2.z;
  const largoModelo = Math.hypot(dx, dz);
  const largoObra = Math.hypot(dx2, dz2);
  if (largoModelo < 0.05 || largoObra < 0.05) return null;
  const giro = Math.atan2(dx2, dz2) - Math.atan2(dx, dz);
  const c = Math.cos(giro), s = Math.sin(giro);
  // Punto medio de cada pareja: reparte el error entre los dos puntos.
  const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 };
  const m2 = { x: (a2.x + b2.x) / 2, y: (a2.y + b2.y) / 2, z: (a2.z + b2.z) / 2 };
  // Giro sobre Y como en three.js: x' = x·cos + z·sin; z' = −x·sin + z·cos.
  const mx = m.x * c + m.z * s;
  const mz = -m.x * s + m.z * c;
  return {
    giro,
    posicion: { x: m2.x - mx, y: m2.y - m.y, z: m2.z - mz },
    largoModelo,
    largoObra,
    diferencia: Math.abs(largoObra - largoModelo)
  };
}

export async function arDisponible() {
  if (!navigator.xr || !navigator.xr.isSessionSupported) return false;
  try {
    return await navigator.xr.isSessionSupported('immersive-ar');
  } catch (e) {
    return false;
  }
}

export class RealidadAumentada {
  constructor(visor, elementos) {
    this.visor = visor;
    this.capa = elementos.capa;
    this.mensaje = elementos.mensaje;
    this.ficha = elementos.ficha;
    this.alSeleccionar = elementos.alSeleccionar || (() => {});

    this.sesion = null;
    this.fuenteHit = null;
    this.colocado = false;
    this.escala = 1;
    this.fino = false;
    this.alinear = null;        // {referencias, tocados: [Vector3], marcas: [Mesh]}

    this.reticula = new THREE.Mesh(
      new THREE.RingGeometry(0.09, 0.11, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x62a0e8, side: THREE.DoubleSide })
    );
    this.reticula.matrixAutoUpdate = false;
    this.reticula.visible = false;
    this.visor.escena.add(this.reticula);

    // Un toque sobre los botones del panel no debe colocar el modelo.
    this.capa.addEventListener('beforexrselect', (ev) => {
      if (ev.target.closest && ev.target.closest('button, .ar-ficha')) {
        ev.preventDefault();
      }
    });
  }

  async iniciar() {
    // Una sesión que quedó a medias (falló al arrancar) no debe bloquear el botón.
    if (this.sesion) {
      if (this.arrancada) return;
      await this.sesion.end().catch(() => {});
      this.sesion = null;
    }
    this.arrancada = false;
    const sesion = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['dom-overlay', 'local-floor', 'light-estimation'],
      domOverlay: { root: this.capa }
    });
    this.sesion = sesion;
    try {
      this.visor.render.xr.setReferenceSpaceType('local');
      await this.visor.render.xr.setSession(sesion);
      const espacioVisor = await sesion.requestReferenceSpace('viewer');
      this.fuenteHit = await sesion.requestHitTestSource({ space: espacioVisor });
    } catch (e) {
      await sesion.end().catch(() => {});
      this.sesion = null;
      this.fuenteHit = null;
      throw e;
    }
    this.arrancada = true;
    this.marcos = 0;
    this.vigilar();

    this.colocado = false;
    this.visor.modoAR(true);
    this.visor.ancla.visible = false;
    this.capa.hidden = false;
    this.decir('Apunta al suelo y mueve el teléfono despacio.');

    this.alTocar = (ev) => this.tocar(ev);
    sesion.addEventListener('select', this.alTocar);
    sesion.addEventListener('end', () => this.limpiar());

    this.visor.alDibujar = (t, marco) => this.marco(marco);
  }

  terminar() {
    if (this.sesion) this.sesion.end().catch(() => {});
  }

  /* Si la cámara no da imagen, se cierra con un motivo en vez de dejar la
     pantalla quieta; si da imagen pero no encuentra suelo, se dan pistas. */
  vigilar() {
    clearTimeout(this.relojSinImagen);
    clearTimeout(this.relojSinSuelo);
    this.relojSinImagen = setTimeout(() => {
      if (this.sesion && !this.marcos) {
        const e = new Error('La cámara no dio imagen. Cierra otras apps que usen la cámara, comprueba que «Servicios de Google Play para RA» está al día y vuelve a intentarlo.');
        e.name = 'SinImagen';
        this.fallo = e;
        this.terminar();
      }
    }, 8000);
    this.relojSinSuelo = setTimeout(() => {
      if (this.sesion && !this.colocado && !this.reticula.visible) {
        this.decir('No encuentro el suelo. Busca buena luz y un piso con textura (no brillante ni liso), y mueve el teléfono despacio de lado a lado.');
      }
    }, 12000);
  }

  limpiar() {
    this.cancelarAlineacion();
    clearTimeout(this.relojSinImagen);
    clearTimeout(this.relojSinSuelo);
    this.arrancada = false;
    this.sesion = null;
    this.fuenteHit = null;
    this.reticula.visible = false;
    this.visor.alDibujar = null;
    this.visor.ancla.visible = true;
    this.visor.modoAR(false);
    this.visor.ancla.position.set(0, 0, 0);
    this.visor.ancla.rotation.set(0, 0, 0);
    this.visor.ancla.scale.set(1, 1, 1);
    this.visor.redimensionar();
    this.capa.hidden = true;
    this.ficha.hidden = true;
    const fallo = this.fallo;
    this.fallo = null;
    if (this.alTerminar) this.alTerminar(fallo);
  }

  decir(texto) {
    this.mensaje.textContent = texto;
  }

  marco(marco) {
    if (marco) this.marcos = (this.marcos || 0) + 1;
    if (!marco || !this.fuenteHit || (this.colocado && !this.alinear)) return;
    const espacio = this.visor.render.xr.getReferenceSpace();
    const golpes = marco.getHitTestResults(this.fuenteHit);
    if (!golpes.length) {
      this.reticula.visible = false;
      return;
    }
    const pose = golpes[0].getPose(espacio);
    if (!pose) return;
    this.reticula.visible = true;
    this.reticula.matrix.fromArray(pose.transform.matrix);
    this.ultimaPose = pose;
  }

  tocar(ev) {
    if (this.alinear) {
      this.tocarAlinear();
      return;
    }
    if (!this.colocado) {
      if (!this.reticula.visible || !this.ultimaPose) {
        this.decir('Todavía no encuentro una superficie. Mueve el teléfono.');
        return;
      }
      this.colocar();
      return;
    }
    this.seleccionarConRayo(ev);
  }

  colocar() {
    const m = new THREE.Matrix4().fromArray(this.ultimaPose.transform.matrix);
    const posicion = new THREE.Vector3().setFromMatrixPosition(m);

    const ancla = this.visor.ancla;
    ancla.position.copy(posicion);
    ancla.scale.setScalar(this.escala);

    // Girar el modelo para que su frente mire hacia quien sostiene el móvil.
    const camara = this.visor.render.xr.getCamera();
    const haciaCamara = new THREE.Vector3().setFromMatrixPosition(camara.matrixWorld).sub(posicion);
    ancla.rotation.set(0, Math.atan2(haciaCamara.x, haciaCamara.z), 0);

    ancla.visible = true;
    this.colocado = true;
    this.reticula.visible = false;
    this.decir('Colocado. Toca un elemento para ver sus datos.');
  }

  /* ---------------- alineación por dos puntos ---------------- */

  /* referencias: [{nombre, p: [x, y, z]}, {…}] en coordenadas del modelo. */
  empezarAlineacion(referencias) {
    this.cancelarAlineacion();
    this.alinear = { referencias, tocados: [], marcas: [] };
    this.visor.ancla.visible = false;
    this.colocado = false;
    this.ficha.hidden = true;
    this.decirPaso();
  }

  decirPaso() {
    const a = this.alinear;
    const i = a.tocados.length;
    const r = a.referencias[i];
    this.decir(`Punto ${i + 1} de 2: pon el círculo justo sobre «${r.nombre}» en el suelo y toca. Acércate y apunta casi vertical: así es más preciso.`);
  }

  tocarAlinear() {
    const a = this.alinear;
    if (!this.reticula.visible || !this.ultimaPose) {
      this.decir('Todavía no encuentro el suelo ahí. Mueve el teléfono despacio.');
      return;
    }
    const m = new THREE.Matrix4().fromArray(this.ultimaPose.transform.matrix);
    const punto = new THREE.Vector3().setFromMatrixPosition(m);
    a.tocados.push(punto);
    const marca = new THREE.Mesh(
      new THREE.ConeGeometry(0.06, 0.2, 16).rotateX(Math.PI).translate(0, 0.1, 0),
      new THREE.MeshBasicMaterial({ color: a.tocados.length === 1 ? 0x62a0e8 : 0xf2a33a })
    );
    marca.position.copy(punto);
    this.visor.escena.add(marca);
    a.marcas.push(marca);
    if (a.tocados.length < 2) {
      this.decirPaso();
      return;
    }
    this.terminarAlineacion();
  }

  terminarAlineacion() {
    const a = this.alinear;
    const v = (r) => ({ x: r.p[0], y: r.p[1], z: r.p[2] });
    const r = calcularAlineacion(v(a.referencias[0]), v(a.referencias[1]), a.tocados[0], a.tocados[1]);
    if (!r) {
      this.decir('Los dos puntos están demasiado juntos. Vuelve a intentarlo con «📐 Alinear».');
      this.cancelarAlineacion();
      return;
    }
    const ancla = this.visor.ancla;
    this.escala = 1;
    if (this.alCambiarEscala) this.alCambiarEscala(1);
    ancla.scale.setScalar(1);
    ancla.rotation.set(0, r.giro, 0);
    ancla.position.set(r.posicion.x, r.posicion.y, r.posicion.z);
    ancla.visible = true;
    this.colocado = true;
    this.reticula.visible = false;
    this.ponerFino(true);
    const cm = Math.round(r.diferencia * 100);
    const aviso = cm > 10
      ? ` Es mucho: repite «📐 Alinear» marcando con más cuidado, o elige puntos más separados.`
      : ' Afina con ↺ ↻ ▲ ▼ (paso fino) si hace falta.';
    this.decir(`Alineado a 1:1. Separación modelo ${r.largoModelo.toFixed(2)} m, en obra ${r.largoObra.toFixed(2)} m: diferencia ${cm} cm.${aviso}`);
    this.ultimaAlineacion = r;
    this.quitarMarcas();
    this.alinear = null;
  }

  quitarMarcas() {
    if (!this.alinear) return;
    for (const m of this.alinear.marcas) {
      this.visor.escena.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
    this.alinear.marcas = [];
  }

  cancelarAlineacion() {
    this.quitarMarcas();
    this.alinear = null;
  }

  /* Paso fino (1° y 1 cm) para afinar tras alinear; grueso (15° y 10 cm). */
  ponerFino(fino) {
    this.fino = fino;
    if (this.alCambiarFino) this.alCambiarFino(fino);
  }

  recolocar() {
    this.cancelarAlineacion();
    this.colocado = false;
    this.visor.ancla.visible = false;
    this.ficha.hidden = true;
    this.decir('Apunta al suelo y toca para colocarlo de nuevo.');
  }

  ponerEscala(escala) {
    this.escala = escala;
    if (this.colocado) this.visor.ancla.scale.setScalar(escala);
  }

  /* sentido: +1 o −1. Grueso 15° y 10 cm; fino 1° y 1 cm. */
  girar(sentido) {
    this.visor.ancla.rotation.y += sentido * (this.fino ? Math.PI / 180 : Math.PI / 12);
  }

  subir(sentido) {
    this.visor.ancla.position.y += sentido * (this.fino ? 0.01 : 0.1);
  }

  seleccionarConRayo(ev) {
    const marco = ev.frame;
    const espacio = this.visor.render.xr.getReferenceSpace();
    if (!marco || !ev.inputSource || !ev.inputSource.targetRaySpace) return;
    const pose = marco.getPose(ev.inputSource.targetRaySpace, espacio);
    if (!pose) return;

    const origen = new THREE.Vector3().copy(pose.transform.position);
    const direccion = new THREE.Vector3(0, 0, -1).applyQuaternion(
      new THREE.Quaternion().copy(pose.transform.orientation)
    );

    const golpe = this.visor.apuntarRayo(origen, direccion);
    this.alSeleccionar(golpe ? golpe.id : null);
  }
}
