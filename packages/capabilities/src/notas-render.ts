// Superficie de COMENTARIOS Y ANOTACIONES dentro de un PI servido (vergis#84).
//
// En el PI vivo se COMENTA y se crea un REPORTE; no se anota. La bandeja trae una sección propia con
// dos controles y nada más, gobernados por un único contexto que el server inyecta
// (`NotasRenderContext`):
//  1. «Crear reporte» — congela la vista actual tal como se ve, para anotarla en `/reportes/<id>`.
//  2. «Comentar el PI» — abre el hilo del PI (la conversación de todos sobre este PI), con el número
//     de comentarios como insignia.
//
// La tabla del PI no lleva marcadores por fila ni acción por registro: el comentario es del PI.
// Nada de esto lee ni escribe dato de negocio: el motor jamás lee una nota.

import { escapeHtml } from './markdown'

/** Lo que la sección de la bandeja necesita saber para este render. */
export interface NotasRenderContext {
  /** `POST` — congela un reporte de la vista actual. */
  crearReporteUrl: string
  /** `POST` crea un comentario en el hilo del PI · `GET` lee el hilo. */
  comentariosUrl: string
  /** Dónde viven los reportes del usuario (el enlace de descubrimiento tras crear uno). */
  reportesUrl: string
  /** Cuántos comentarios tiene hoy el hilo del PI (la insignia). */
  comentarios?: number
  /** Token CSRF de la identidad del render. */
  csrf: string
  /** Recorte vigente: viaja en cada escritura para que el reporte congele LO QUE SE VE y el
   *  comentario registre su contexto de lectura. */
  page?: string
  ctx?: Record<string, string | string[]>
  /** Fecha del dato de la página servida (ISO): el comentario la guarda como contexto de lectura. */
  watermark?: string
}

/**
 * Llave de negocio de las filas de una tabla. Mira ya no la emite —el comentario es del PI, no de un
 * registro—; se conserva porque los reportes congelados con versiones anteriores la traen en su árbol
 * y su render no debe cambiar. No se dibuja marcador ni acción con ella.
 */
export interface TablaAncla {
  dataset: string
  /** Entidad gobernada normalizada (`schema.tabla`). */
  entity: string
  /** Columnas del dataset que componen la llave. */
  key: string[]
  display?: string
  /** Conteo heredado del árbol congelado; no se usa para dibujar nada. */
  comentarios: Record<string, { count: number; porCampo: Record<string, number> }>
}

/**
 * Llave canónica de una fila (columnas ordenadas, valores coercionados a texto). La usa el render de
 * los árboles congelados que todavía traen `ancla`.
 */
export function llaveCanonicaDeFila(row: Record<string, unknown>, key: string[]): string {
  const cols = [...key].sort()
  return `{${cols.map((k) => `${JSON.stringify(k)}:${JSON.stringify(row[k] == null ? '' : String(row[k]))}`).join(',')}}`
}

/** Sección de la BANDEJA: «Crear reporte» y «Comentar el PI», y nada más. */
export function renderNotasTraySection(comentarios = 0): string {
  const n = Number.isFinite(comentarios) && comentarios > 0 ? Math.trunc(comentarios) : 0
  return (
    `<div class="faceta vt-notas-kit">` +
    `<div class="faceta-title">Reportes y comentarios</div>` +
    `<div class="notas-actions">` +
    `<button type="button" class="notas-crear-reporte" title="Crear reporte: congela esta vista tal como se ve, para anotarla">Crear reporte</button>` +
    `<button type="button" class="notas-comentar-pi" title="Comentar el PI: la conversación de todos sobre este PI">Comentar el PI` +
    `<span class="notas-badge" aria-label="${n} comentario${n === 1 ? '' : 's'}">${n}</span></button>` +
    `</div>` +
    `<div class="notas-msg" role="status" aria-live="polite"></div>` +
    `<div class="notas-hilo-pi" hidden></div>` +
    `</div>`
  )
}

export const NOTAS_CSS = `
.tray .vt-notas-kit .notas-actions{display:flex;gap:8px;flex-wrap:wrap}
.tray .vt-notas-kit button{background:var(--card,#f8fafc);color:var(--fg,#1f2937);border:1px solid var(--border,#e2e8f0);border-radius:7px;padding:7px 14px;font-size:12.5px;font-family:inherit;cursor:pointer}
.tray .vt-notas-kit button:hover{border-color:var(--green,#2563eb);color:var(--green,#2563eb)}
.tray .vt-notas-kit .notas-badge{display:inline-block;margin-left:7px;min-width:18px;padding:0 5px;border-radius:9px;background:var(--border,#e2e8f0);color:var(--fg,#1f2937);font-size:11px;line-height:18px;text-align:center}
.tray .notas-msg{margin-top:9px;font-size:11.5px;color:var(--fg-dim,#64748b);line-height:1.45}
.tray .notas-msg a{color:var(--green,#2563eb)}
.tray .notas-hilo-pi{margin-top:10px;font-size:12.5px}
.tray .notas-hilo-pi .notas-lista{max-height:320px;overflow:auto;margin:0 0 9px}
.tray .notas-hilo-pi .notas-item{padding:7px 0;border-top:1px solid var(--border,#e2e8f0)}
.tray .notas-hilo-pi .notas-item.resp{margin-left:16px}
.tray .notas-hilo-pi .notas-item:first-child{border-top:none}
.tray .notas-hilo-pi .notas-meta{font-size:10.5px;color:var(--fg-dim,#94a3b8);margin-bottom:2px}
.tray .notas-hilo-pi .notas-vacia{color:var(--fg-dim,#94a3b8)}
.tray .notas-hilo-pi .notas-acc{display:flex;gap:8px;margin-top:3px}
.tray .notas-hilo-pi .notas-acc button{padding:1px 6px;font-size:11px;border:none;background:none;color:var(--fg-dim,#94a3b8)}
.tray .notas-hilo-pi textarea{width:100%;box-sizing:border-box;min-height:60px;background:var(--bg,#fff);color:var(--fg,#1f2937);border:1px solid var(--border,#e2e8f0);border-radius:7px;padding:7px 9px;font:inherit;font-size:12.5px;resize:vertical}
.tray .notas-hilo-pi .notas-err{color:var(--red,#dc2626);font-size:11.5px}
`

/**
 * Runtime de la sección. Lee el contexto de `script#vergis-notas` y cablea «Crear reporte» y el hilo
 * del PI (leer, comentar, responder, editar y borrar lo propio).
 */
export const NOTAS_RUNTIME_SOURCE: string = `(function(){
var cfgEl=document.getElementById('vergis-notas'); if(!cfgEl) return;
var CFG=JSON.parse(cfgEl.textContent||'{}');
function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function post(url, body){
  var payload={}; for(var k in body) payload[k]=body[k];
  payload._csrf=CFG.csrf; payload.page=CFG.page; payload.ctx=CFG.ctx; payload.watermark=CFG.watermark;
  return fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})
    .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(j){
      if(!r.ok) throw new Error((j&&j.error)||('Error '+r.status));
      return j;
    }); });
}
function fecha(iso){ try{ return new Date(iso).toLocaleString('es-CL',{dateStyle:'short',timeStyle:'short'}); }catch(e){ return iso||''; } }
function dia(iso){ try{ return new Date(iso).toLocaleDateString('es-CL',{day:'2-digit',month:'2-digit'}).replace(/\\//g,'-'); }catch(e){ return iso||''; } }

var kit=document.querySelector('.vt-notas-kit'); if(!kit) return;
var msg=kit.querySelector('.notas-msg');
function aviso(html){ if(msg) msg.innerHTML=html; }

// ── Crear reporte ───────────────────────────────────────────────────────────────────────────
kit.querySelector('.notas-crear-reporte').addEventListener('click', function(){
  aviso('Congelando la vista…');
  post(CFG.crearReporteUrl,{}).then(function(j){
    aviso('Reporte creado. <a href="'+esc(CFG.reportesUrl)+'/'+esc(j.id)+'">Abrirlo para anotar</a> · <a href="'+esc(CFG.reportesUrl)+'">Mis reportes</a>');
  }).catch(function(e){ aviso('<span class="notas-err">No se pudo crear el reporte: '+esc(e.message)+'</span>'); });
});

// ── Comentar el PI: el hilo ─────────────────────────────────────────────────────────────────
var hilo=kit.querySelector('.notas-hilo-pi');
var badge=kit.querySelector('.notas-badge');
var yo=null;
function pintar(j){
  yo=j.yo||null;
  var notas=j.notas||[];
  if(badge){ badge.textContent=String(notas.length); }
  var porId={}; notas.forEach(function(n){ porId[n.id]=n; });
  var lista=notas.length ? notas.map(function(n){
    var ctx=n.watermark ? ' · escrito sobre el dato del '+esc(dia(n.watermark)) : '';
    var mio=yo && n.autor===yo;
    return '<div class="notas-item'+(n.parentId?' resp':'')+'" data-id="'+esc(n.id)+'"><div class="notas-meta">'+esc(n.autor)+' · '+esc(fecha(n.createdAt))+(n.editedAt?' · editado':'')+ctx+(n.page?' · vista '+esc(n.page):'')+'</div>'+
      esc(n.contenido||'(comentario retirado)')+
      '<div class="notas-acc"><button type="button" data-acc="responder">Responder</button>'+(mio?'<button type="button" data-acc="editar">Editar</button><button type="button" data-acc="borrar">Borrar</button>':'')+'</div></div>';
  }).join('') : '<div class="notas-vacia">Nadie ha comentado este PI todavía.</div>';
  hilo.innerHTML='<div class="notas-lista">'+lista+'</div>'+
    '<div class="notas-target"></div><textarea placeholder="Escribe un comentario sobre este PI…" aria-label="Comentario"></textarea>'+
    '<div class="notas-actions"><button type="button" class="notas-enviar">Comentar</button><button type="button" class="notas-cerrar">Cerrar</button></div><div class="notas-err"></div>';
  var parentId=null;
  var target=hilo.querySelector('.notas-target');
  var err=hilo.querySelector('.notas-err');
  hilo.querySelector('.notas-cerrar').addEventListener('click', function(){ hilo.hidden=true; });
  hilo.querySelector('.notas-enviar').addEventListener('click', function(){
    var ta=hilo.querySelector('textarea'); var texto=(ta.value||'').trim(); if(!texto) return;
    err.textContent='';
    post(CFG.comentariosUrl,{contenido:texto, parentId:parentId||undefined}).then(cargar).catch(function(e){ err.textContent=e.message; });
  });
  Array.prototype.forEach.call(hilo.querySelectorAll('.notas-item'), function(it){
    var id=it.getAttribute('data-id');
    Array.prototype.forEach.call(it.querySelectorAll('[data-acc]'), function(b){
      b.addEventListener('click', function(){
        var acc=b.getAttribute('data-acc');
        if(acc==='responder'){ parentId=id; target.textContent='Respondiendo a '+((porId[id]||{}).autor||''); hilo.querySelector('textarea').focus(); return; }
        if(acc==='borrar'){ if(!confirm('¿Borrar este comentario?')) return; post(CFG.comentariosUrl+'/'+encodeURIComponent(id)+'/borrar',{}).then(cargar).catch(function(e){ err.textContent=e.message; }); return; }
        if(acc==='editar'){ var t=prompt('Editar comentario', (porId[id]||{}).contenido||''); if(t==null||!t.trim()) return; post(CFG.comentariosUrl+'/'+encodeURIComponent(id)+'/editar',{contenido:t.trim()}).then(cargar).catch(function(e){ err.textContent=e.message; }); }
      });
    });
  });
}
function cargar(){
  return fetch(CFG.comentariosUrl,{headers:{accept:'application/json'}}).then(function(r){ return r.json(); })
    .then(pintar)
    .catch(function(){ hilo.innerHTML='<div class="notas-err">No se pudo leer el hilo del PI.</div>'; });
}
kit.querySelector('.notas-comentar-pi').addEventListener('click', function(){
  if(!hilo.hidden){ hilo.hidden=true; return; }
  hilo.hidden=false; hilo.innerHTML='Cargando…'; cargar();
});
})();`
