// Small, continuous offsets in the original illustration's normalized UV space.
export function motionAt(time, action='idle', elapsed=0, pointer={x:0,y:0}, still=false) {
  const t=still?0:time;
  const ease=x=>{x=Math.max(0,Math.min(1,x));return x*x*x*(x*(x*6-15)+10);};
  const gesture=(attack,hold,release)=>ease(elapsed/attack)*(1-ease((elapsed-attack-hold)/release));
  let headAngle=pointer.x*.012, bow=0;
  if(action==='greet') {bow=gesture(.5,.12,.85)*.0035;headAngle-=gesture(.45,.15,.9)*.009;}
  if(action==='happy') headAngle+=gesture(.55,.6,1.1)*.018;
  if(action==='thinking') headAngle-=gesture(.65,3,1)*.012;
  return {time:t,flow:still?0:.12,headAngle,headX:pointer.x*.0008,headY:-pointer.y*.0005-bow,
    breath:still?0:(Math.sin(t*1.25)+.12*Math.sin(t*.46))*.0006,
    wind:still?0:Math.sin(t*.7)*.0008,bounce:0,bodyLean:0};
}

export const vertexShader=`
  varying vec2 imageUV;
  uniform float time, flow, headAngle, headX, headY, breath, wind, bounce, bodyLean;
  uniform float imageAspect;
  void main() {
    imageUV=uv;
    vec2 q=uv;
    // Head movement pivots at the neck, while the printed face stays intact.
    float head=smoothstep(.745,.815,uv.y)*exp(-pow((uv.x-.49)/.37,4.));
    vec2 pivot=vec2(.49,.765);
    vec2 local=vec2((q.x-pivot.x)*imageAspect,q.y-pivot.y);
    float c=cos(headAngle),s=sin(headAngle);
    vec2 rotated=mat2(c,s,-s,c)*local;
    q+=head*vec2((rotated.x-local.x)/imageAspect+headX,rotated.y-local.y+headY);
    // Breathing is concentrated in the torso rather than scaling the picture.
    float torso=smoothstep(.45,.64,uv.y)*(1.-smoothstep(.76,.84,uv.y));
    q.x+=(uv.x-.51)*breath*2.0*torso;
    q.y+=breath*torso*.5;
    // Flowing outer hair and the lower dress have different weights/phases.
    float outer=smoothstep(.16,.37,abs(uv.x-.52));
    float hair=smoothstep(.28,.42,uv.y)*(1.-smoothstep(.82,.91,uv.y))*outer;
    q.x+=hair*(wind+sin(time*1.31+uv.y*8.)*.003*flow);
    float skirt=(1.-smoothstep(.12,.57,uv.y))*smoothstep(.08,.20,uv.y);
    q.x+=skirt*(wind*.38+sin(time*.8+uv.y*5.)*.002*flow);
    q.y+=skirt*sin(time*1.2+uv.x*9.)*.0014*flow;
    vec3 p=vec3((q.x-.5)*imageAspect,q.y-.5,0.);
    gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
  }
`;
export const fragmentShader=`
  uniform sampler2D illustration;
  varying vec2 imageUV;
  void main() {
    gl_FragColor=texture2D(illustration,imageUV);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
