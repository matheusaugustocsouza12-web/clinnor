import * as THREE from 'https://esm.sh/three@0.169.0';
import { OrbitControls } from 'https://esm.sh/three@0.169.0/examples/jsm/controls/OrbitControls.js';

const styleUrl = new URL('./styles.css', import.meta.url);
const stylesheet = document.createElement('link');
stylesheet.rel = 'stylesheet';
stylesheet.href = styleUrl.href;
document.head.appendChild(stylesheet);

const regions = ['Testa','Glabela','Periorbital','Malar','Nasolabial','Lábios','Mento','Mandíbula','Pescoço'];
const storageKey = 'medix-face-map-ana-carvalho';

// Ponto único para trocar a malha procedural provisória por assets/face/face-humanized.glb.
function createHumanHead(scene, anatomical=false){
  const skin = new THREE.MeshPhysicalMaterial({
    color: anatomical ? 0xb87868 : 0xd0a38f,
    roughness: anatomical ? .72 : .36,
    clearcoat: anatomical ? 0 : .12,
    clearcoatRoughness: .4,
    sheen: anatomical ? 0 : .15,
    sheenColor: new THREE.Color(0xffd8c7)
  });
  const geometry = new THREE.SphereGeometry(1.72, 64, 64);
  const positions = geometry.attributes.position;
  for(let i=0;i<positions.count;i++){
    const x=positions.getX(i), y=positions.getY(i), z=positions.getZ(i);
    positions.setX(i,x*(.86 + .06*Math.max(0,-y/1.72)));
    positions.setY(i,y*1.13);
    positions.setZ(i,z*(.74 + .09*Math.pow(1-Math.abs(y/1.72),2)));
  }
  geometry.computeVertexNormals();
  const head = new THREE.Mesh(geometry, skin);
  head.userData.humanFace=true;
  scene.add(head);

  const chin = new THREE.Mesh(new THREE.SphereGeometry(.95,48,48),skin);
  chin.scale.set(.82,.9,.68); chin.position.set(0,-1.15,.18); scene.add(chin);
  [-1,1].forEach(sign=>{
    const cheek=new THREE.Mesh(new THREE.SphereGeometry(.72,32,24),skin);
    cheek.scale.set(.7,.48,.32); cheek.position.set(sign*.69,-.16,.92); scene.add(cheek);
    const eye=new THREE.Mesh(new THREE.SphereGeometry(.09,20,20),new THREE.MeshStandardMaterial({color:0x506c70}));
    eye.position.set(sign*.48,.38,1.23); scene.add(eye);
    const ear=new THREE.Mesh(new THREE.SphereGeometry(.34,24,24),skin);
    ear.scale.set(.42,1,.65); ear.position.set(sign*1.36,-.02,-.02); scene.add(ear);
  });
  const nose=new THREE.Mesh(new THREE.ConeGeometry(.28,1.05,32),skin);
  nose.rotation.x=Math.PI/2; nose.scale.set(.72,1,1); nose.position.set(0,-.05,1.18); scene.add(nose);
  const lips=new THREE.Mesh(new THREE.SphereGeometry(.34,32,16),new THREE.MeshStandardMaterial({color:0x9d5960,roughness:.48}));
  lips.scale.set(1.05,.18,.28); lips.position.set(0,-.7,1.12); scene.add(lips);
  [
    ['Frontal',0,.95,.95,.85,.18,.08],
    ['Orbicular dos olhos',-.48,.38,1.22,.2,.07,.04],
    ['Orbicular dos olhos',.48,.38,1.22,.2,.07,.04],
    ['Corrugador',-.28,.62,1.18,.22,.06,.04],
    ['Próceros',0,.68,1.17,.16,.08,.04],
    ['Nasal',0,.18,1.25,.18,.18,.05],
    ['Zigomático maior',-.68,-.2,1.08,.32,.09,.05],
    ['Zigomático menor',.68,-.2,1.08,.32,.09,.05],
    ['Orbicular da boca',0,-.62,1.19,.34,.06,.05],
    ['Mentual',0,-.92,1.12,.22,.09,.05],
    ['Masseter',-.92,-.45,.75,.28,.42,.1],
    ['Platisma',-.55,-1.2,.55,.28,.48,.08]
  ].forEach(([name,x,y,z,sx,sy,sz])=>{
    const muscle=new THREE.Mesh(new THREE.SphereGeometry(.22,20,12),new THREE.MeshStandardMaterial({color:0xb85d63,transparent:true,opacity:.82}));
    muscle.scale.set(sx*4.5,sy*4.5,sz*4.5); muscle.position.set(x,y,z); muscle.userData.anatomy=true; muscle.userData.layer='muscles'; muscle.name=name; muscle.visible=false; scene.add(muscle);
  });
  return head;
}

function createScene(container, after=false){
  const scene=new THREE.Scene();
  scene.fog=new THREE.FogExp2(0x090d19,.055);
  const camera=new THREE.PerspectiveCamera(32,1,.1,100);
  camera.position.set(0,.15,7.6);
  const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  container.appendChild(renderer.domElement);
  const controls=new OrbitControls(camera,renderer.domElement);
  controls.enableDamping=true; controls.minDistance=4.7; controls.maxDistance=11; controls.target.set(0,.05,0);
  scene.add(new THREE.HemisphereLight(0xc8d9ff,0x171c2d,2.1));
  const key=new THREE.DirectionalLight(0xffffff,3.4); key.position.set(-3,5,5); scene.add(key);
  const rim=new THREE.DirectionalLight(0x54d9ff,2.2); rim.position.set(4,1,-4); scene.add(rim);
  const head=createHumanHead(scene,false);

  if(after){
    const volume=new THREE.Mesh(
      new THREE.SphereGeometry(1.735,48,48),
      new THREE.MeshBasicMaterial({color:0xf59e0b,transparent:true,opacity:.13,wireframe:false,side:THREE.BackSide})
    );
    volume.scale.set(.865,1.135,.745); volume.position.y=.05; scene.add(volume);
  }
  const resize=()=>{
    const rect=container.getBoundingClientRect();
    camera.aspect=rect.width/Math.max(rect.height,1);
    camera.updateProjectionMatrix();
    renderer.setSize(rect.width,rect.height,false);
  };
  const observer=new ResizeObserver(resize); observer.observe(container); resize();
  return {scene,camera,renderer,controls,head,observer,after};
}

function project(world,camera,container){
  const point=world.clone().project(camera);
  return {x:(point.x*.5+.5)*container.clientWidth,y:((-point.y*.5)+.5)*container.clientHeight,visible:point.z>-1&&point.z<1};
}

export function mountFaceMap(mount){
  mount.innerHTML=`
    <div class="fm-root">
      <div class="fm-toolbar">
        <button class="fm-mode locked">Expressões</button><button class="fm-mode">Medidas</button>
        <button class="fm-mode locked">Análise de pele</button><button class="fm-mode active">Volume</button>
        <button class="fm-mode locked">Vetores</button><button class="fm-mode locked">Simulação</button>
        <button class="fm-edit">✎ Editar máscara</button>
      </div>
      <div class="fm-layout">
        <div class="fm-stage">
          <div class="fm-legend"><span>-1,2 mm</span><div class="fm-gradient"></div><span>1,2 mm</span><label>Opacidade <input id="fm-opacity" type="range" min="0" max="100" value="13"></label></div>
          <div class="fm-comparison">
            <div class="fm-side-tools"><button class="fm-tool" title="Camadas">◫</button><button class="fm-tool" title="Régua">⌖</button><button class="fm-tool" title="Copiar pontos">⧉</button></div>
            <div class="fm-view before" id="fm-before">
              <div class="fm-face-placeholder" role="img" aria-label="Superfície neutra para marcação facial">
                <span>Adicionar foto frontal</span>
                <small>Use uma imagem do paciente para marcar os pontos</small>
              </div>
              <div class="fm-view-title">Paciente</div>
              <div class="fm-view-switch"><button class="active" data-face-view="human">Rosto humanizado</button><button data-face-view="anatomy">Anatomia 3D</button></div>
              <label class="fm-photo-upload">Trocar foto<input id="fm-photo-input" type="file" accept="image/*"></label>
              <div class="fm-anatomy-panel" id="fm-anatomy-panel">
                <div class="fm-anatomy-layer"><label>Pele</label><input type="checkbox" checked><input type="range" min="0" max="100" value="94"></div>
                <div class="fm-anatomy-layer"><label>Músculos</label><input type="checkbox" checked><input type="range" min="0" max="100" value="100"></div>
                <div class="fm-anatomy-layer"><label>Gordura</label><input type="checkbox"><input type="range" min="0" max="100" value="75"></div>
                <div class="fm-anatomy-layer"><label>Vasos e nervos</label><input type="checkbox"><input type="range" min="0" max="100" value="90"></div>
                <div class="fm-anatomy-layer"><label>Crânio</label><input type="checkbox"><input type="range" min="0" max="100" value="100"></div>
              </div>
              <div class="fm-anatomy-tooltip" id="fm-anatomy-tooltip"></div>
              <svg class="fm-anatomy-overlay" viewBox="0 0 100 100" aria-hidden="true">
                <g class="fm-anatomy-muscles">
                  <ellipse cx="32" cy="42" rx="11" ry="3" transform="rotate(12 32 42)" />
                  <ellipse cx="68" cy="42" rx="11" ry="3" transform="rotate(-12 68 42)" />
                  <ellipse cx="50" cy="30" rx="8" ry="3" />
                  <ellipse cx="50" cy="58" rx="17" ry="4" transform="rotate(-2 50 58)" />
                  <ellipse cx="30" cy="68" rx="10" ry="5" transform="rotate(-16 30 68)" />
                  <ellipse cx="70" cy="68" rx="10" ry="5" transform="rotate(16 70 68)" />
                  <path d="M28 24 C38 17 62 17 72 24" />
                  <path d="M50 35 C47 45 47 49 50 52" />
                </g>
                <g class="fm-anatomy-nerves">
                  <path d="M50 24 C50 45 40 58 48 78" />
                  <path d="M50 24 C50 45 60 58 52 78" />
                  <path d="M38 43 C28 48 28 58 36 64" />
                  <path d="M62 43 C72 48 72 58 64 64" />
                </g>
              </svg>
            </div>
          </div>
          <div class="fm-bottom"><button class="fm-btn" id="fm-view-front">Frontal</button><button class="fm-btn" id="fm-view-three">3/4</button><button class="fm-btn" id="fm-view-profile">Perfil</button></div>
          <div class="fm-mode-message" id="fm-mode-message" hidden></div>
        </div>
        <aside class="fm-panel">
          <h3>Ponto de aplicação</h3>
          <div class="fm-actions"><button class="fm-btn" id="fm-undo" title="Desfazer">↶</button><button class="fm-btn" id="fm-redo" title="Refazer">↷</button><button class="fm-btn" id="fm-import">Importar</button></div>
          <div id="fm-form" style="margin-top:12px"></div>
          <div class="fm-total"><div><b id="fm-product-total">0 ml</b><span>Volume total</span></div><div><b id="fm-point-count">0</b><span>Pontos marcados</span></div></div>
          <div id="fm-point-list" style="margin-top:14px"></div>
          <div class="fm-actions" style="margin-top:14px"><button class="fm-btn primary" id="fm-save">Salvar mapa</button><button class="fm-btn" id="fm-pdf">Gerar PDF</button><button class="fm-btn" id="fm-budget">Orçamento</button></div>
        </aside>
      </div>
    </div>`;

  const before=document.getElementById('fm-before');
  const beforeScene=createScene(before,false);
  let points=loadPoints();
  let history=[]; let future=[]; let selectedId=null; let swapped=false;
  const form=document.getElementById('fm-form');

  const snapshot=()=>JSON.stringify(points);
  const regionFromPoint=(x,y)=>{
    if(y>.55)return 'Testa';
    if(y>.2)return 'Glabela';
    if(Math.abs(x)<.5&&y>.15)return 'Periorbital';
    if(Math.abs(x)>.45&&y>-.25)return 'Malar';
    if(Math.abs(x)<.55&&y<-.12)return 'Nasolabial';
    if(y<-.55)return y<-.95?'Mento':'Lábios';
    return 'Face';
  };
  const commit=()=>{
    history.push(snapshot()); if(history.length>50)history.shift(); future=[];
  };
  function loadPoints(){
    try{return JSON.parse(localStorage.getItem(storageKey)||'[]')}catch{return[]}
  }
  function persist(){localStorage.setItem(storageKey,JSON.stringify(points)); renderSummary();}
  function renderForm(){
    const p=points.find(x=>x.id===selectedId);
    if(!p){form.innerHTML='<div class="fm-empty">Clique sobre o rosto para adicionar um ponto.<br>Use Delete para excluir o ponto selecionado.</div>'; return;}
    const options=arr=>arr.map(v=>`<option ${v===p[arr===regions?'regiao':'x']?'selected':''}>${v}</option>`).join('');
    form.innerHTML=`
      <div class="fm-field"><label>Produto</label><select data-field="produto">${['Ácido hialurônico','Toxina botulínica','Bioestimulador','Outro'].map(v=>`<option ${v===p.produto?'selected':''}>${v}</option>`).join('')}</select></div>
      <div class="fm-field"><label>Quantidade</label><input data-field="quantidade" type="number" min="0" step="0.01" value="${p.quantidade}"></div>
      <div class="fm-field"><label>Unidade</label><select data-field="unidade">${['ml','U'].map(v=>`<option ${v===p.unidade?'selected':''}>${v}</option>`).join('')}</select></div>
      <div class="fm-field"><label>Profundidade</label><select data-field="profundidade">${['Intradérmica','Subcutânea','Supraperióstea'].map(v=>`<option ${v===p.profundidade?'selected':''}>${v}</option>`).join('')}</select></div>
      <div class="fm-field"><label>Técnica</label><select data-field="tecnica">${['Bolus','Retroinjeção','Leque','Cânula'].map(v=>`<option ${v===p.tecnica?'selected':''}>${v}</option>`).join('')}</select></div>
      <div class="fm-field"><label>Região</label><select data-field="regiao">${regions.map(v=>`<option ${v===p.regiao?'selected':''}>${v}</option>`).join('')}<option ${!regions.includes(p.regiao)?'selected':''}>Face</option></select></div>
      <div class="fm-field"><label>Observação</label><textarea data-field="observacao">${p.observacao||''}</textarea></div>
      <div class="fm-actions"><button class="fm-btn" id="fm-delete">Excluir</button><button class="fm-btn" id="fm-new">Novo</button><button class="fm-btn primary" id="fm-save-point">Salvar</button></div>`;
    form.querySelectorAll('[data-field]').forEach(el=>el.addEventListener('input',()=>{p[el.dataset.field]=el.dataset.field==='quantidade'?Number(el.value):el.value;persist();renderMarkers();}));
    document.getElementById('fm-delete').onclick=removeSelected;
    document.getElementById('fm-new').onclick=()=>newPoint(.1,.1,1.25);
    document.getElementById('fm-save-point').onclick=saveToHistory;
  }
  function renderSummary(){
    const ml=points.filter(p=>p.unidade==='ml').reduce((sum,p)=>sum+Number(p.quantidade||0),0);
    document.getElementById('fm-product-total').textContent=`${ml.toFixed(2)} ml`;
    document.getElementById('fm-point-count').textContent=points.length;
    document.getElementById('fm-point-list').innerHTML=points.length?'':'<div class="fm-empty">Nenhum ponto cadastrado.</div>';
  }
  function newPoint(x,y,z=1.25){
    commit();
    const p={id:crypto.randomUUID(),x,y,z,produto:'Ácido hialurônico',quantidade:.05,unidade:'ml',profundidade:'Subcutânea',tecnica:'Bolus',regiao:regionFromPoint(x,y),observacao:'',loteId:'',criadoPor:'Dra. Ana Lima',data:new Date().toISOString()};
    points.push(p); selectedId=p.id; persist();renderForm();renderMarkers();
  }
  function removeSelected(){
    if(!selectedId)return; commit(); points=points.filter(p=>p.id!==selectedId); selectedId=null; persist();renderForm();renderMarkers();
  }
  function renderMarkers(){
    [before].forEach(container=>{
      container.querySelectorAll('.fm-marker').forEach(el=>el.remove());
      const scene=beforeScene;
      points.forEach(p=>{
        const marker=document.createElement('button');
        marker.className='fm-marker'+(p.id===selectedId?' selected':'');
        marker.innerHTML=`<span>${Number(p.quantidade||0).toLocaleString('pt-BR',{maximumFractionDigits:2})} ${p.unidade}</span>`;
        marker.onpointerdown=e=>{e.stopPropagation();selectedId=p.id;renderForm();renderMarkers()};
        container.appendChild(marker);
        const pos=project(new THREE.Vector3(p.x,p.y,p.z),scene.camera,container);
        marker.style.left=`${pos.x}px`; marker.style.top=`${pos.y}px`; marker.style.display=pos.visible?'':'none';
      });
    });
  }
  function addOnClick(container,scene){
    container.addEventListener('click',e=>{
      if(e.target.classList.contains('fm-marker'))return;
      if(e.target.classList.contains('fm-face-placeholder')){
        const rect=container.getBoundingClientRect();
        const x=((e.clientX-rect.left)/rect.width-.5)*1.45;
        const y=(.5-(e.clientY-rect.top)/rect.height)*2;
        newPoint(Math.max(-1.3,Math.min(1.3,x)),Math.max(-1.4,Math.min(1.4,y)),1.25);
        return;
      }
      const rect=container.getBoundingClientRect();
      const ndc=new THREE.Vector2(((e.clientX-rect.left)/rect.width)*2-1,-((e.clientY-rect.top)/rect.height)*2+1);
      const ray=new THREE.Raycaster(); ray.setFromCamera(ndc,scene.camera);
      const hit=ray.intersectObject(scene.head)[0];
      if(hit)newPoint(hit.point.x,hit.point.y,hit.point.z);
    });
  }
  addOnClick(before,beforeScene);
  function saveToHistory(){
    persist();
    const historyElement=document.querySelector('[data-patient-panel="historico"]');
    if(historyElement)historyElement.insertAdjacentHTML('afterbegin','<div class="ali"><div class="alic" style="background:rgba(6,182,212,.1)">🗺️</div><div class="alit">Mapa facial 3D atualizado com <strong>'+points.length+' pontos</strong></div><div class="altime">Agora</div></div>');
  }
  document.getElementById('fm-save').onclick=saveToHistory;
  document.getElementById('fm-pdf').onclick=()=>window.print();
  document.getElementById('fm-budget').onclick=()=>{window.dispatchEvent(new CustomEvent('medix-face-map-budget',{detail:points}));};
  document.getElementById('fm-import').onclick=()=>{
    const input=document.createElement('input');input.type='file';input.accept='.json,.csv';
    input.onchange=()=>alert('Arquivo selecionado. A importação JSON/CSV será aplicada ao próximo volume.');
    input.click();
  };
  document.getElementById('fm-undo').onclick=()=>{if(!history.length)return;future.push(snapshot());points=JSON.parse(history.pop());persist();selectedId=null;renderForm();renderMarkers()};
  document.getElementById('fm-redo').onclick=()=>{if(!future.length)return;history.push(snapshot());points=JSON.parse(future.pop());persist();selectedId=null;renderForm();renderMarkers()};
  document.addEventListener('keydown',e=>{if(e.key==='Delete')removeSelected();});
  document.getElementById('fm-opacity').oninput=e=>{
    before.querySelector('.fm-face-placeholder').style.opacity=1-Number(e.target.value)/400;
  };
  function setView(position,target=new THREE.Vector3(0,.05,0)){
    beforeScene.camera.position.copy(position);beforeScene.controls.target.copy(target);beforeScene.controls.update();
  }
  document.getElementById('fm-view-front').onclick=()=>setView(new THREE.Vector3(0,.15,7.6));
  document.getElementById('fm-view-three').onclick=()=>setView(new THREE.Vector3(2.8,.15,6.8));
  document.getElementById('fm-view-profile').onclick=()=>setView(new THREE.Vector3(7.5,.15,.15));
  document.querySelectorAll('.fm-mode:not(.locked)').forEach(button=>button.onclick=()=>{
    document.querySelectorAll('.fm-mode').forEach(b=>b.classList.remove('active'));button.classList.add('active');
    if(button.textContent.trim()!=='Volume'){const msg=document.getElementById('fm-mode-message');msg.textContent='Modo '+button.textContent.trim()+'. Em breve.';msg.hidden=false}else document.getElementById('fm-mode-message').hidden=true;
  });
  document.querySelectorAll('.fm-mode.locked').forEach(button=>button.onclick=()=>{const msg=document.getElementById('fm-mode-message');msg.textContent=button.textContent.trim()+' — em breve.';msg.hidden=false});
  document.querySelectorAll('[data-face-view]').forEach(button=>button.onclick=()=>{
    document.querySelectorAll('[data-face-view]').forEach(item=>item.classList.remove('active'));
    button.classList.add('active');
    mount.querySelector('.fm-root').classList.toggle('anatomy',button.dataset.faceView==='anatomy');
    before.querySelector('.fm-anatomy-overlay').classList.toggle('visible',button.dataset.faceView==='anatomy');
    beforeScene.scene.traverse(object=>{
      if(object.userData.anatomy) object.visible=button.dataset.faceView==='anatomy';
    });
  });
  document.getElementById('fm-photo-input').onchange=e=>{
    const file=e.target.files?.[0];
    if(!file)return;
    const reader=new FileReader();
    reader.onload=()=>{
      const placeholder=before.querySelector('.fm-face-placeholder');
      placeholder.style.backgroundImage=`url("${reader.result}")`;
      placeholder.classList.add('has-photo');
    };
    reader.readAsDataURL(file);
  };
  document.querySelectorAll('.fm-anatomy-layer input[type="checkbox"]').forEach(checkbox=>{
    checkbox.onchange=()=>{
      const label=checkbox.closest('.fm-anatomy-layer').querySelector('label').textContent;
      if(label==='Músculos')beforeScene.scene.traverse(object=>{
        if(object.userData.anatomy)object.visible=checkbox.checked;
      });
    };
  });
  let frame;function animate(){frame=requestAnimationFrame(animate);beforeScene.controls.update();beforeScene.renderer.render(beforeScene.scene,beforeScene.camera);renderMarkers();}
  animate();renderForm();renderSummary();renderMarkers();
  mount._faceMapDispose=()=>{
    cancelAnimationFrame(frame);beforeScene.observer.disconnect();beforeScene.renderer.dispose();beforeScene.renderer.domElement.remove();
  };
}
