/* Puntos de referencia para alinear el modelo en obra (realidad aumentada).

   Se marcan dos puntos en el modelo, en la vista 3D normal: algo que se
   encuentre fácil en obra y lo más separados posible (esquinas de columnas,
   cruces de ejes, esquinas de losa). El toque se pega al vértice más
   cercano del triángulo si está a menos de 30 cm. Luego, en «Ver en obra»,
   «📐 Alinear» pide tocar esos mismos dos puntos en el suelo real y encaja
   el modelo a 1:1 (js/ar.js, calcularAlineacion).

   Se guardan por modelo en localStorage «crd-ar-referencias:<modelo>», en
   coordenadas del modelo (las de la vista 3D, sin colocar en AR). */

import * as THREE from 'three';

const PREFIJO = 'crd-ar-referencias:';
const COLORES = [0x62a0e8, 0xf2a33a];

export class Referencias {
  /* opciones: visor, modelo() (nombre del IFC), avisar(texto, ms),
     alCambiar(puntos) para pintar la hoja. */
  constructor(opciones) {
    Object.assign(this, opciones);
    this.puntos = [null, null];
    this.esperando = null;   // 0 o 1 mientras se marca
    this.marcas = [];
    this.visibles = false;
  }

  clave() {
    const m = (this.modelo() || '').trim().toLowerCase();
    return m ? PREFIJO + m : '';
  }

  cargar() {
    this.esperando = null;
    let datos = null;
    try { datos = JSON.parse(localStorage.getItem(this.clave()) || 'null'); } catch (e) { datos = null; }
    this.puntos = Array.isArray(datos) && datos.length === 2 ? datos : [null, null];
    this.dibujar();
    this.avisarCambio();
  }

  guardar() {
    try { localStorage.setItem(this.clave(), JSON.stringify(this.puntos)); } catch (e) { /* sin espacio */ }
  }

  completas() {
    return this.puntos[0] && this.puntos[1] ? this.puntos : null;
  }

  separacion() {
    const [a, b] = this.puntos;
    if (!a || !b) return null;
    return Math.hypot(b.p[0] - a.p[0], b.p[2] - a.p[2]);
  }

  marcar(i) {
    if (!this.modelo()) { this.avisar('Abre primero un modelo IFC.'); return; }
    this.esperando = i;
    this.mostrar(true);
    this.avisar(`Toca en el modelo el punto ${i + 1}, sobre el piso: la base de una columna, un cruce de ejes… algo fácil de encontrar en obra.`, 6000);
    this.avisarCambio();
  }

  cancelar() {
    if (this.esperando === null) return;
    this.esperando = null;
    this.avisarCambio();
  }

  /* golpe: resultado de visor.apuntar (punto y triángulo en mundo). */
  tocar(golpe) {
    const i = this.esperando;
    if (i === null) return;
    if (!golpe) { this.avisar('Ahí no hay modelo. Toca sobre un elemento.'); return; }
    let punto = golpe.punto.clone();
    if (golpe.triangulo) {
      let mejor = null;
      for (const v of golpe.triangulo) {
        const d = v.distanceTo(punto);
        if (d < 0.3 && (!mejor || d < mejor.d)) mejor = { v, d };
      }
      if (mejor) punto = mejor.v.clone();
    }
    this.visor.ancla.worldToLocal(punto);
    const sugerido = this.puntos[i]?.nombre || (i === 0 ? 'Columna A-1' : 'Columna C-1');
    const nombre = prompt(`Nombre del punto ${i + 1} (cómo lo reconocerás en obra):`, sugerido);
    this.esperando = null;
    if (nombre === null) { this.avisarCambio(); return; }
    const r = (x) => Math.round(x * 1000) / 1000;
    this.puntos[i] = { nombre: (nombre.trim() || sugerido).slice(0, 60), p: [r(punto.x), r(punto.y), r(punto.z)] };
    this.guardar();
    this.dibujar();
    this.avisarCambio();
    const sep = this.separacion();
    if (sep !== null && sep < 5) {
      this.avisar(`Los puntos están a ${sep.toFixed(1)} m. Con más de 10 m de separación la alineación sale mucho más precisa.`, 6000);
    }
  }

  borrar() {
    if (!confirm('¿Borrar los dos puntos de referencia de este modelo?')) return;
    this.puntos = [null, null];
    this.guardar();
    this.dibujar();
    this.avisarCambio();
  }

  avisarCambio() {
    if (this.alCambiar) this.alCambiar(this.puntos, this.esperando, this.separacion());
  }

  /* Esferitas de colores (1 azul, 2 naranja) sobre el modelo. */
  dibujar() {
    for (const m of this.marcas) {
      m.parent && m.parent.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
    this.marcas = [];
    const caja = this.visor.caja || new THREE.Box3().setFromObject(this.visor.ancla);
    const diag = caja.isEmpty() ? 10 : caja.getSize(new THREE.Vector3()).length();
    const radio = Math.min(0.5, Math.max(0.08, diag * 0.006));
    this.puntos.forEach((pt, i) => {
      if (!pt) return;
      const esfera = new THREE.Mesh(
        new THREE.SphereGeometry(radio, 20, 14),
        new THREE.MeshBasicMaterial({ color: COLORES[i], depthTest: false, transparent: true, opacity: 0.9 })
      );
      esfera.renderOrder = 10;
      esfera.position.set(...pt.p);
      esfera.visible = this.visibles;
      esfera.name = `referencia-${i + 1}`;
      this.visor.ancla.add(esfera);
      this.marcas.push(esfera);
    });
  }

  mostrar(si) {
    this.visibles = si || this.esperando !== null;
    for (const m of this.marcas) m.visible = this.visibles;
  }
}
