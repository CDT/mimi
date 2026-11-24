import {motionAt,vertexShader,fragmentShader} from '../src/art-motion.js';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
for(const action of ['idle','greet','happy','thinking']) {
  for(let t=0;t<8;t+=.1) {
    const values=motionAt(t,action,t,{x:1,y:-1});
    assert.ok(Object.values(values).every(Number.isFinite));
    assert.ok(Math.abs(values.headAngle)<.11,'Head movement should preserve the original drawing');
    assert.ok(Math.abs(values.wind)<=.01 && Math.abs(values.breath)<=.0025);
  }
}
assert.notEqual(motionAt(.4).wind,motionAt(.401).wind,'Motion must be continuous, not a switched frame');
assert.notEqual(motionAt(.4).breath,motionAt(.401).breath);
assert.notEqual(motionAt(1,'idle',0,{x:-1,y:0}).headAngle,motionAt(1,'idle',0,{x:1,y:0}).headAngle);
assert.ok(motionAt(1,'greet',1).headY<0,'Greeting should bow');
assert.ok(motionAt(1,'happy',1).headAngle>0);
assert.equal(motionAt(1,'happy',1).bounce,0,'Interactions must not bob the entire illustration');
for(let t=0;t<60;t+=.1){
  const idle=motionAt(t);
  assert.equal(idle.headAngle,0,'Idle must not rock the head continuously');
  assert.equal(idle.bodyLean,0,'Idle must not sway the entire body');
  assert.ok(Math.abs(idle.breath)<.0007 && Math.abs(idle.wind)<.00081);
}
assert.equal(motionAt(8,'happy',8).headAngle,0,'Gestures must finish and return to rest');
const still=motionAt(1,'idle',0,{x:0,y:0},true);
for(const key of ['flow','headAngle','headX','headY','breath','wind','bodyLean','bounce'])assert.ok(still[key]===0);
assert.match(vertexShader,/imageUV=uv/,'The source artwork must retain its original texture coordinates');
assert.match(fragmentShader,/texture2D\(illustration,imageUV\)/);
const html=readFileSync('public/index.html','utf8');
assert.ok(html.includes('character-art.js') && !html.includes('character-3d.js'));
assert.ok(!html.includes('character-sprite') && !html.includes('claude-sprites.png'));
assert.ok(html.includes('ZipZipPipe'));
assert.ok(existsSync('public/gemini-chan.jpg'),'Active Gemini original artwork must exist');
assert.ok(html.includes('/gemini-chan.jpg') && html.includes('GEMINI&#23064;'));
{
  const hash=createHash('sha256').update(readFileSync('public/gemini-chan.jpg')).digest('hex');
  assert.equal(hash,'f24e4ba9f37157b0ed4b1c1061c3ce893597fbb0b4a33eb90e7e341ecdad368c');
}
console.log('PASS: continuous mesh motion, bounded deformation, original texture sampling, pointer/head-pat/greeting motion, reduced motion, original artist credit');
