// Sample Gemini's original pixels; no facial textures from another character.
export const geminiFaceFragmentShader=`
  uniform sampler2D illustration;
  uniform vec2 referenceSize;
  uniform float blinkLeft,blinkRight,smile,mouthOpen,brow,gazeX,gazeY;
  varying vec2 imageUV;
  vec4 original(vec2 pixel) {
    return texture2D(illustration,vec2(pixel.x/referenceSize.x,1.-pixel.y/referenceSize.y));
  }
  float ellipse(vec2 d,vec2 radius) {
    return 1.-smoothstep(.72,1.,length(d/radius));
  }
  vec4 eye(vec4 color,vec2 pixel,vec2 center,float blink) {
    vec2 d=pixel-center;
    float slope=-.30;
    float y=d.y-d.x*slope;
    float mask=ellipse(vec2(d.x,y),vec2(9.,5.6));
    float close=max(blink,smile*.65);
    float openness=max(.07,1.-close*.93);
    vec2 samplePixel=pixel-vec2(gazeX*.8,gazeY*.4);
    samplePixel.y=center.y+y/openness+d.x*slope;
    vec4 skin=original(center+vec2(0.,7.));
    float band=1.-smoothstep(3.1*openness,4.3*openness,abs(y));
    vec4 compressed=mix(skin,original(samplePixel),band);
    // A soft closed lash uses the original dark outline's color.
    float lash=(1.-smoothstep(.35,.85,abs(y-.7)))*
               (1.-smoothstep(6.3,8.,abs(d.x)))*smoothstep(.76,.98,close);
    compressed=mix(compressed,vec4(.19,.12,.27,1.),lash);
    return mix(color,compressed,mask);
  }
  void main() {
    vec2 pixel=vec2(imageUV.x,1.-imageUV.y)*referenceSize;
    vec4 color=original(pixel);
    color=eye(color,pixel,vec2(125.,90.),blinkLeft);
    color=eye(color,pixel,vec2(148.,82.),blinkRight);
    // Small lip articulation, keeping the original mouth rather than adding an atlas.
    vec2 mouthCenter=vec2(140.,105.5),d=pixel-mouthCenter;
    float mask=ellipse(d,vec2(4.2,3.2));
    vec2 samplePixel=pixel;
    samplePixel.y=mouthCenter.y+d.y/(1.+mouthOpen*.65);
    color=mix(color,original(samplePixel),mask);
    gl_FragColor=color;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
