const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
const ease=x=>{x=clamp(x);return x*x*(3-2*x);};
const approach=(a,b,speed,dt)=>a+(b-a)*(1-Math.exp(-speed*dt));

export class FacialRig {
  constructor(random=Math.random){
    this.random=random;this.time=0;this.action='idle';this.until=0;this.actionStart=0;
    this.blinkAt=2.2;this.blinkStart=-10;this.doubleBlink=false;
    this.saccadeAt=.7;this.saccade={x:0,y:0};this.gaze={x:0,y:0};
    this.head={x:0,y:0};this.smile=0;this.brow=0;this.talkStart=-10;this.talkUntil=0;
    this.hair=0;this.hairVelocity=0;this.previousHead=0;
    this.params={blinkLeft:0,blinkRight:0,smile:0,mouthOpen:0,viseme:0,brow:0,gazeX:0,gazeY:0,headX:0,headY:0,hair:0};
  }
  act(action,duration=4){this.action=action;this.actionStart=this.time;this.until=this.time+duration;}
  talk(duration=2.5){this.talkStart=this.time;this.talkUntil=this.time+duration;}
  isInteracting(){return this.time<this.until;}
  update(dt,{pointer={x:0,y:0},hover=false,concerned=false,reduced=false}={}){
    dt=Math.min(.05,Math.max(0,dt));this.time+=dt;
    const t=this.time,active=this.isInteracting(),action=active?this.action:'idle',age=t-this.actionStart;
    if(t>=this.saccadeAt){
      this.saccade={x:(this.random()-.5)*.13,y:(this.random()-.5)*.08};
      this.saccadeAt=t+1.1+this.random()*2.1;
    }
    if(t>=this.blinkAt){
      this.blinkStart=t;
      this.doubleBlink=this.random()<.13;
      this.blinkAt=t+3+this.random()*3.5;
    }
    const blinkAt=age=>age<0?0:age<.065?ease(age/.065):age<.095?1:age<.225?1-ease((age-.095)/.13):0;
    let blink=blinkAt(t-this.blinkStart);
    if(this.doubleBlink)blink=Math.max(blink,blinkAt(t-this.blinkStart-.36));
    const reaction=ease(age/.25)*(1-ease((age-(action==='wink'?1.1:2.3))/.7));
    const desiredSmile=action==='happy'?.95:action==='greet'?.45:action==='wink'?.32:concerned?0:.07;
    this.smile=approach(this.smile,desiredSmile,action==='happy'?7:4,dt);
    this.brow=approach(this.brow,concerned?.8:action==='thinking'?.24:0,4,dt);
    let x=hover?pointer.x*.65:Math.sin(t*.18)*.08;
    let y=hover?pointer.y*.45:0;
    if(action==='thinking'){x=-.35;y=.42;}
    if(action==='greet'||action==='happy'||action==='wink'){x=hover?pointer.x*.35:0;y=0;}
    x+=reduced?0:this.saccade.x;y+=reduced?0:this.saccade.y;
    this.gaze.x=approach(this.gaze.x,x,15,dt);this.gaze.y=approach(this.gaze.y,y,13,dt);
    this.head.x=approach(this.head.x,this.gaze.x,3,dt);this.head.y=approach(this.head.y,this.gaze.y,3,dt);
    const headAngle=this.head.x*.015+(action==='happy'?.023*reaction:action==='wink'?-.018*reaction:0);
    const velocity=(headAngle-this.previousHead)/Math.max(dt,.001);this.previousHead=headAngle;
    const hairTarget=clamp(-velocity*.025,-.004,.004);
    this.hairVelocity+=((hairTarget-this.hair)*24-this.hairVelocity*7)*dt;
    this.hair+=this.hairVelocity*dt;
    const speaking=t<this.talkUntil&&!reduced;
    const syllable=Math.max(0,Math.sin((t-this.talkStart)*14+Math.sin(t*3)*.5));
    const pause=Math.sin((t-this.talkStart)*4.1) < -.75?.16:1;
    const mouthTarget=speaking?(.15+syllable*.75)*pause*ease((this.talkUntil-t)/.22):0;
    const mouthOpen=approach(this.params.mouthOpen,mouthTarget,20,dt);
    this.params={
      blinkLeft:reduced?0:blink,
      blinkRight:action==='wink'?Math.max(blink,reaction):reduced?0:blink,
      smile:this.smile,mouthOpen,viseme:(Math.sin((t-this.talkStart)*3.6)+1),brow:this.brow,
      gazeX:this.gaze.x,gazeY:this.gaze.y,headX:this.head.x,headY:this.head.y,headAngle,
      hair:reduced?0:this.hair,action,age
    };
    return this.params;
  }
}
