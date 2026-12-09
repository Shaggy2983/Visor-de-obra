/* Arranque y cableado de la aplicación. */

import { Visor, FONDOS } from './visor.js';
import { Medidor, metros } from './medir.js';
import { Cortes } from './cortes.js';
import { Colores } from './colores.js';
import { arDisponible, RealidadAumentada, navegadorSinAR, enlaceChrome, explicarError } from './ar.js';
import { guardarModelo, leerModelo, guardarGeometria, leerGeometria } from './almacen.js';
import { esDxf, leerDxf, crearVisorDxf } from './dxf.js';
import { Vistas, codificarVista, decodificarVista } from './vistas.js';
import { Referencias } from './referencias.js';
import {
  nombreDeClase, fila, filaResultado, pintarPropiedades, resumenAR, avisar
} from './interfaz.js';

const $ = (id) => document.getElementById(id);

const nodos = {
  lienzo: $('lienzo'),
  titulo: document.querySelector('.titulo-seccion'),
  abrir: $('btn-abrir'),
  abrir2: $('btn-abrir-2'),
  ejemplo: $('btn-ejemplo'),
  entrada: $('entrada-ifc'),
  ar: $('btn-ar'),
  panel: $('panel'),
  botonPanel: $('btn-panel'),
  cerrarPanel: $('btn-cerrar-panel'),
  encuadrar: $('btn-encuadrar'),
  medir: $('btn-medir'),
  botonCortes: $('btn-cortes'),
  botonVista: $('btn-vista'),
  todo: $('btn-todo'),
  listaPlantas: $('lista-plantas'),
  listaCategorias: $('lista-categorias'),
  buscar: $('entrada-buscar'),
  resultados: $('resultados'),
  propiedades: $('propiedades'),
  filtroPropiedades: $('filtro-propiedades'),
  ficha: $('ficha-elemento'),
  fichaClase: $('ficha-clase'),
  fichaNombre: $('ficha-nombre'),
  fichaDatos: $('ficha-datos'),
  fichaCerrar: $('ficha-cerrar'),
  verPropiedades: $('btn-propiedades'),
  aislar: $('btn-aislar'),
  ocultar: $('btn-ocultar'),
  transparentar: $('btn-transparentar'),
  rayos: $('btn-rayos'),
  incidenciaModelo: $('btn-incidencia-modelo'),
  qrElemento: $('btn-qr-elemento'),
  barraMedir: $('barra-medir'),
  medirAyuda: $('medir-ayuda'),
  capaMedidas: $('capa-medidas'),
  fondos: $('fondos'),
  transparencia: $('transparencia'),
  transparenciaTexto: $('transparencia-texto'),
  transparentesTexto: $('transparentes-texto'),
  quitarTransparencias: $('btn-quitar-transparencias'),
  luz: $('luz'),
  luzTexto: $('luz-texto'),
  verAristas: $('ver-aristas'),
  verRejilla: $('ver-rejilla'),
  portada: $('portada'),
  portadaTexto: $('portada-texto'),
  estadoAR: $('estado-ar'),
  cargando: $('cargando'),
  cargandoTexto: $('cargando-texto'),
  progreso: $('progreso'),
  aviso: $('aviso'),
  capaAR: $('capa-ar'),
  arMensaje: $('ar-mensaje'),
  arFicha: $('ar-ficha'),
  arSalir: $('ar-salir'),
  arRecolocar: $('ar-recolocar')
};

const visor = new Visor(nodos.lienzo);
let ar = null;
let trabajador = null;

const medidor = new Medidor(visor, {
  capa: nodos.capaMedidas,
  barra: nodos.barraMedir,
  ayuda: nodos.medirAyuda,
  avisar: (t) => avisar(nodos.aviso, t)
});

const cortes = new Cortes(visor, {
  tipos: $('cortes-tipos'),
  controles: $('cortes-controles'),
  relleno: $('corte-relleno'),
  verPlano: $('corte-ver-plano'),
  avisar: (t) => avisar(nodos.aviso, t),
  alPedirCara: () => avisar(nodos.aviso, 'Toca una cara del modelo para cortar paralelo a ella.', 3500)
});

const colores = new Colores(visor, {
  selector: $('colorear'),
  leyenda: $('leyenda'),
  quitar: $('btn-quitar-colores'),
  incorporados: {
    'Categoría': (id) => estado.elementos.get(id)?.clase,
    'Planta': (id) => {
      const e = estado.elementos.get(id);
      const p = e && e.planta !== undefined && estado.plantas.get(e.planta);
      return p ? p.nombre : '';
    },
    'Clase IFC': (id) => estado.elementos.get(id)?.tipo
  },
  ids: () => estado.elementos.keys(),
  pedir: (orden) => { if (trabajador) trabajador.postMessage(orden); },
  alCambiar: () => aplicar(),
  avisar: (t) => avisar(nodos.aviso, t, 3500)
});

const estado = {
  elementos: new Map(),   // expressID → {clase, tipo, nombre, guid, planta}
  categorias: new Map(),  // etiqueta → {ids: [], visible}
  plantas: new Map(),     // idPlanta → {nombre, cota, visible, cuenta}
  sinPlanta: { visible: true, cuenta: 0 },
  ocultos: new Set(),
  transparentes: new Set(),   // elementos puestos en transparente uno a uno
  rayosX: false,              // todo transparente menos lo seleccionado
  grupos: null,               // propiedades del elemento seleccionado
  cargado: false,
  arListo: false,
  destinoPropiedades: 'panel'
};

/* Puntos de referencia de la realidad aumentada (se crea más abajo). */
let referencias = null;

/* ------------------------------------------------------------------ */
/* worker                                                              */
/* ------------------------------------------------------------------ */

function nuevoTrabajador() {
  if (trabajador) trabajador.terminate();
  trabajador = new Worker(new URL('./ifc-worker.js', import.meta.url), { type: 'module' });
  trabajador.onmessage = (ev) => recibir(ev.data);
  trabajador.onerror = (ev) => {
    fallo(ev.message || 'No se pudo iniciar el lector de IFC.');
  };
  return trabajador;
}

/* Caché de geometría: mientras se procesa un modelo nuevo se apartan los
   lotes; al terminar se guardan con la huella del archivo. Subir la versión
   si cambia cómo se genera la geometría, para no reutilizar la vieja. */
const VERSION_GEOMETRIA = 'geo-1';
let captura = null;   // {firma, lotes} del modelo que se está procesando

async function huella(datos) {
  try {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', datos));
    return VERSION_GEOMETRIA + ':' + datos.byteLength + ':' + Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch (e) {
    return null;   // sin crypto.subtle (http): se procesa siempre
  }
}

function recibir(m) {
  if (m.tipo === 'estado') {
    nodos.cargandoTexto.textContent = m.texto;
    nodos.progreso.style.width = `${m.porcentaje}%`;
  } else if (m.tipo === 'lote') {
    visor.anadirLote(m);
    if (captura) captura.lotes.push(m);
  } else if (m.tipo === 'listo') {
    terminarCarga(m);
    if (captura) {
      const c = captura;
      captura = null;
      guardarGeometria(c.firma, { lotes: c.lotes, listo: m });
    }
  } else if (m.tipo === 'propiedades') {
    mostrarPropiedades(m);
  } else if (m.tipo === 'claves' || m.tipo === 'valores') {
    colores.recibir(m);
  } else if (m.tipo === 'error') {
    fallo(m.mensaje);
  }
}

function fallo(mensaje) {
  nodos.cargando.hidden = true;
  nodos.portada.hidden = false;
  nodos.portadaTexto.textContent = `No se pudo abrir el modelo: ${mensaje}`;
}

/* ------------------------------------------------------------------ */
/* carga                                                               */
/* ------------------------------------------------------------------ */

async function cargar(datos, nombre, recordar) {
  nodos.portada.hidden = true;
  nodos.cargando.hidden = false;
  nodos.progreso.style.width = '0%';
  nodos.cargandoTexto.textContent = 'Preparando…';

  visor.vaciar();
  estado.elementos.clear();
  estado.categorias.clear();
  estado.plantas.clear();
  estado.ocultos.clear();
  estado.transparentes.clear();
  estado.rayosX = false;
  estado.sinPlanta = { visible: true, cuenta: 0 };
  estado.cargado = false;
  vistas.parar();
  cerrarFicha();
  colores.reiniciar();
  medidor.borrar();
  medidor.encender(false);
  nodos.titulo.textContent = nombre.replace(/\.ifc$/i, '');

  if (recordar) await guardarModelo(nombre, datos.slice(0));

  const firma = await huella(datos);
  const previa = firma ? await leerGeometria(firma) : null;
  if (previa) {
    // Ya procesado antes en este teléfono: se pinta al momento y el
    // lector abre el archivo por detrás sólo para las propiedades.
    captura = null;
    nodos.cargandoTexto.textContent = 'Abriendo desde la memoria del teléfono…';
    nodos.progreso.style.width = '60%';
    for (const lote of previa.lotes) visor.anadirLote(lote);
    terminarCarga(previa.listo);
    nuevoTrabajador().postMessage({ tipo: 'abrir', datos, ids: previa.listo.elementos.map((e) => e[0]) }, [datos]);
    return;
  }

  captura = firma ? { firma, lotes: [] } : null;
  nuevoTrabajador().postMessage({ tipo: 'cargar', datos }, [datos]);
}

function terminarCarga(m) {
  for (const [id, tipo, nombre, guid] of m.elementos) {
    estado.elementos.set(id, { clase: nombreDeClase(tipo), tipo, nombre, guid, planta: undefined });
  }
  for (const [id, nombrePlanta, cota] of m.plantas.lista) {
    estado.plantas.set(id, { nombre: nombrePlanta, cota, visible: true, cuenta: 0 });
  }
  for (const [idElemento, idPlanta] of m.plantas.porElemento) {
    const e = estado.elementos.get(idElemento);
    const p = estado.plantas.get(idPlanta);
    if (e && p) { e.planta = idPlanta; p.cuenta++; }
  }
  for (const [id, e] of estado.elementos) {
    if (e.planta === undefined) estado.sinPlanta.cuenta++;
    let cat = estado.categorias.get(e.clase);
    if (!cat) estado.categorias.set(e.clase, (cat = { ids: [], visible: true }));
    cat.ids.push(id);
  }

  visor.asentar();
  visor.mostrarRejilla(nodos.verRejilla.checked);
  pintarFiltros();
  cortes.preparar();
  aplicar();
  if (nodos.verAristas.checked) ponerAristas(true);

  estado.cargado = true;
  nodos.cargando.hidden = true;
  for (const b of [nodos.botonPanel, nodos.encuadrar, nodos.medir, nodos.botonCortes, nodos.botonVista, nodos.todo]) {
    b.disabled = false;
  }
  nodos.ar.disabled = !estado.arListo;
  // El panel se queda cerrado: al terminar de cargar lo que interesa es ver
  // el modelo, no la lista de filtros tapándolo.
  nodos.panel.hidden = true;

  const total = estado.elementos.size;
  avisar(nodos.aviso, `${total.toLocaleString('es-ES')} elementos · ${m.esquema || 'IFC'}`, 3200);
  vistas.cargar();
  referencias.cargar();
  irAlElementoPedido();
  abrirVistaPedida();
}

/* «index.html?elemento=<GlobalId>»: así llega una incidencia de la visita
   a su elemento. Se busca por GlobalId, que no cambia entre exportaciones
   del mismo modelo; se atiende una sola vez. */
function irAlElementoPedido() {
  const guid = new URLSearchParams(location.search).get('elemento');
  if (!guid) return;
  history.replaceState(null, '', location.pathname + location.hash);
  for (const [id, e] of estado.elementos) {
    if (e.guid === guid) {
      seleccionar(id);
      visor.encuadrar(id);
      return;
    }
  }
  avisar(nodos.aviso, 'Ese elemento no está en el modelo abierto. Abre el modelo de la incidencia.', 6000);
}

/* QR del elemento: «index.html?elemento=<GlobalId>» abre el modelo
   guardado en el teléfono y lo selecciona (irAlElementoPedido). */
async function qrDelElemento() {
  const e = estado.elementos.get(visor.seleccion);
  if (!e || !e.guid) return;
  const planta = e.planta !== undefined && estado.plantas.get(e.planta);
  const { mostrarQR, enlaceApp } = await import('./qr.js');
  mostrarQR({
    titulo: e.nombre || e.clase,
    subtitulo: [e.clase, planta && planta.nombre, nodos.titulo.textContent].filter(Boolean).join(' · '),
    url: enlaceApp('index.html', { elemento: e.guid }),
    nota: 'Pégalo junto al elemento: al escanearlo se abre el modelo en él (en los teléfonos que tengan este modelo abierto alguna vez).'
  }).catch(() => avisar(nodos.aviso, 'No se ha podido crear el código QR.', 3500));
}

/* Incidencia desde el modelo: se deja apuntada con los datos del elemento
   y la visita de hoy la recoge al abrirse (js/visita.js). */
const INCIDENCIA_MODELO = 'crd-incidencia-modelo';

function incidenciaDelElemento() {
  const e = estado.elementos.get(visor.seleccion);
  if (!e) return;
  const planta = e.planta !== undefined && estado.plantas.get(e.planta);
  try {
    localStorage.setItem(INCIDENCIA_MODELO, JSON.stringify({
      guid: e.guid,
      nombre: e.nombre || '',
      clase: e.clase,
      planta: planta ? planta.nombre : '',
      modelo: nodos.titulo.textContent || '',
      creada: Date.now()
    }));
  } catch (err) {
    avisar(nodos.aviso, 'No se pudo apuntar la incidencia en este teléfono.', 5000);
    return;
  }
  location.href = 'visita.html';
}

/* ------------------------------------------------------------------ */
/* vistas guardadas y recorrido (js/vistas.js)                         */
/* ------------------------------------------------------------------ */

/* Lo que se guarda del modelo con cada vista. Los elementos van por
   GlobalId; plantas y categorías, por nombre. */
function fotoEstado() {
  const guids = (ids) => [...ids].map((id) => estado.elementos.get(id)?.guid).filter(Boolean);
  const e = {};
  const ocultos = guids(estado.ocultos);
  if (ocultos.length) e.oc = ocultos;
  const transp = guids(estado.transparentes);
  if (transp.length) e.tr = transp;
  if (estado.rayosX) e.rx = 1;
  const plantasOcultas = [...estado.plantas.values()].filter((p) => !p.visible).map((p) => p.nombre);
  if (plantasOcultas.length) e.po = plantasOcultas;
  if (!estado.sinPlanta.visible) e.sp = 0;
  const catOcultas = [...estado.categorias].filter(([, c]) => !c.visible).map(([k]) => k);
  if (catOcultas.length) e.co = catOcultas;
  const catTransp = [...estado.categorias].filter(([, c]) => c.transparente).map(([k]) => k);
  if (catTransp.length) e.ct = catTransp;
  if (colores.clave) e.col = colores.clave;
  const op = Number(nodos.transparencia.value);
  if (op) e.op = op;
  const corte = cortes.foto();
  if (corte.tipo !== 'ninguno') e.cor = corte;
  return e;
}

function aplicarEstado(e) {
  const porGuid = new Map();
  if (e.oc || e.tr) for (const [id, x] of estado.elementos) if (x.guid) porGuid.set(x.guid, id);
  const ids = (lista) => (lista || []).map((g) => porGuid.get(g)).filter((id) => id !== undefined);
  estado.ocultos = new Set(ids(e.oc));
  estado.transparentes = new Set(ids(e.tr));
  estado.rayosX = !!e.rx;
  const po = new Set(e.po || []);
  for (const p of estado.plantas.values()) p.visible = !po.has(p.nombre);
  estado.sinPlanta.visible = e.sp !== 0;
  const co = new Set(e.co || []);
  const ct = new Set(e.ct || []);
  for (const [k, c] of estado.categorias) { c.visible = !co.has(k); c.transparente = ct.has(k); }
  if (visor.aislado) visor.aislar(false);
  if ((e.col || '') !== (colores.clave || '')) {
    if (e.col) colores.elegir(e.col); else colores.quitar();
  }
  nodos.transparencia.value = String(e.op || 0);
  nodos.transparencia.dispatchEvent(new Event('input'));
  cortes.restaurar(e.cor);
  // En el recorrido no se ven la lámina ni la caja del corte: sólo el modelo.
  if (document.body.classList.contains('en-recorrido')) cortes.ocultarAyudas(true);
  cerrarFicha();
  pintarFiltros();
  aplicar();
  marcarBarra();
}

function compartirVista(v) {
  const url = new URL('index.html', location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('vista', codificarVista(v));
  const enlace = url.href;
  const titulo = `${v.nombre} · ${nodos.titulo.textContent}`;
  const elegir = document.createElement('dialog');
  elegir.className = 'dialogo';
  const cerrar = () => { elegir.close(); elegir.remove(); };
  const boton = (texto, accion, clase = 'boton') => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = clase;
    b.textContent = texto;
    b.addEventListener('click', () => { cerrar(); accion(); });
    return b;
  };
  const p = document.createElement('p');
  p.className = 'pie';
  p.textContent = 'Quien lo abra tiene que tener este mismo modelo abierto en la app (el último IFC abierto queda guardado en el teléfono).';
  const h = document.createElement('h2');
  h.textContent = `Compartir «${v.nombre}»`;
  const fila = document.createElement('div');
  fila.className = 'fila-botones dialogo-botones';
  fila.append(
    boton('Compartir enlace', async () => {
      if (navigator.share) { navigator.share({ title: titulo, url: enlace }).catch(() => {}); return; }
      try { await navigator.clipboard.writeText(enlace); avisar(nodos.aviso, 'Enlace copiado.'); } catch (err) { prompt('Copia el enlace:', enlace); }
    }, 'boton boton-destacado'),
    boton('Código QR', async () => {
      const { mostrarQR } = await import('./qr.js');
      mostrarQR({ titulo: v.nombre, subtitulo: nodos.titulo.textContent, url: enlace, nota: 'Al escanearlo se abre el modelo en esta vista (en los teléfonos que tengan este modelo abierto).' })
        .catch(() => avisar(nodos.aviso, 'La vista lleva demasiados datos para un QR (muchos elementos ocultos). Comparte el enlace.', 5000));
    }),
    boton('Cancelar', () => {})
  );
  elegir.append(h, p, fila);
  document.body.append(elegir);
  elegir.showModal();
  elegir.addEventListener('cancel', () => elegir.remove());
}

/* «index.html?vista=…»: abre el modelo guardado en esa vista y ofrece
   guardarla. Se atiende una sola vez. */
let vistaPedida = new URLSearchParams(location.search).get('vista');
function abrirVistaPedida() {
  if (!vistaPedida) return;
  const v = decodificarVista(vistaPedida);
  vistaPedida = null;
  const q = new URLSearchParams(location.search);
  q.delete('vista');
  history.replaceState(null, '', location.pathname + (q.toString() ? `?${q}` : '') + location.hash);
  if (!v) { avisar(nodos.aviso, 'El enlace de la vista está incompleto.', 4000); return; }
  vistas.ir(v).then(() => {
    const ya = vistas.vistas.some((x) => x.nombre === v.nombre && JSON.stringify(x.cam) === JSON.stringify(v.cam));
    if (!ya && confirm(`Vista «${v.nombre}». ¿Guardarla en tus vistas de este modelo?`)) vistas.anadir(v);
  });
}

const vistas = new Vistas({
  visor,
  lista: $('lista-vistas'),
  barra: {
    capa: $('barra-recorrido'),
    posicion: $('recorrido-posicion'),
    nombre: $('recorrido-nombre'),
    nota: $('recorrido-nota'),
    anterior: $('recorrido-anterior'),
    siguiente: $('recorrido-siguiente'),
    auto: $('recorrido-auto'),
    segundos: $('recorrido-segundos'),
    salir: $('recorrido-salir')
  },
  modelo: () => (estado.cargado ? nodos.titulo.textContent : ''),
  fotoEstado,
  aplicarEstado,
  compartir: compartirVista,
  alEmpezarRecorrido: () => { cerrarPanel(); cerrarFicha(); if (medidor.activo) { medidor.encender(false); nodos.medir.classList.remove('activo'); } },
  alTerminarRecorrido: () => cortes.ocultarAyudas(false),
  avisar: (t, ms) => avisar(nodos.aviso, t, ms)
});
vistas.alCambiarCuenta = (n) => {
  $('btn-recorrido').disabled = n < 1;
  $('vistas-cuenta').textContent = n ? `${n} ${n === 1 ? 'vista' : 'vistas'}` : '';
};
vistas.pintar();

/* Puntos de referencia para alinear en obra (js/referencias.js). */
referencias = new Referencias({
  visor,
  modelo: () => (estado.cargado ? nodos.titulo.textContent : ''),
  avisar: (t, ms) => avisar(nodos.aviso, t, ms),
  alCambiar: (puntos, esperando, separacion) => {
    for (const i of [0, 1]) {
      $(`ref-nombre-${i + 1}`).textContent = puntos[i] ? `${puntos[i].nombre} · a ${puntos[i].p[1].toFixed(2)} m` : 'Sin marcar';
      const b = $(`btn-ref-${i + 1}`);
      b.textContent = esperando === i ? 'Toca el modelo…' : (puntos[i] ? 'Cambiar' : 'Marcar');
      b.classList.toggle('activo', esperando === i);
    }
    const desnivel = puntos[0] && puntos[1] ? Math.abs(puntos[0].p[1] - puntos[1].p[1]) : 0;
    $('ref-separacion').textContent = separacion !== null
      ? `Separación en planta: ${separacion.toFixed(2)} m${separacion < 5 ? ' · conviene más de 10 m' : ''}${desnivel > 0.3 ? ` · ojo: están a alturas distintas (${desnivel.toFixed(2)} m)` : ''}`
      : '';
    $('btn-ref-borrar').hidden = !puntos[0] && !puntos[1];
  }
});
for (const i of [0, 1]) {
  $(`btn-ref-${i + 1}`).addEventListener('click', () => {
    if (referencias.esperando === i) { referencias.cancelar(); return; }
    referencias.marcar(i);
    // Con el panel encima no se ve el modelo en el teléfono: se baja.
    if (matchMedia('(max-width: 720px)').matches) { nodos.panel.hidden = true; marcarBarra(); referencias.mostrar(true); }
  });
}
$('btn-ref-borrar').addEventListener('click', () => referencias.borrar());

$('btn-guardar-vista').addEventListener('click', () => vistas.nueva());
$('btn-recorrido').addEventListener('click', () => vistas.empezar(0));
$('btn-exportar-vistas').addEventListener('click', () => vistas.exportar());
$('entrada-vistas').addEventListener('change', (ev) => {
  vistas.importar(ev.target.files[0]);
  ev.target.value = '';
});

/* ------------------------------------------------------------------ */
/* filtros de visibilidad                                              */
/* ------------------------------------------------------------------ */

function esVisible(id) {
  const e = estado.elementos.get(id);
  if (!e) return true;
  if (estado.ocultos.has(id)) return false;
  if (colores.oculto(id)) return false;
  const cat = estado.categorias.get(e.clase);
  if (cat && !cat.visible) return false;
  if (e.planta === undefined) return estado.sinPlanta.visible;
  const p = estado.plantas.get(e.planta);
  return !p || p.visible;
}

function esTransparente(id) {
  if (estado.rayosX) return id !== visor.seleccion;
  if (estado.transparentes.has(id)) return true;
  const e = estado.elementos.get(id);
  const cat = e && estado.categorias.get(e.clase);
  return !!(cat && cat.transparente);
}

function aplicar() {
  visor.aplicarVisibilidad(esVisible, esTransparente);
  // Si el filtro ha ocultado lo seleccionado, el visor ya lo ha soltado.
  if (visor.seleccion === null) cerrarFicha();
  refrescarBotones();
  contarTransparentes();
}

function contarTransparentes() {
  const categorias = [...estado.categorias.values()].filter((c) => c.transparente).length;
  const partes = [
    estado.transparentes.size && `${estado.transparentes.size} ${estado.transparentes.size === 1 ? 'elemento' : 'elementos'}`,
    categorias && `${categorias} ${categorias === 1 ? 'categoría' : 'categorías'}`,
    estado.rayosX && 'rayos X'
  ].filter(Boolean);
  nodos.transparentesTexto.textContent = partes.length ? `En transparente: ${partes.join(', ')}` : '';
  nodos.quitarTransparencias.hidden = !partes.length;
}

function quitarTransparencias() {
  estado.transparentes.clear();
  estado.rayosX = false;
  for (const c of estado.categorias.values()) c.transparente = false;
  pintarFiltros();
  aplicar();
}

function pintarFiltros() {
  nodos.listaPlantas.textContent = '';
  const plantas = Array.from(estado.plantas).sort((a, b) => a[1].cota - b[1].cota);
  for (const [id, p] of plantas) {
    if (!p.cuenta) continue;
    nodos.listaPlantas.append(fila({
      etiqueta: p.nombre,
      cuenta: p.cuenta,
      marcada: p.visible,
      alCambiar: (v) => { p.visible = v; aplicar(); },
      alVer: () => verPlanta(id)
    }));
  }
  if (estado.sinPlanta.cuenta) {
    nodos.listaPlantas.append(fila({
      etiqueta: plantas.length ? 'Sin planta asignada' : 'Todo el modelo',
      cuenta: estado.sinPlanta.cuenta,
      marcada: estado.sinPlanta.visible,
      alCambiar: (v) => { estado.sinPlanta.visible = v; aplicar(); }
    }));
  }

  nodos.listaCategorias.textContent = '';
  const categorias = Array.from(estado.categorias).sort(
    (a, b) => b[1].ids.length - a[1].ids.length
  );
  for (const [etiqueta, cat] of categorias) {
    nodos.listaCategorias.append(fila({
      etiqueta,
      cuenta: cat.ids.length,
      marcada: cat.visible,
      alCambiar: (v) => { cat.visible = v; aplicar(); },
      transparente: cat.transparente,
      alTransparentar: (v) => { cat.transparente = v; pintarFiltros(); aplicar(); }
    }));
  }
}

/* Una planta sola, vista desde arriba. «Todo» devuelve el modelo entero. */
function verPlanta(id) {
  const planta = estado.plantas.get(id);
  if (!planta) return;
  for (const [k, p] of estado.plantas) p.visible = k === id;
  estado.sinPlanta.visible = false;
  pintarFiltros();
  aplicar();
  const ids = [];
  for (const [idElemento, e] of estado.elementos) if (e.planta === id) ids.push(idElemento);
  visor.vista('superior', visor.cajaDeElementos(ids));
  nodos.panel.hidden = true;
  avisar(nodos.aviso, `${planta.nombre} · vista superior. «Todo» vuelve al modelo completo.`, 3500);
}

function marcarTodas(cuales) {
  if (cuales === 'plantas') {
    for (const p of estado.plantas.values()) p.visible = true;
    estado.sinPlanta.visible = true;
  } else {
    for (const c of estado.categorias.values()) c.visible = true;
  }
  pintarFiltros();
  aplicar();
}

/* ------------------------------------------------------------------ */
/* selección                                                           */
/* ------------------------------------------------------------------ */

function seleccionar(id, opciones = {}) {
  visor.seleccionar(id ?? null);
  estado.grupos = null;
  if (estado.rayosX) {
    // Rayos X sigue al elemento seleccionado; sin selección, se apaga.
    if (id === null || id === undefined) estado.rayosX = false;
    aplicar();
  }
  refrescarBotones();
  if (id === null || id === undefined) {
    nodos.arFicha.hidden = true;
    cerrarFicha();
    nodos.filtroPropiedades.hidden = true;
    nodos.propiedades.replaceChildren(textoVacio('Toca un elemento del modelo para ver sus datos.'));
    return;
  }
  estado.destinoPropiedades = opciones.destino || 'panel';
  if (estado.destinoPropiedades !== 'ar') abrirFicha(id);
  nodos.propiedades.replaceChildren(textoVacio('Leyendo datos…'));
  if (trabajador) trabajador.postMessage({ tipo: 'propiedades', id });
}

function textoVacio(texto) {
  const p = document.createElement('p');
  p.className = 'vacio';
  p.textContent = texto;
  return p;
}

/* Medidas de la caja envolvente del elemento, en metros, con las cotas
   contadas desde la base del modelo. */
function medidasDe(id) {
  const caja = visor.cajaDeElemento(id);
  if (!caja || caja.isEmpty()) return null;
  return {
    x: caja.max.x - caja.min.x,
    z: caja.max.z - caja.min.z,
    alto: caja.max.y - caja.min.y,
    abajo: caja.min.y,
    arriba: caja.max.y
  };
}

function abrirFicha(id) {
  const e = estado.elementos.get(id);
  nodos.fichaClase.textContent = e ? e.clase : 'Elemento';
  nodos.fichaNombre.textContent = (e && e.nombre) || 'Sin nombre';
  pintarDatosFicha(id);
  nodos.ficha.hidden = false;
}

function pintarDatosFicha(id) {
  const e = estado.elementos.get(id);
  const planta = e && e.planta !== undefined && estado.plantas.get(e.planta);
  const m = medidasDe(id);
  const elemento = estado.grupos && estado.grupos.find((g) => g.titulo === 'Elemento');
  const dato = (clave) => elemento && (elemento.filas.find(([c]) => c === clave) || [])[1];
  nodos.fichaDatos.textContent = [
    dato('Tipo de objeto'),
    planta && planta.nombre,
    m && `${metros(Math.max(m.x, m.z))} × ${metros(Math.min(m.x, m.z))} × alto ${metros(m.alto)}`
  ].filter(Boolean).join(' · ');
}

function cerrarFicha() {
  nodos.ficha.hidden = true;
}

function mostrarPropiedades(m) {
  if (m.id !== visor.seleccion) return;
  const grupos = m.grupos.slice();
  const e = estado.elementos.get(m.id);
  const planta = e && e.planta !== undefined && estado.plantas.get(e.planta);
  if (planta && grupos[0] && grupos[0].titulo === 'Elemento') {
    grupos[0] = { ...grupos[0], filas: grupos[0].filas.concat([['Planta', planta.nombre]]) };
  }
  const md = medidasDe(m.id);
  if (md) {
    grupos.splice(grupos[0] && grupos[0].titulo === 'Elemento' ? 1 : 0, 0, {
      titulo: 'Medidas (caja envolvente)',
      filas: [
        ['Largo en X', metros(md.x)],
        ['Largo en Z', metros(md.z)],
        ['Alto', metros(md.alto)],
        ['Cota inferior', metros(md.abajo)],
        ['Cota superior', metros(md.arriba)]
      ]
    });
  }
  estado.grupos = grupos;
  nodos.filtroPropiedades.hidden = false;
  pintarListaPropiedades();
  if (!nodos.ficha.hidden) pintarDatosFicha(m.id);
  if (estado.destinoPropiedades === 'ar') {
    nodos.arFicha.innerHTML = resumenAR(m.grupos);
    nodos.arFicha.hidden = false;
  }
}

function pintarListaPropiedades() {
  if (!estado.grupos) return;
  pintarPropiedades(nodos.propiedades, estado.grupos, {
    filtro: nodos.filtroPropiedades.value,
    alCopiar: async (valor) => {
      try {
        await navigator.clipboard.writeText(valor);
        avisar(nodos.aviso, 'Copiado.');
      } catch (e) { /* sin portapapeles */ }
    }
  });
}

nodos.filtroPropiedades.addEventListener('input', pintarListaPropiedades);

function refrescarBotones() {
  const hay = visor.seleccion !== null && visor.seleccion !== undefined;
  nodos.aislar.classList.toggle('activo', visor.aislado);
  nodos.rayos.classList.toggle('activo', estado.rayosX);
  nodos.transparentar.classList.toggle('activo', hay && estado.transparentes.has(visor.seleccion));
  nodos.transparentar.textContent = hay && estado.transparentes.has(visor.seleccion) ? 'Opaco' : 'Transparentar';
}

/* toque sobre el lienzo: distinguimos un toque de un giro de cámara */
let pulsacion = null;
nodos.lienzo.addEventListener('pointerdown', (ev) => {
  pulsacion = { x: ev.clientX, y: ev.clientY, t: Date.now() };
});
nodos.lienzo.addEventListener('pointerup', (ev) => {
  if (!pulsacion || !estado.cargado) { pulsacion = null; return; }
  const movido = Math.hypot(ev.clientX - pulsacion.x, ev.clientY - pulsacion.y);
  const rapido = Date.now() - pulsacion.t < 600;
  pulsacion = null;
  if (movido > 10 || !rapido) return;

  const caja = nodos.lienzo.getBoundingClientRect();
  const x = ((ev.clientX - caja.left) / caja.width) * 2 - 1;
  const y = -((ev.clientY - caja.top) / caja.height) * 2 + 1;
  if (medidor.activo) {
    medidor.tocar(x, y, ev.clientX - caja.left, ev.clientY - caja.top);
    return;
  }
  const golpe = visor.apuntar(x, y);
  if (referencias && referencias.esperando !== null) {
    referencias.tocar(golpe);
    return;
  }
  if (cortes.esperandoCara) {
    cortes.tocar(golpe);
    return;
  }
  seleccionar(golpe ? golpe.id : null);
});

/* ------------------------------------------------------------------ */
/* buscador                                                            */
/* ------------------------------------------------------------------ */

let temporizadorBusqueda = 0;
nodos.buscar.addEventListener('input', () => {
  clearTimeout(temporizadorBusqueda);
  temporizadorBusqueda = setTimeout(buscar, 180);
});

function buscar() {
  const texto = nodos.buscar.value.trim().toLowerCase();
  nodos.resultados.textContent = '';
  if (texto.length < 2) return;

  let encontrados = 0;
  for (const [id, e] of estado.elementos) {
    if (encontrados >= 60) break;
    const saco = `${e.nombre} ${e.clase} ${e.tipo} ${e.guid}`.toLowerCase();
    if (!saco.includes(texto)) continue;
    encontrados++;
    nodos.resultados.append(filaResultado({
      etiqueta: e.nombre || `${e.clase} ${id}`,
      detalle: e.clase,
      alTocar: () => {
        seleccionar(id, { callado: true });
        visor.encuadrar(id);
      }
    }));
  }
  if (!encontrados) {
    const p = document.createElement('p');
    p.className = 'vacio';
    p.textContent = 'Nada con ese nombre.';
    nodos.resultados.append(p);
  }
}

/* ------------------------------------------------------------------ */
/* botones                                                             */
/* ------------------------------------------------------------------ */

function abrirArchivo() { nodos.entrada.click(); }
nodos.abrir.addEventListener('click', abrirArchivo);
nodos.abrir2.addEventListener('click', abrirArchivo);

/* Planos DXF: se ven en 2D, con capas y medición exacta (js/dxf.js). */
let visorDxf = null;
async function abrirDxf(archivo) {
  avisar(nodos.aviso, 'Leyendo el plano DXF…', 60000);
  try {
    const geom = await leerDxf(archivo);
    if (!visorDxf) {
      visorDxf = crearVisorDxf(document.getElementById('capa-dxf'), {
        alCerrar: () => visorDxf.cerrar(),
        avisar: (t, ms) => avisar(nodos.aviso, t, ms)
      });
    }
    nodos.aviso.hidden = true;
    visorDxf.abrir(geom, archivo.name.replace(/\.dxf$/i, ''));
  } catch (e) {
    console.error(e);
    avisar(nodos.aviso, `No se ha podido abrir el DXF: ${e.message || e}`, 6000);
  }
}

/* Qué es un archivo, por el nombre o, si no lo trae (OneDrive, Drive y
   otras nubes en Android a veces lo entregan sin extensión o como
   «application/octet-stream»), por sus primeros bytes. */
async function tipoDe(archivo) {
  const nombre = (archivo.name || '').toLowerCase();
  if (nombre.endsWith('.ifc')) return 'ifc';
  if (esDxf(archivo)) return 'dxf';
  if (nombre.endsWith('.dwg')) return 'dwg';
  const cabeza = await archivo.slice(0, 4096).text().catch(() => '');
  if (/ISO-10303-21/.test(cabeza)) return 'ifc';
  if (/^AC10\d\d/.test(cabeza)) return 'dwg';
  if (/^\s*0\s*\r?\n\s*SECTION/.test(cabeza)) return 'dxf';
  return null;
}

async function abrirElegido(archivo) {
  const tipo = await tipoDe(archivo);
  if (tipo === 'dxf') return abrirDxf(archivo);
  if (tipo === 'dwg') {
    avisar(nodos.aviso, 'Los DWG no se pueden abrir aquí: en AutoCAD, Guardar como → «AutoCAD DXF» y abre el .dxf.', 7000);
    return;
  }
  if (tipo !== 'ifc') {
    avisar(nodos.aviso, `«${archivo.name || 'Ese archivo'}» no es un modelo IFC ni un plano DXF.`, 6000);
    return;
  }
  let datos;
  try {
    datos = await archivo.arrayBuffer();
  } catch (e) {
    // Archivo de la nube que no se terminó de bajar al teléfono.
    avisar(nodos.aviso, 'No se pudo leer el archivo. Si está en OneDrive o Drive, márcalo «Disponible sin conexión» (o descárgalo) y vuelve a abrirlo.', 8000);
    return;
  }
  const nombre = /\.ifc$/i.test(archivo.name || '') ? archivo.name : 'Modelo IFC.ifc';
  cargar(datos, nombre, true);
}

nodos.entrada.addEventListener('change', async () => {
  const archivo = nodos.entrada.files && nodos.entrada.files[0];
  if (!archivo) return;
  nodos.entrada.value = '';
  abrirElegido(archivo);
});

nodos.ejemplo.addEventListener('click', async () => {
  try {
    const respuesta = await fetch('./ejemplo.ifc');
    if (!respuesta.ok) throw new Error('no está en el servidor');
    cargar(await respuesta.arrayBuffer(), 'ejemplo.ifc', true);
  } catch (e) {
    avisar(nodos.aviso, `No se pudo abrir el ejemplo: ${e.message || e}`, 4000);
  }
});

addEventListener('dragover', (ev) => ev.preventDefault());
addEventListener('drop', async (ev) => {
  ev.preventDefault();
  const archivo = ev.dataTransfer && ev.dataTransfer.files[0];
  if (archivo) abrirElegido(archivo);
});

/* Colores, Cortes y Vista abren el panel más bajo: se ajustan mirando el modelo. */
const HOJAS_BAJAS = ['hoja-colores', 'hoja-cortes', 'hoja-vista'];

function hojaActiva() {
  const p = document.querySelector('.pestana.activa');
  return p && p.dataset.hoja;
}

function abrirHoja(id) {
  for (const p of document.querySelectorAll('.pestana[data-hoja]')) {
    p.classList.toggle('activa', p.dataset.hoja === id);
    if (p.dataset.hoja === id) p.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  for (const h of document.querySelectorAll('.hoja')) {
    h.classList.toggle('activa', h.id === id);
  }
  nodos.panel.classList.toggle('panel-bajo', HOJAS_BAJAS.includes(id));
  if (id === 'hoja-colores' && estado.cargado) colores.cargarClaves();
  nodos.panel.hidden = false;
  if (medidor.activo) medidor.encender(false);
  nodos.medir.classList.remove('activo');
  marcarBarra();
}

/* El botón de la barra de la hoja abierta se ve encendido; si se vuelve
   a tocar, cierra el panel. */
function alternarHoja(id) {
  if (!nodos.panel.hidden && hojaActiva() === id) cerrarPanel();
  else abrirHoja(id);
}

function cerrarPanel() {
  nodos.panel.hidden = true;
  marcarBarra();
}

function marcarBarra() {
  const abierta = !nodos.panel.hidden && hojaActiva();
  if (referencias) referencias.mostrar(abierta === 'hoja-vista');
  nodos.botonCortes.classList.toggle('activo', abierta === 'hoja-cortes' || cortes.activo);
  nodos.botonVista.classList.toggle('activo', abierta === 'hoja-vista');
  nodos.botonPanel.classList.toggle('activo', !!abierta && !HOJAS_BAJAS.includes(abierta));
}

nodos.botonPanel.addEventListener('click', () => {
  const hoja = hojaActiva();
  alternarHoja(hoja && !HOJAS_BAJAS.includes(hoja) ? hoja : 'hoja-filtros');
});
nodos.cerrarPanel.addEventListener('click', cerrarPanel);
nodos.botonCortes.addEventListener('click', () => alternarHoja('hoja-cortes'));
nodos.botonVista.addEventListener('click', () => alternarHoja('hoja-vista'));

for (const pestana of document.querySelectorAll('.pestana[data-hoja]')) {
  pestana.addEventListener('click', () => abrirHoja(pestana.dataset.hoja));
}

for (const boton of document.querySelectorAll('[data-todo]')) {
  boton.addEventListener('click', () => marcarTodas(boton.dataset.todo));
}

nodos.encuadrar.addEventListener('click', () => {
  visor.encuadrar(visor.seleccion ?? undefined);
});

nodos.incidenciaModelo.addEventListener('click', incidenciaDelElemento);
nodos.qrElemento.addEventListener('click', qrDelElemento);

nodos.aislar.addEventListener('click', () => {
  visor.aislar(!visor.aislado);
  refrescarBotones();
});

nodos.ocultar.addEventListener('click', () => {
  if (visor.seleccion === null) return;
  estado.ocultos.add(visor.seleccion);
  if (visor.aislado) visor.aislar(false);
  seleccionar(null);
  aplicar();
});

nodos.transparentar.addEventListener('click', () => {
  const id = visor.seleccion;
  if (id === null) return;
  if (estado.transparentes.has(id)) {
    estado.transparentes.delete(id);
  } else {
    // Se ve en transparente al soltarlo; mientras sigue seleccionado, resaltado.
    estado.transparentes.add(id);
    avisar(nodos.aviso, 'En transparente. Se puede tocar lo que hay detrás.');
  }
  aplicar();
});

nodos.rayos.addEventListener('click', () => {
  if (visor.seleccion === null) return;
  estado.rayosX = !estado.rayosX;
  aplicar();
});

nodos.verPropiedades.addEventListener('click', () => abrirHoja('hoja-propiedades'));
nodos.fichaCerrar.addEventListener('click', () => seleccionar(null));

nodos.todo.addEventListener('click', () => {
  estado.ocultos.clear();
  for (const p of estado.plantas.values()) p.visible = true;
  estado.sinPlanta.visible = true;
  for (const c of estado.categorias.values()) { c.visible = true; c.transparente = false; }
  estado.transparentes.clear();
  estado.rayosX = false;
  colores.mostrarTodo();
  if (visor.aislado) visor.aislar(false);
  cortes.quitar();
  marcarBarra();
  pintarFiltros();
  aplicar();
});

nodos.quitarTransparencias.addEventListener('click', quitarTransparencias);

/* ------------------------------------------------------------------ */
/* medir                                                               */
/* ------------------------------------------------------------------ */

nodos.medir.addEventListener('click', () => {
  const encender = !medidor.activo;
  if (encender) {
    cerrarPanel();
    seleccionar(null);
  }
  medidor.encender(encender);
  nodos.medir.classList.toggle('activo', encender);
});

nodos.barraMedir.addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  if (b.dataset.medir) medidor.ponerModo(b.dataset.medir);
  else if (b.dataset.accion === 'cerrar') medidor.cerrarArea();
  else if (b.dataset.accion === 'deshacer') medidor.deshacer();
  else if (b.dataset.accion === 'borrar') medidor.borrar();
  else if (b.dataset.accion === 'listo') {
    medidor.encender(false);
    nodos.medir.classList.remove('activo');
  }
});

/* ------------------------------------------------------------------ */
/* vista: fondo, transparencia, luz, aristas, rejilla, vistas rápidas  */
/* ------------------------------------------------------------------ */

const AJUSTES = 'crd-visor-ajustes';

function leerAjustes() {
  try {
    return JSON.parse(localStorage.getItem(AJUSTES)) || {};
  } catch (e) {
    return {};
  }
}

function guardarAjustes(cambios) {
  try {
    localStorage.setItem(AJUSTES, JSON.stringify({ ...leerAjustes(), ...cambios }));
  } catch (e) { /* sin almacenamiento: se pierde al cerrar */ }
}

function pintarFondos() {
  nodos.fondos.replaceChildren(...Object.entries(FONDOS).map(([clave, f]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = clave === visor.fondo ? 'fondo activo' : 'fondo';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(clave === visor.fondo));
    const muestra = document.createElement('span');
    muestra.className = 'fondo-muestra';
    muestra.style.background = f.degradado ? `linear-gradient(${f.degradado[0]}, ${f.degradado[1]})` : f.color;
    const nombre = document.createElement('span');
    nombre.textContent = f.nombre;
    b.append(muestra, nombre);
    b.addEventListener('click', () => {
      visor.ponerFondo(clave);
      guardarAjustes({ fondo: clave });
      pintarFondos();
    });
    return b;
  }));
}

async function ponerAristas(si) {
  if (si && !visor.aristas && estado.cargado) avisar(nodos.aviso, 'Calculando aristas…', 60000);
  await visor.mostrarAristas(si);
  if (si && nodos.aviso.textContent.startsWith('Calculando')) nodos.aviso.hidden = true;
}

nodos.transparencia.addEventListener('input', () => {
  const v = Number(nodos.transparencia.value);
  visor.ponerOpacidad(1 - v / 100);
  nodos.transparenciaTexto.textContent = v ? `${v} %` : 'Opaco';
});

nodos.luz.addEventListener('input', () => {
  const v = Number(nodos.luz.value);
  visor.render.toneMappingExposure = v / 100;
  nodos.luzTexto.textContent = `${v} %`;
  guardarAjustes({ luz: v });
});

nodos.verAristas.addEventListener('change', () => {
  ponerAristas(nodos.verAristas.checked);
  guardarAjustes({ aristas: nodos.verAristas.checked });
});

nodos.verRejilla.addEventListener('change', () => {
  visor.mostrarRejilla(nodos.verRejilla.checked);
  guardarAjustes({ rejilla: nodos.verRejilla.checked });
});

for (const b of document.querySelectorAll('[data-vista]')) {
  b.addEventListener('click', () => visor.vista(b.dataset.vista));
}

function aplicarAjustes() {
  const a = leerAjustes();
  if (a.fondo && FONDOS[a.fondo]) visor.ponerFondo(a.fondo);
  if (a.luz) nodos.luz.value = String(a.luz);
  visor.render.toneMappingExposure = Number(nodos.luz.value) / 100;
  nodos.luzTexto.textContent = `${nodos.luz.value} %`;
  nodos.verAristas.checked = !!a.aristas;
  nodos.verRejilla.checked = a.rejilla !== false;
  pintarFondos();
}

aplicarAjustes();

/* ------------------------------------------------------------------ */
/* realidad aumentada                                                  */
/* ------------------------------------------------------------------ */

async function prepararAR() {
  if (navegadorSinAR()) {
    // Samsung Internet / WebView: dicen que sí, pero la sesión no arranca.
    nodos.estadoAR.textContent =
      'La realidad aumentada sólo funciona en Chrome. «Ver en obra» abre esta página en Chrome (allí tendrás que abrir el modelo otra vez).';
    estado.arListo = true;
    if (estado.cargado) nodos.ar.disabled = false;
    nodos.ar.addEventListener('click', () => {
      avisar(nodos.aviso, 'Abriendo Chrome… Allí abre el modelo y pulsa «Ver en obra».', 5000);
      location.href = enlaceChrome();
    });
    return;
  }
  const disponible = await arDisponible();
  if (!disponible) {
    nodos.estadoAR.textContent =
      'Este equipo no ofrece realidad aumentada. El resto del visor funciona igual.';
    nodos.ar.disabled = true;
    nodos.ar.title = 'Realidad aumentada no disponible en este navegador';
    return;
  }
  nodos.estadoAR.textContent = 'Realidad aumentada disponible en este equipo.';
  estado.arListo = true;
  if (estado.cargado) nodos.ar.disabled = false;

  ar = new RealidadAumentada(visor, {
    capa: nodos.capaAR,
    mensaje: nodos.arMensaje,
    ficha: nodos.arFicha,
    alSeleccionar: (id) => seleccionar(id, { destino: 'ar', callado: true })
  });
  ar.alTerminar = (fallo) => {
    nodos.ar.disabled = !estado.cargado;
    cortes.ocultarAyudas(false);
    if (fallo) avisar(nodos.aviso, explicarError(fallo), 9000);
  };

  nodos.ar.addEventListener('click', async () => {
    if (!estado.cargado) {
      avisar(nodos.aviso, 'Abre primero un modelo IFC.');
      return;
    }
    try {
      nodos.ar.disabled = true;
      cerrarPanel();
      cerrarFicha();
      if (medidor.activo) { medidor.encender(false); nodos.medir.classList.remove('activo'); }
      cortes.ocultarAyudas(true);
      await ar.iniciar();
    } catch (e) {
      cortes.ocultarAyudas(false);
      nodos.ar.disabled = false;
      try { localStorage.setItem('crd-ar-error', `${new Date().toISOString()} ${e && e.name}: ${e && e.message}`); } catch (x) { /* sin memoria */ }
      avisar(nodos.aviso, explicarError(e), 9000);
    }
  });

  nodos.arSalir.addEventListener('click', () => ar.terminar());
  nodos.arRecolocar.addEventListener('click', () => ar.recolocar());
  $('ar-girar-izq').addEventListener('click', () => ar.girar(-1));
  $('ar-girar-der').addEventListener('click', () => ar.girar(1));
  $('ar-subir').addEventListener('click', () => ar.subir(1));
  $('ar-bajar').addEventListener('click', () => ar.subir(-1));
  $('ar-fino').addEventListener('click', () => ar.ponerFino(!ar.fino));
  ar.alCambiarFino = (fino) => $('ar-fino').setAttribute('aria-pressed', String(fino));
  ar.alCambiarEscala = (escala) => {
    for (const b of document.querySelectorAll('.ar-escala')) b.classList.toggle('activa', Number(b.dataset.escala) === escala);
  };
  $('ar-alinear').addEventListener('click', () => {
    const puntos = referencias.completas();
    if (!puntos) {
      ar.decir('Primero marca los 2 puntos de referencia: sal, y en «Vista» → «Ver en obra: alinear con 2 puntos» toca «Marcar».');
      return;
    }
    ar.empezarAlineacion(puntos);
  });

  for (const boton of document.querySelectorAll('.ar-escala')) {
    boton.addEventListener('click', () => {
      for (const b of document.querySelectorAll('.ar-escala')) {
        b.classList.toggle('activa', b === boton);
      }
      ar.ponerEscala(Number(boton.dataset.escala));
    });
  }
}

/* ------------------------------------------------------------------ */
/* arranque                                                            */
/* ------------------------------------------------------------------ */

async function arrancar() {
  prepararAR();

  const guardado = await leerModelo();
  if (guardado && guardado.datos) {
    nodos.portadaTexto.textContent = `Abriendo ${guardado.nombre}…`;
    cargar(guardado.datos, guardado.nombre, false);
    return;
  }

  // Un modelo incluido en la propia app (útil para el APK de Capacitor).
  try {
    const respuesta = await fetch('./modelo.ifc');
    if (respuesta.ok) {
      cargar(await respuesta.arrayBuffer(), 'modelo.ifc', false);
    }
  } catch (e) { /* no hay modelo incluido: se abre desde el teléfono */ }
}

if ('serviceWorker' in navigator) {
  addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

arrancar();
