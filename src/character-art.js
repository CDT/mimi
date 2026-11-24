import * as THREE from 'three';
import {motionAt,vertexShader,fragmentShader} from './art-motion.js';
import {FacialRig} from './facial-rig.js';
import {geminiFaceFragmentShader} from './gemini-face-shader.js';

const stage=document.getElementById('pet'),viewport=document.getElementById('character-viewport');
const fallback=document.getElementById('original-character');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const imageURL=fallback.getAttribute('src');
const pointer={x:0,y:0},target={x:0,y:0};
const facialRig=new FacialRig();
let hovering=false;
let portrait=false;
let renderer,material,camera,scene,ready=false,lastData,action='idle',until=0,startTime=0;
let time=0,lastTime=performance.now(),active=true,pauseStart=0,base='idle',down=null;
const now=()=>performance.now();
const paused=()=>document.body.classList.contains('paused');
function say(text,label){document.getElementById('speech').textContent=text;document.getElementById('mood').textContent=label;}
function act(next,duration=4000){
  action=next;until=now()+duration;startTime=time;stage.dataset.action=next;
  facialRig.act(next,duration/1000);
  document.dispatchEvent(new CustomEvent('character-interaction',{detail:{duration}}));
  if(next==='greet')say('Hello. I’m here, keeping an eye on the server for you.','A little greeting');
  if(next==='wink')say('A little wink, just for you. ♡','Winking at you');
  if(next==='happy'){
    say('Thank you for keeping me company. ♡','Happy to see you');
    for(let i=0;i<3;i++){
      const heart=document.createElement('span');heart.className='art-heart';heart.textContent='♡';
      heart.style.setProperty('--offset',`${(i-1)*22}px`);heart.style.animationDelay=`${i*.13}s`;
      heart.setAttribute('aria-hidden','true');stage.append(heart);setTimeout(()=>heart.remove(),1900);
    }
  }
  if(next==='thinking')say(lastData?`CPU ${lastData.cpu.percent.toFixed(1)}%, memory ${lastData.ram.percent.toFixed(1)}%, storage ${lastData.disk.percent.toFixed(1)}%. ${base==='concerned'?'A little busy right now.':'Everything looks comfortable.'}`:'I’m waiting for the next server reading.','Checking the system');
}
window.MimiCharacter={act,update(data){lastData=data;base=data.cpu.percent>80||data.ram.percent>85||data.disk.percent>90?'concerned':'idle';},
  disconnected(){base='concerned';},isInteracting(){return facialRig.isInteracting();},
  getState(){return{engine:'original artwork + independent facial layers',ready,action:stage.dataset.action,
    image:imageURL,time,portrait,paused:paused(),vertices:97*161,face:{...facialRig.params}};}};

function resize(){
  const w=Math.max(1,viewport.clientWidth),h=Math.max(1,viewport.clientHeight),aspect=w/h;
  renderer.setSize(w,h,false);
  const imageAspect=material.uniforms.imageAspect.value;
  const viewHeight=portrait?Math.max(.48,.26/aspect*1.08):Math.max(1.075,imageAspect/aspect*1.075);
  camera.left=-aspect*viewHeight/2;camera.right=aspect*viewHeight/2;
  camera.top=viewHeight/2;camera.bottom=-viewHeight/2;camera.updateProjectionMatrix();
  camera.position.y=portrait?.28:0;
}
function draw(timestamp){
  const dt=Math.min((timestamp-lastTime)/1000,.05);lastTime=timestamp;
  if(!active||document.hidden)return;
  if(!paused()){
    time+=dt;
    const face=facialRig.update(dt,{pointer:target,hover:hovering,concerned:base==='concerned',reduced:reduced.matches});
    const current=face.action==='idle'&&base==='concerned'?'thinking':face.action;stage.dataset.action=current;
    const blend=1-Math.exp(-dt*5);
    pointer.x+=(target.x-pointer.x)*blend;pointer.y+=(target.y-pointer.y)*blend;
    const values=motionAt(time,current,face.age,{x:face.headX,y:face.headY},reduced.matches);
    values.headAngle=face.headAngle+(current==='greet'?values.headAngle*.5:0);
    values.wind=face.hair;values.flow=0;
    for(const [key,value] of Object.entries(values))material.uniforms[key].value=value;
    for(const key of ['blinkLeft','blinkRight','smile','mouthOpen','viseme','brow','gazeX','gazeY'])material.uniforms[key].value=face[key];
  }
  renderer.render(scene,camera);
}
async function start(){
  try{
    renderer=new THREE.WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'});
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.outputColorSpace=THREE.SRGBColorSpace;
    renderer.setClearColor(0xffffff,0);renderer.domElement.setAttribute('aria-label','Original Gemini-chan illustration, continuously animated');
    viewport.append(renderer.domElement);
    const loader=new THREE.TextureLoader();
    const texture=await loader.loadAsync(imageURL);
    texture.colorSpace=THREE.SRGBColorSpace;
    texture.generateMipmaps=true;
    const uniforms={illustration:{value:texture},imageAspect:{value:texture.image.width/texture.image.height}};
    uniforms.referenceSize={value:new THREE.Vector2(279,500)};
    for(const key of ['blinkLeft','blinkRight','smile','mouthOpen','viseme','brow','gazeX','gazeY'])uniforms[key]={value:facialRig.params[key]};
    for(const [key,value] of Object.entries(motionAt(0)))uniforms[key]={value};
    material=new THREE.ShaderMaterial({uniforms,vertexShader,fragmentShader:geminiFaceFragmentShader,transparent:false,depthTest:false,depthWrite:false});
    const geometry=new THREE.PlaneGeometry(1,1,96,160);
    scene=new THREE.Scene();scene.add(new THREE.Mesh(geometry,material));
    camera=new THREE.OrthographicCamera(-1,1,1,-1,.01,5);camera.position.z=1;
    resize();new ResizeObserver(resize).observe(viewport);
    ready=true;stage.dataset.ready='true';fallback.hidden=true;
    renderer.setAnimationLoop(draw);
  }catch(error){
    // Exact original art remains visible even when this browser lacks WebGL.
    viewport.hidden=true;fallback.hidden=false;stage.dataset.ready='fallback';
    console.warn('Original-art animation renderer unavailable:',error);
  }
}
stage.addEventListener('pointermove',event=>{
  if(event.pointerType==='touch')return;hovering=true;const r=stage.getBoundingClientRect();
  target.x=THREE.MathUtils.clamp((event.clientX-r.left)/r.width*2-1,-1,1);
  target.y=THREE.MathUtils.clamp((event.clientY-r.top)/r.height*2-1,-1,1);
});
stage.addEventListener('pointerleave',()=>{target.x=target.y=0;hovering=false;});
stage.addEventListener('pointerdown',event=>{down={x:event.clientX,y:event.clientY};});
stage.addEventListener('click',event=>{
  if(event.detail===0){act('greet');return;}
  if(down&&Math.hypot(event.clientX-down.x,event.clientY-down.y)>8)return;
  const rect=stage.getBoundingClientRect();
  act((event.clientY-rect.top)/rect.height<.3?'happy':'greet');
});
document.querySelectorAll('[data-character-action]').forEach(button=>button.addEventListener('click',()=>{
  if(button.dataset.characterAction==='portrait'){
    portrait=!portrait;button.textContent=portrait?'Full body':'Portrait';button.setAttribute('aria-pressed',String(portrait));
    if(ready)resize();return;
  }
  act(button.dataset.characterAction);
}));
document.querySelectorAll('[data-metric]').forEach(button=>button.addEventListener('click',()=>{action='thinking';until=now()+8000;startTime=time;facialRig.act('thinking',8);}));
document.getElementById('motion').addEventListener('click',()=>{
  if(paused())pauseStart=now();else if(pauseStart){until+=now()-pauseStart;pauseStart=0;}
});
new IntersectionObserver(entries=>{active=entries[0].isIntersecting;lastTime=now();}).observe(stage);
document.addEventListener('visibilitychange',()=>{lastTime=now();});
new MutationObserver(()=>{
  const length=document.getElementById('speech').textContent.length;
  facialRig.talk(THREE.MathUtils.clamp(length/32,1.2,3.4));
}).observe(document.getElementById('speech'),{childList:true,subtree:true,characterData:true});
start();
