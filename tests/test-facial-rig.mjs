import {FacialRig} from '../src/facial-rig.js';
import assert from 'node:assert/strict';
const rig=new FacialRig(()=>.5);
let blinkSeen=false,mouthSeen=false,gazeSeen=false;
rig.talk(2);
for(let i=0;i<600;i++){
  const face=rig.update(1/60,{pointer:{x:.7,y:-.2},hover:true});
  if(face.blinkLeft>.9)blinkSeen=true;
  if(face.mouthOpen>.15)mouthSeen=true;
  if(face.gazeX>.3)gazeSeen=true;
  for(const key of ['blinkLeft','blinkRight','smile','mouthOpen','brow'])assert.ok(face[key]>=0&&face[key]<=1);
  assert.ok(Object.values(face).filter(v=>typeof v==='number').every(Number.isFinite));
}
assert.ok(blinkSeen,'Automatic eyelids must close completely');
assert.ok(mouthSeen,'Speech must animate the mouth independently');
assert.ok(gazeSeen,'Irises must track the pointer');
assert.ok(rig.params.mouthOpen<.001,'Mouth must settle after speech');
rig.act('wink',2);
for(let i=0;i<40;i++)rig.update(1/60);
assert.ok(rig.params.blinkRight>.9&&rig.params.blinkLeft<.1,'Winking must affect one eye independently');
rig.act('happy',3);
for(let i=0;i<60;i++)rig.update(1/60);
assert.ok(rig.params.smile>.8,'Head pats must produce a facial smile');
for(let i=0;i<400;i++)rig.update(1/60,{concerned:true});
assert.ok(rig.params.brow>.7&&rig.params.smile<.1,'System concern should affect the brows');
assert.ok(Math.abs(rig.params.hair)<.01,'Hair motion must settle within a small range');
console.log('PASS: independent natural blinking, iris tracking, mouth articulation, wink, happy expression, concerned brows, damped hair');
