// Screen effects: one shader pass with a feedback buffer for motion blur.
import * as THREE from 'three';
const P = (v, min = 0, max = 1) => ({ v, min, max });
export const FX = {
  Shake: { cat: 'Camera', p: { intensity: P(0.5), aggressiveness: P(0.5), speed: P(1, 0, 3), frequency: P(8, 1, 30), direction: P(45, 0, 90) } },
  Zoom: { cat: 'Camera', p: { amount: P(0.3) } },
  'Motion Blur': { cat: 'Camera', p: { amount: P(0.6, 0, 0.95) } },
  Blur: { cat: 'Visual', p: { amount: P(0.3) } },
  Glow: { cat: 'Visual', p: { intensity: P(0.6, 0, 2), threshold: P(0.6) } },
  Vignette: { cat: 'Visual', p: { intensity: P(0.6) } },
  'Chromatic Aberration': { cat: 'Visual', p: { amount: P(0.4) } },
  Brightness: { cat: 'Color', p: { amount: P(0.15, -1, 1) } },
  Contrast: { cat: 'Color', p: { amount: P(0.2, -1, 1) } },
  Saturation: { cat: 'Color', p: { amount: P(0.3, -1, 1) } }
};
const noise = x => Math.sin(x * 12.9898) * 0.6 + Math.sin(x * 4.1414 + 1.3) * 0.4;

export function createFx(renderer) {
  const make = () => new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType });
  const src = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 4 });
  let a = make(), b = make(), history = false;
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const vertexShader = 'varying vec2 u0; void main(){u0=uv; gl_Position=vec4(position.xy,0.,1.);}';
  const u = {};
  for (const n of ['zoom', 'motion', 'blur', 'glow', 'thr', 'vig', 'chroma', 'bright', 'contrast', 'sat']) u[n] = { value: 0 };
  Object.assign(u, { map: { value: null }, prev: { value: null }, shake: { value: new THREE.Vector2() }, px: { value: new THREE.Vector2() } });
  const main = new THREE.ShaderMaterial({ uniforms: u, vertexShader, fragmentShader: `
    uniform sampler2D map,prev; uniform vec2 shake,px; uniform float zoom,motion,blur,glow,thr,vig,chroma,bright,contrast,sat; varying vec2 u0;
    vec4 get(vec2 p){ vec2 d=(p-.5)*chroma*.03; vec4 c=texture2D(map,p); c.r=texture2D(map,p+d).r; c.b=texture2D(map,p-d).b; return c; }
    void main(){
      vec2 p=(u0-.5)/(1.+zoom+length(shake)*1.5)+.5+shake;
      vec4 c=get(p);
      if(blur>0.){ for(int i=0;i<16;i++){ float an=float(i)*2.39996; float r=sqrt((float(i)+.5)/16.); c+=get(p+vec2(cos(an),sin(an))*r*blur*24.*px);} c/=17.; }
      if(glow>0.){ vec3 g=vec3(0.); for(int i=0;i<24;i++){ float an=float(i)*2.39996; float r=sqrt((float(i)+.5)/24.); g+=max(texture2D(map,p+vec2(cos(an),sin(an))*r*30.*px).rgb-thr,0.);} c.rgb+=g/24.*glow*3.; }
      c.rgb+=bright*.5; c.rgb=(c.rgb-.18)*(1.+contrast)+.18;
      c.rgb=mix(vec3(dot(c.rgb,vec3(.2126,.7152,.0722))),c.rgb,1.+sat);
      c.rgb*=1.-vig*smoothstep(.25,.75,distance(u0,vec2(.5)));
      gl_FragColor=vec4(mix(max(c.rgb,0.),texture2D(prev,u0).rgb,motion),1.);
    }` });
  const copy = new THREE.ShaderMaterial({ uniforms: { map: { value: null } }, vertexShader,
    fragmentShader: 'uniform sampler2D map; varying vec2 u0; void main(){ gl_FragColor=texture2D(map,u0);\n#include <colorspace_fragment>\n}' });

  return {
    reset() { history = false; },
    // state: { name: {on, name:value...} }
    render(scene, camera, state, time) {
      const on = Object.keys(state).filter(n => state[n].on);
      if (!on.length) { history = false; renderer.setRenderTarget(null); renderer.render(scene, camera); return; }
      const s = renderer.getDrawingBufferSize(new THREE.Vector2());
      if (src.width !== s.x || src.height !== s.y) { [src, a, b].forEach(t => t.setSize(s.x, s.y)); history = false; }
      const get = (n, p) => (state[n]?.on ? state[n][p] : 0);
      u.px.value.set(1 / 720 * s.y / s.x, 1 / 720);
      u.zoom.value = get('Zoom', 'amount');
      u.motion.value = history ? get('Motion Blur', 'amount') : 0;
      u.blur.value = get('Blur', 'amount');
      u.glow.value = get('Glow', 'intensity'); u.thr.value = get('Glow', 'threshold');
      u.vig.value = get('Vignette', 'intensity');
      u.chroma.value = get('Chromatic Aberration', 'amount');
      u.bright.value = get('Brightness', 'amount'); u.contrast.value = get('Contrast', 'amount'); u.sat.value = get('Saturation', 'amount');
      const t = time * get('Shake', 'speed') * get('Shake', 'frequency');
      const rough = get('Shake', 'aggressiveness'), amp = get('Shake', 'intensity') * 0.05, dir = get('Shake', 'direction') * Math.PI / 180;
      u.shake.value.set((noise(t) + rough * noise(t * 3.7 + 9)) * amp * Math.cos(dir), (noise(t + 31) + rough * noise(t * 3.1 + 5)) * amp * Math.sin(dir));
      renderer.setRenderTarget(src); renderer.render(scene, camera);
      u.map.value = src.texture; u.prev.value = b.texture;
      quad.material = main; renderer.setRenderTarget(a); renderer.render(quad, cam);
      copy.uniforms.map.value = a.texture;
      quad.material = copy; renderer.setRenderTarget(null); renderer.render(quad, cam);
      [a, b] = [b, a];
      history = true;
    }
  };
}
