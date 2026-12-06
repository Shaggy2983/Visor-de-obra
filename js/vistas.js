/* Vistas guardadas y recorrido del modelo IFC.

   Una vista es la cámara (posición y punto al que mira) más el estado del
   modelo: corte o caja de sección, colores por propiedad, transparencia
   general, rayos X, y lo oculto o transparente por elemento (por GlobalId,
   que no cambia entre exportaciones), por planta y por categoría.

   Se guardan en el teléfono por modelo (localStorage «crd-vistas:<modelo>»,
   el nombre del archivo sin .ifc). Se comparten de tres formas: enlace o QR
   de una vista («index.html?vista=…», la vista va dentro del enlace),
   archivo .json con todas las vistas del modelo, e importándolo en otro
   teléfono.

   El recorrido pasa por las vistas en orden: la cámara viaja suave de una a
   otra, con el nombre y la nota en pantalla; automático (segundos por vista)
   o tocando «Siguiente». Tocar el modelo durante el viaje lo pausa. */

import { el, nuevoId } from './utiles.js';

const PREFIJO = 'crd-vistas:';
const SEGUNDOS = 'crd-recorrido-segundos';

const leer = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const escribir = (k, v) => { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } };

/* Texto ↔ base64url, para meter la vista en un enlace. */
export function codificarVista(v) {
  const json = JSON.stringify({ n: v.nombre, o: v.nota || undefined, c: v.cam, e: v.e });
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodificarVista(texto) {
  try {
    const b64 = texto.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const json = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    const d = JSON.parse(json);
    if (!d || !d.c || !Array.isArray(d.c.p) || !Array.isArray(d.c.t)) return null;
    return { id: nuevoId(), nombre: String(d.n || 'Vista compartida').slice(0, 80), nota: String(d.o || '').slice(0, 400), cam: d.c, e: d.e || {} };
  } catch (e) {
    return null;
  }
}

export class Vistas {
  /* opciones:
     visor       el Visor (fotoCamara, volar, pararVuelo)
     lista       <div> donde se pintan las vistas
     barra       capa del recorrido (#barra-recorrido) con sus nodos
     modelo()    nombre del modelo abierto ('' si no hay)
     fotoEstado()          estado del modelo para guardar
     aplicarEstado(e)      lo vuelve a poner
     alEmpezarRecorrido()  cerrar paneles, fichas…
     compartir(v)          enlace/QR de una vista
     avisar(texto, ms) */
  constructor(opciones) {
    Object.assign(this, opciones);
    this.vistas = [];
    this.indice = -1;
    this.auto = false;
    this.reloj = null;
    this.segundos = Number(leer(SEGUNDOS)) || 8;
    this.prepararBarra();
  }

  clave() {
    const m = (this.modelo() || '').trim().toLowerCase();
    return m ? PREFIJO + m : '';
  }

  /* Al abrir un modelo: sus vistas. */
  cargar() {
    this.parar();
    const k = this.clave();
    let lista = [];
    try { lista = JSON.parse(leer(k) || '[]'); } catch (e) { lista = []; }
    this.vistas = Array.isArray(lista) ? lista.filter((v) => v && v.cam) : [];
    this.pintar();
  }

  guardarTodo() {
    const k = this.clave();
    if (!k) return false;
    const ok = escribir(k, JSON.stringify(this.vistas));
    if (!ok) this.avisar('No queda espacio en el teléfono para guardar la vista.', 5000);
    return ok;
  }

  /* ---------------- acciones ---------------- */

  nueva() {
    if (!this.modelo()) { this.avisar('Abre primero un modelo IFC.'); return; }
    const sugerido = `Vista ${this.vistas.length + 1}`;
    const nombre = prompt('Nombre de la vista (por ejemplo «Lobby» o «Escalera N2»):', sugerido);
    if (nombre === null) return;
    const v = {
      id: nuevoId(),
      nombre: (nombre.trim() || sugerido).slice(0, 80),
      nota: '',
      cam: this.visor.fotoCamara(),
      e: this.fotoEstado(),
      creada: Date.now()
    };
    this.vistas.push(v);
    if (this.guardarTodo()) this.avisar(`Vista «${v.nombre}» guardada. Añade una nota con ✏️ si quieres que salga en el recorrido.`, 4000);
    this.pintar();
  }

  /* Añadir una vista que llega de fuera (enlace). */
  anadir(v) {
    if (!this.modelo()) return;
    this.vistas.push({ ...v, id: nuevoId(), creada: Date.now() });
    this.guardarTodo();
    this.pintar();
  }

  actualizar(v) {
    v.cam = this.visor.fotoCamara();
    v.e = this.fotoEstado();
    this.guardarTodo();
    this.avisar(`«${v.nombre}» actualizada con lo que ves ahora.`);
    this.pintar();
  }

  editar(v) {
    const nombre = prompt('Nombre de la vista:', v.nombre);
    if (nombre === null) return;
    const nota = prompt('Nota que sale en el recorrido (opcional):', v.nota || '');
    if (nota === null) return;
    v.nombre = (nombre.trim() || v.nombre).slice(0, 80);
    v.nota = nota.trim().slice(0, 400);
    this.guardarTodo();
    this.pintar();
  }

  mover(v, paso) {
    const i = this.vistas.indexOf(v);
    const j = i + paso;
    if (i < 0 || j < 0 || j >= this.vistas.length) return;
    [this.vistas[i], this.vistas[j]] = [this.vistas[j], this.vistas[i]];
    this.guardarTodo();
    this.pintar();
  }

  borrar(v) {
    if (!confirm(`¿Borrar la vista «${v.nombre}»?`)) return;
    this.vistas = this.vistas.filter((x) => x !== v);
    this.guardarTodo();
    this.pintar();
  }

  async ir(v, ms) {
    this.aplicarEstado(v.e || {});
    return this.visor.volar(v.cam, ms);
  }

  /* ---------------- archivo .json ---------------- */

  exportar() {
    if (!this.vistas.length) { this.avisar('Todavía no hay vistas guardadas.'); return; }
    const modelo = this.modelo();
    const datos = { tipo: 'coordinate-vistas', version: 1, modelo, exportado: new Date().toISOString(), vistas: this.vistas };
    const blob = new Blob([JSON.stringify(datos, null, 1)], { type: 'application/json' });
    const nombre = `vistas-${modelo.replace(/[^\w.-]+/g, '_').slice(0, 60) || 'modelo'}.json`;
    const archivo = new File([blob], nombre, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [archivo] })) {
      navigator.share({ files: [archivo], title: `Vistas de ${modelo}` }).catch(() => {});
      return;
    }
    const a = el('a', { href: URL.createObjectURL(blob), download: nombre });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  async importar(archivo) {
    if (!archivo) return;
    if (!this.modelo()) { this.avisar('Abre primero el modelo de esas vistas.'); return; }
    try {
      const d = JSON.parse(await archivo.text());
      if (!d || d.tipo !== 'coordinate-vistas' || !Array.isArray(d.vistas)) throw new Error('formato');
      const ids = new Set(this.vistas.map((v) => v.id));
      let nuevas = 0;
      for (const v of d.vistas) {
        if (!v || !v.cam || !Array.isArray(v.cam.p)) continue;
        if (ids.has(v.id)) {
          const i = this.vistas.findIndex((x) => x.id === v.id);
          this.vistas[i] = v;
        } else {
          this.vistas.push(v);
          nuevas++;
        }
      }
      this.guardarTodo();
      this.pintar();
      const otro = d.modelo && d.modelo.toLowerCase() !== this.modelo().toLowerCase()
        ? ` Ojo: eran del modelo «${d.modelo}».` : '';
      this.avisar(`${nuevas} ${nuevas === 1 ? 'vista nueva' : 'vistas nuevas'} importadas.${otro}`, 5000);
    } catch (e) {
      this.avisar('Ese archivo no es una lista de vistas de COORDINATE.', 4000);
    }
  }

  /* ---------------- lista ---------------- */

  pintar() {
    const lista = this.lista;
    if (!this.modelo()) {
      lista.replaceChildren(el('p', { class: 'pie' }, 'Abre un modelo para guardar sus vistas.'));
      this.refrescarBotones();
      return;
    }
    if (!this.vistas.length) {
      lista.replaceChildren(el('p', { class: 'pie' },
        'Coloca la cámara donde quieras (con cortes, colores u ocultos si hace falta) y pulsa «⭐ Guardar vista». Con dos o más, «▶ Recorrido» las pasa en orden.'));
      this.refrescarBotones();
      return;
    }
    const n = this.vistas.length;
    lista.replaceChildren(...this.vistas.map((v, i) => el('div', { class: 'vista-guardada' },
      el('button', { type: 'button', class: 'vista-ir', title: 'Ir a esta vista', onclick: () => this.ir(v) },
        el('span', { class: 'vista-numero' }, String(i + 1)),
        el('span', { class: 'vista-textos' },
          el('strong', {}, v.nombre),
          v.nota ? el('span', { class: 'pie' }, v.nota) : null)),
      el('div', { class: 'vista-acciones' },
        el('button', { type: 'button', class: 'boton-mini', title: 'Subir', 'aria-label': `Subir ${v.nombre}`, disabled: i === 0, onclick: () => this.mover(v, -1) }, '↑'),
        el('button', { type: 'button', class: 'boton-mini', title: 'Bajar', 'aria-label': `Bajar ${v.nombre}`, disabled: i === n - 1, onclick: () => this.mover(v, 1) }, '↓'),
        el('button', { type: 'button', class: 'boton-mini', title: 'Nombre y nota', 'aria-label': `Editar ${v.nombre}`, onclick: () => this.editar(v) }, '✏️'),
        el('button', { type: 'button', class: 'boton-mini', title: 'Actualizar con lo que ves ahora', 'aria-label': `Actualizar ${v.nombre}`, onclick: () => this.actualizar(v) }, '⟳'),
        el('button', { type: 'button', class: 'boton-mini', title: 'Enlace o QR', 'aria-label': `Compartir ${v.nombre}`, onclick: () => this.compartir(v) }, '🔗'),
        el('button', { type: 'button', class: 'boton-mini', title: 'Borrar', 'aria-label': `Borrar ${v.nombre}`, onclick: () => this.borrar(v) }, '🗑')))));
    this.refrescarBotones();
  }

  refrescarBotones() {
    if (this.alCambiarCuenta) this.alCambiarCuenta(this.vistas.length);
  }

  /* ---------------- recorrido ---------------- */

  prepararBarra() {
    const b = this.barra;
    b.anterior.addEventListener('click', () => { this.pausar(); this.paso(-1); });
    b.siguiente.addEventListener('click', () => { this.pausar(); this.paso(1); });
    b.auto.addEventListener('click', () => (this.auto ? this.pausar() : this.reanudar()));
    b.salir.addEventListener('click', () => this.parar());
    b.segundos.value = String(this.segundos);
    b.segundos.addEventListener('change', () => {
      this.segundos = Number(b.segundos.value) || 8;
      escribir(SEGUNDOS, String(this.segundos));
      if (this.auto) this.programar();
    });
    addEventListener('keydown', (ev) => {
      if (b.capa.hidden) return;
      if (ev.key === 'Escape') this.parar();
      else if (ev.key === 'ArrowRight') { this.pausar(); this.paso(1); }
      else if (ev.key === 'ArrowLeft') { this.pausar(); this.paso(-1); }
      else if (ev.key === ' ') { ev.preventDefault(); this.auto ? this.pausar() : this.reanudar(); }
    });
  }

  empezar(desde = 0) {
    if (this.vistas.length < 1) { this.avisar('Guarda al menos una vista para hacer el recorrido.'); return; }
    if (this.alEmpezarRecorrido) this.alEmpezarRecorrido();
    this.barra.capa.hidden = false;
    document.body.classList.add('en-recorrido');
    this.auto = this.vistas.length > 1;
    this.mostrar(desde);
  }

  async mostrar(i) {
    clearTimeout(this.reloj);
    const n = this.vistas.length;
    if (!n) { this.parar(); return; }
    this.indice = ((i % n) + n) % n;
    const v = this.vistas[this.indice];
    const b = this.barra;
    b.posicion.textContent = `${this.indice + 1} / ${n}`;
    b.nombre.textContent = v.nombre;
    b.nota.textContent = v.nota || '';
    b.nota.hidden = !v.nota;
    this.pintarAuto();
    const turno = (this.turno = (this.turno || 0) + 1);
    const llego = await this.ir(v);
    if (turno !== this.turno || b.capa.hidden) return;
    if (!llego) { this.pausar(); return; }   // tocó el modelo: se queda ahí
    if (this.auto) this.programar();
  }

  programar() {
    clearTimeout(this.reloj);
    this.reloj = setTimeout(() => {
      if (!this.auto || this.barra.capa.hidden) return;
      if (this.indice >= this.vistas.length - 1) { this.pausar(); this.avisar('Fin del recorrido.'); return; }
      this.mostrar(this.indice + 1);
    }, this.segundos * 1000);
  }

  paso(d) {
    this.mostrar(this.indice + d);
  }

  pausar() {
    this.auto = false;
    clearTimeout(this.reloj);
    this.pintarAuto();
  }

  reanudar() {
    this.auto = true;
    this.pintarAuto();
    if (this.indice >= this.vistas.length - 1) this.mostrar(0);
    else this.mostrar(this.indice + 1);
  }

  pintarAuto() {
    const b = this.barra.auto;
    b.textContent = this.auto ? '⏸' : '▶';
    b.title = this.auto ? 'Pausar' : 'Seguir solo';
    b.setAttribute('aria-label', b.title);
  }

  parar() {
    clearTimeout(this.reloj);
    this.auto = false;
    this.turno = (this.turno || 0) + 1;
    this.visor.pararVuelo();
    const estaba = document.body.classList.contains('en-recorrido');
    if (this.barra && this.barra.capa) this.barra.capa.hidden = true;
    document.body.classList.remove('en-recorrido');
    if (estaba && this.alTerminarRecorrido) this.alTerminarRecorrido();
  }
}
