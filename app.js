import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
let seed = 1337; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const isMobile = Math.min(innerWidth, innerHeight) < 720;

// ---------------- boot ----------------
(function boot(){
  const t0 = performance.now(), num = $('#bootNum'), bar = $('#bootBar');
  function step(){ const p = clamp((performance.now() - t0) / 800, 0, 1); const e = 1 - Math.pow(1 - p, 3);
    num.textContent = (e * 100).toFixed(1); bar.style.width = (e * 100) + '%';
    if (p < 1) requestAnimationFrame(step); else { num.textContent = '100'; $('#boot').classList.add('done'); setTimeout(() => $('#boot').remove(), 600); } }
  requestAnimationFrame(step);
})();

// ---------------- renderer ----------------
const canvas = $('#gl');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) { $('#fallback').hidden = false; throw e; }
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight, false);
renderer.toneMapping = THREE.NoToneMapping;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x02040b);
const camera = new THREE.PerspectiveCamera(68, innerWidth / innerHeight, 0.5, 12000);
scene.add(camera);

// ---------------- shared uniforms ----------------
const U = {
  uTime: { value: 0 }, uWaveR: { value: 0 }, uRestoreR: { value: 0 }, uBlack: { value: 0 },
  uBlackStart: { value: -999 }, uWaveSpeed: { value: 230 }, uWaveC: { value: new THREE.Vector3(0, 0, 0) },
  uFogD: { value: 0.0012 }, uFogC: { value: new THREE.Color(0.012, 0.024, 0.07) },
  uDay: { value: 0 }, uFleet: { value: 0.2 }, uFlow: { value: 1 }, uScanZ: { value: 0 }, uExplode: { value: 0 },
  uSpeed: { value: 0 }, uTravel: { value: 0 }
};
const GL_COMMON = /* glsl */ `
uniform float uTime, uWaveR, uRestoreR, uBlack, uBlackStart, uWaveSpeed, uFogD, uDay, uFleet, uFlow, uScanZ, uSpeed, uTravel;
uniform vec3 uWaveC, uFogC;
float hash12(vec2 p){ vec3 p3=fract(vec3(p.xyx)*.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.-2.*f);
  return mix(mix(hash12(i),hash12(i+vec2(1.,0.)),u.x),mix(hash12(i+vec2(0.,1.)),hash12(i+vec2(1.,1.)),u.x),u.y); }
float fbm(vec2 p){ float v=0., a=.5; for(int i=0;i<5;i++){ v+=a*noise(p); p=p*2.03+vec2(1.7,9.2); a*=.5; } return v; }
vec3 applyFog(vec3 c, float d){ float f=1.-exp(-pow(d*uFogD,2.)); return mix(c,uFogC,clamp(f,0.,1.)); }
`;
const mat = (o) => new THREE.ShaderMaterial({ uniforms: U, ...o, vertexShader: GL_COMMON + o.vertexShader, fragmentShader: GL_COMMON + o.fragmentShader });
const ADD = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };

// ---------------- sky / nebula ----------------
{
  const m = mat({ side: THREE.BackSide, depthWrite: false,
    vertexShader: `varying vec3 vD; void main(){ vD=normalize(position); vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.); gl_Position=p.xyww; }`,
    fragmentShader: `varying vec3 vD; void main(){
      vec3 d=normalize(vD); float h=d.y;
      vec3 col=mix(uFogC*1.4, vec3(.003,.006,.02), smoothstep(-.05,.5,h));
      vec2 sp=vec2(atan(d.z,d.x)*1.6, h*3.);
      float n=fbm(sp*1.3+vec2(uTime*.004,0.)); float n2=fbm(sp*2.7-vec2(0.,uTime*.003));
      float neb=smoothstep(.45,.95,n)*smoothstep(.0,.35,h);
      col+=neb*mix(vec3(.25,.02,.35),vec3(.0,.35,.55),n2)*1.1;
      col+=smoothstep(.62,1.,n2)*smoothstep(.05,.6,h)*vec3(.5,.05,.3)*.6;
      vec2 g=d.xz/(abs(d.y)+.35)*240.; vec2 c=floor(g); float s=hash12(c);
      float star=step(.985,s)*smoothstep(.5,.0,length(fract(g)-.5))*smoothstep(-.02,.15,h);
      col+=star*vec3(.8,.9,1.)*(1.2+.8*sin(uTime*2.+s*90.));
      col+=exp(-abs(h)*18.)*vec3(.03,.08,.2);
      gl_FragColor=vec4(col,1.); }` });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(6000, 48, 24), m); sky.frustumCulled = false; sky.renderOrder = -10; scene.add(sky);
}

// ---------------- ground ----------------
const SP = 44, NB = 11;
{
  const m = mat({ vertexShader: `varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec3 vW; void main(){
      vec2 r=abs(fract((vW.xz+22.)/44.)-.5)*44.; float road=1.-smoothstep(5.,7.,min(r.x,r.y));
      float lane=(1.-smoothstep(.0,.35,abs(min(r.x,r.y)-0.)))*road;
      vec3 c=vec3(.006,.01,.022)+road*vec3(.01,.02,.04)+lane*vec3(.05,.3,.5)*.5;
      float grid=1.-smoothstep(.0,.15,min(abs(fract(vW.x/8.)-.5),abs(fract(vW.z/8.)-.5)));
      c+=grid*.012*vec3(.2,.6,1.);
      float d=distance(vW.xz,uWaveC.xz); float dark=uBlack*step(d,uWaveR)*step(uRestoreR,d);
      c*=1.-dark*.92; c+=exp(-abs(d-uWaveR)/4.)*uBlack*vec3(1.,.3,.05)*.55*step(uRestoreR,uWaveR-1.);
      c+=exp(-abs(d-uRestoreR)/6.)*uBlack*vec3(.1,.9,1.)*step(1.,uRestoreR);
      gl_FragColor=vec4(applyFog(c,length(vW-cameraPosition)),1.); }` });
  const g = new THREE.Mesh(new THREE.PlaneGeometry(5000, 5000).rotateX(-Math.PI / 2), m); scene.add(g);
}

// ---------------- buildings ----------------
const towers = [];
{
  const lots = [];
  for (let i = -NB; i <= NB; i++) for (let j = -NB; j <= NB; j++) {
    const cx = i * SP, cz = j * SP;
    if (i === 0) continue;
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      if (rnd() < 0.22) continue;
      const x = cx + (a - 0.5) * 16, z = cz + (b - 0.5) * 16;
      const r = Math.hypot(x, z * 0.9);
      const fall = clamp(1.25 - r / 560, 0.12, 1.2);
      let h = 18 + Math.pow(rnd(), 2.1) * 250 * fall;
      if (rnd() < 0.05 && r < 330) h = 230 + rnd() * 160;
      const w = 9 + rnd() * 6, d = 9 + rnd() * 6;
      lots.push([x, z, w, h, d]);
    }
  }
  // megatower lots (merged footprints)
  const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const n = lots.length;
  const seeds = new Float32Array(n), fins = new Float32Array(n);
  const m = mat({
    vertexShader: `attribute float aSeed; attribute float aFin; varying vec3 vW; varying vec3 vN; varying vec3 vL; varying float vSeed; varying float vFin;
      void main(){ vec4 w=modelMatrix*instanceMatrix*vec4(position,1.); vW=w.xyz; vN=normal; vL=position; vSeed=aSeed; vFin=aFin; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec3 vW; varying vec3 vN; varying vec3 vL; varying float vSeed; varying float vFin;
      void main(){
        vec3 n=normalize(vN);
        float d=distance(vW.xz,uWaveC.xz);
        float dark=uBlack*step(d,uWaveR)*step(uRestoreR,d);
        float on=1.-dark;
        vec3 col=(vec3(.008,.011,.022)+vec3(.006,.014,.04)*vL.y)*mix(1.,.08,dark);
        if(abs(n.y)<.5){
          float u = abs(n.x)>.5 ? vW.z : vW.x;
          vec2 g=vec2(u/2.4, vW.y/3.2);
          vec2 cell=floor(g); vec2 f=fract(g);
          float win=step(.18,f.x)*step(f.x,.82)*step(.24,f.y)*step(f.y,.72);
          float h=hash12(cell+vSeed*17.3);
          float lit=step(.56,h);
          float aa=clamp(max(fwidth(g.x),fwidth(g.y))*1.6,0.,1.);
          float wl=mix(win*lit, .44*.36, aa);
          float fl=.8+.2*sin(uTime*(.6+h*2.)+h*50.);
          vec3 wc = h>.94 ? vec3(1.,.5,.15) : (h>.82 ? vec3(.2,.95,1.) : vec3(.32,.48,1.));
          col += wl*wc*fl*.85*on;
          float band = step(.965, fract(vW.y/26.+vSeed*3.1));
          col += band*mix(vec3(.05,.5,1.),vec3(1.,.2,.6),step(.7,vSeed))*.45*on;
          float lc = abs(n.x)>.5 ? abs(vL.z) : abs(vL.x);
          float fin = smoothstep(.43,.5,lc)*vFin;
          vec3 finC = mix(vec3(0.,.95,1.), vec3(1.,.12,.55), step(.55,fract(vSeed*7.)));
          col += fin*finC*(1.05+.45*sin(uTime*2.+vW.y*.04))*on;
          // emergency crimson strobe inside dead zone
          col += dark*vec3(.02,.0,.005)*win;
        } else { col += vec3(.01,.02,.05)*on; }
        float wave = step(uRestoreR, uWaveR-1.);
        col += exp(-abs(d-uWaveR)/4.)*uBlack*wave*vec3(1.,.28,.06)*.65;
        col += exp(-abs(d-uRestoreR)/5.)*uBlack*step(1.,uRestoreR)*vec3(.1,.85,1.)*.9;
        gl_FragColor=vec4(applyFog(col,length(vW-cameraPosition)),1.);
      }`
  });
  m.extensions = { derivatives: true };
  const mesh = new THREE.InstancedMesh(geo, m, n);
  const M = new THREE.Matrix4();
  lots.forEach((L, i) => {
    M.makeScale(L[2], L[3], L[4]); M.setPosition(L[0], 0, L[1]); mesh.setMatrixAt(i, M);
    seeds[i] = rnd(); fins[i] = (L[3] > 90 && rnd() < 0.55) ? 1 : 0;
    if (L[3] > 120) towers.push(new THREE.Vector3(L[0], L[3], L[1]));
  });
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  geo.setAttribute('aFin', new THREE.InstancedBufferAttribute(fins, 1));
  scene.add(mesh);

  // rooftop beacons
  const bp = new Float32Array(lots.length * 3); let k = 0;
  lots.forEach(L => { if (L[3] > 60) { bp[k++] = L[0]; bp[k++] = L[3] + 3; bp[k++] = L[1]; } });
  const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(bp.slice(0, k), 3));
  const bm = mat({ ...ADD,
    vertexShader: `varying float vB; varying float vDk; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.); float s=fract(sin(dot(position.xz,vec2(12.9,78.2)))*437.5);
      vB=step(.5,fract(uTime*.7+s)); float d=distance(position.xz,uWaveC.xz); vDk=uBlack*step(d,uWaveR)*step(uRestoreR,d);
      gl_PointSize=clamp(2600./-mv.z,2.,26.); gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `varying float vB; varying float vDk; void main(){ float r=length(gl_PointCoord-.5); float a=smoothstep(.5,.0,r);
      vec3 c=mix(vec3(1.,.1,.12),vec3(1.,.6,.1),vDk); gl_FragColor=vec4(c*a*(.25+vB*1.4),1.); }` });
  const beacons = new THREE.Points(bg, bm); beacons.frustumCulled = false; scene.add(beacons);
}

// ---------------- traffic light-trail pods ----------------
const lanes = [];
{
  for (let i = -NB; i < NB; i++) {
    const c = (i + 0.5) * SP;
    if (Math.abs(c) < 30) continue;
    lanes.push([c - 2.5, 1.4, 0, 1], [c + 2.5, 1.4, 0, -1], [c - 2.5, 1.4, 1, 1], [c + 2.5, 1.4, 1, -1]);
  }
  // main avenue (camera corridor)
  [-14, -9, 9, 14].forEach((x, i) => lanes.push([x, 1.4, 0, i < 2 ? 1 : -1]));
  // elevated light-highways
  [[-66, 38, 0], [66, 52, 0], [-110, 58, 1], [154, 44, 1], [-154, 70, 1], [-198, 30, 0], [110, 84, 1]].forEach(([c, y, ax]) => {
    lanes.push([c - 3, y, ax, 1], [c + 3, y, ax, -1], [c - 1, y, ax, 1], [c + 1, y, ax, -1]);
  });
  const per = isMobile ? 10 : 16;
  const n = lanes.length * per;
  const aLane = new Float32Array(n * 4), aMove = new Float32Array(n * 3);
  let k = 0;
  lanes.forEach(L => { for (let q = 0; q < per; q++) {
    aLane.set(L, k * 4);
    aMove.set([18 + rnd() * 30 + (L[1] > 10 ? 25 : 0), rnd() * 1000, rnd() < 0.5 ? 0 : 1], k * 3); k++; } });
  const geo = new THREE.InstancedBufferGeometry().copy(new THREE.BoxGeometry(0.9, 0.55, 3.2));
  geo.instanceCount = n;
  geo.setAttribute('aLane', new THREE.InstancedBufferAttribute(aLane, 4));
  geo.setAttribute('aMove', new THREE.InstancedBufferAttribute(aMove, 3));
  const m = mat({ ...ADD,
    vertexShader: `attribute vec4 aLane; attribute vec3 aMove; varying float vType; varying float vFrozen; varying float vF; varying float vZ;
      void main(){
        float L=1000.; float t=uTime;
        float laneD = aLane.z<.5 ? abs(aLane.x-uWaveC.x) : abs(aLane.x-uWaveC.z);
        float frozen=0.;
        if(aMove.z<.5 && uBlack>.5){ float tf=uBlackStart+laneD/uWaveSpeed; if(t>tf && laneD>uRestoreR){ frozen=1.; t=tf; } }
        float s=mod(aMove.y + aLane.w*aMove.x*t, L)-L*.5;
        vec3 p = aLane.z<.5 ? vec3(aLane.x,aLane.y,s) : vec3(s,aLane.y,aLane.x);
        vec3 lp=position; lp.z*= frozen>.5 ? 1. : 1.4+aMove.x*.09; if(frozen>.5 && aMove.z<.5) lp.xy *= 2.4;
        if(aLane.z>.5) lp=lp.zyx;
        vec4 w=vec4(p+lp,1.);
        vType=aMove.z; vFrozen=frozen; vZ=position.z;
        vec4 mv=viewMatrix*w; vF=length(mv.xyz);
        gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `varying float vType; varying float vFrozen; varying float vF; varying float vZ;
      void main(){
        vec3 oem=vec3(1.,.78,.5), mesh=vec3(.35,.9,1.);
        vec3 c = vType<.5 ? oem : mesh;
        float boost=1.2;
        if(uBlack>.5){
          if(vType<.5 && vFrozen>.5){ c=vec3(1.,.08,.05)*(.85+.35*sin(uTime*10.)); boost=4.; }
          if(vType<.5 && vFrozen<.5 && uBlack>.5){ c*=.7; }
          if(vType>.5){ c=mix(vec3(.2,1.,1.),vec3(1.,.75,.2),step(.5,fract(gl_FragCoord.x*.0))+step(0.,sin(uTime*3.+vF*.05))*.6); boost=1.25; }
        }
        float f=1.-exp(-pow(vF*uFogD,2.));
        gl_FragColor=vec4(c*boost*(1.-f),1.); }` });
  const pods = new THREE.Mesh(geo, m); pods.frustumCulled = false; scene.add(pods);

  // highway decks
  const dg = new THREE.BoxGeometry(1, 1, 1);
  const dm = mat({
    vertexShader: `varying vec3 vL; varying vec3 vW; void main(){ vL=position; vec4 w=modelMatrix*instanceMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec3 vL; varying vec3 vW; void main(){ float e=smoothstep(.42,.5,max(abs(vL.x),abs(vL.z))*(1.)); 
      vec3 c=vec3(.01,.015,.03)+e*vec3(.0,.6,1.)*.32+step(.47,abs(vL.y))*.02;
      float seg=step(.9,fract(vW.x*.05+vW.z*.05-uTime*.8))*e; c+=seg*vec3(1.,.7,.2)*.45;
      gl_FragColor=vec4(applyFog(c,length(vW-cameraPosition)),1.); }` });
  const decks = [[-66, 38, 0], [66, 52, 0], [-110, 58, 1], [154, 44, 1], [-154, 70, 1], [-198, 30, 0], [110, 84, 1]];
  const dmesh = new THREE.InstancedMesh(dg, dm, decks.length); const M = new THREE.Matrix4();
  decks.forEach(([c, y, ax], i) => { if (ax === 0) { M.makeScale(9, 0.8, 1000); M.setPosition(c, y - 0.8, 0); } else { M.makeScale(1000, 0.8, 9); M.setPosition(0, y - 0.8, c); } dmesh.setMatrixAt(i, M); });
  scene.add(dmesh);
}

// ---------------- V2G micro-depots ----------------
const depots = [[-66, 0, 110], [66, 0, -22], [-110, 0, -154], [154, 0, 110], [22, 0, -198], [-198, 0, 22], [198, 0, -110], [-22, 0, 242]].map(a => new THREE.Vector3(...a));
{
  const pm = mat({ ...ADD, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vUv; void main(){ float a=pow(1.-vUv.y,1.6)*(.06+.14*uBlack); float s=.6+.4*sin(vUv.y*40.-uTime*6.);
      gl_FragColor=vec4(mix(vec3(.1,1.,.85),vec3(1.,.8,.2),vUv.y)*a*s*.9,1.); }` });
  const hm = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 1.4, 1.1), wireframe: false, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  depots.forEach(p => {
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(3, 7, 260, 6, 1, true), pm); pillar.position.set(p.x, 130, p.z); scene.add(pillar);
    const hex = new THREE.Mesh(new THREE.RingGeometry(7, 9, 6).rotateX(-Math.PI / 2), hm); hex.position.set(p.x, 0.6, p.z); scene.add(hex);
  });
}

// ---------------- mesh lightning arcs ----------------
{
  const near = towers.filter(t => Math.hypot(t.x, t.z) < 330).sort(() => rnd() - 0.5);
  const arcs = [];
  for (let i = 0; i < Math.min(near.length - 1, 46); i++) {
    const a = near[i], b = near[(i * 7 + 3) % near.length];
    if (a === b || a.distanceTo(b) > 260) continue;
    arcs.push([a.clone().setY(a.y + 2), b.clone().setY(b.y + 2)]);
  }
  towers.slice(0, 40).forEach((t, i) => { const d = depots[i % depots.length]; if (Math.hypot(t.x - d.x, t.z - d.z) < 300) arcs.push([t.clone().setY(t.y + 2), d.clone().setY(2)]); });
  const m = mat({ ...ADD, side: THREE.DoubleSide,
    vertexShader: `attribute float aMid; attribute float aHue; varying float vA; varying float vU; varying float vH; varying float vF;
      void main(){ vU=uv.x; vH=aHue;
        float show=uBlack*(1.-smoothstep(uWaveR-140.,uWaveR-60.,aMid))*step(uRestoreR,aMid);
        vA=show;
        vec3 p=position+normal*(noise(vec2(uv.x*24.,uTime*14.+aHue*30.))-.5)*5.*show;
        vec4 mv=modelViewMatrix*vec4(p,1.); vF=length(mv.xyz); gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `varying float vA; varying float vU; varying float vH; varying float vF;
      void main(){ if(vA<.01) discard; float pulse=pow(fract(vU*2.-uTime*1.6+vH),6.);
        vec3 c=mix(vec3(.2,1.,1.),vec3(1.,.78,.22),step(.5,vH));
        float fo=1.-exp(-pow(vF*uFogD*.6,2.));
        gl_FragColor=vec4(c*(1.25+pulse*3.2)*vA*(1.-fo),1.); }` });
  arcs.forEach(([a, b], i) => {
    const mid = a.clone().add(b).multiplyScalar(0.5); mid.y = Math.max(a.y, b.y) + a.distanceTo(b) * 0.35;
    const geo = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, mid, b), 48, 0.5, 5, false);
    const cnt = geo.attributes.position.count; const dm = Math.hypot(mid.x, mid.z);
    geo.setAttribute('aMid', new THREE.BufferAttribute(new Float32Array(cnt).fill(dm), 1));
    geo.setAttribute('aHue', new THREE.BufferAttribute(new Float32Array(cnt).fill(i % 3 === 0 ? 0.8 : rnd() * 0.45), 1));
    const mesh = new THREE.Mesh(geo, m); mesh.frustumCulled = false; scene.add(mesh);
  });
}

// ---------------- shockwave sphere + ring + debris ----------------
const wave = new THREE.Group(); scene.add(wave);
{
  const sm = mat({ ...ADD, side: THREE.FrontSide,
    vertexShader: `varying vec3 vN; varying vec3 vW; varying vec3 vP; void main(){ vP=position; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec3 vN; varying vec3 vW; varying vec3 vP; void main(){
      vec3 v=normalize(cameraPosition-vW); float fr=pow(1.-abs(dot(normalize(vN),v)),2.5);
      float bands=.5+.5*sin(vP.y*40.-uTime*8.); float n=fbm(vP.xz*6.+uTime*.6);
      float life=1.-smoothstep(250.,1500.,uWaveR);
      vec3 c=mix(vec3(1.,.06,.05),vec3(1.,.62,.12),n)*(fr*.32+.004+bands*.05*fr);
      gl_FragColor=vec4(c*life*uBlack*step(uRestoreR,uWaveR-1.)*step(.5,vP.y+.5),1.); }` });
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 48), sm); sphere.frustumCulled = false; wave.add(sphere);
  const rm = mat({ ...ADD, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vUv; void main(){ float life=1.-smoothstep(300.,1500.,uWaveR);
      gl_FragColor=vec4(vec3(1.,.45,.08)*.9*life*uBlack*step(uRestoreR,uWaveR-1.),1.); }` });
  const torus = new THREE.Mesh(new THREE.TorusGeometry(1, 0.0035, 8, 220).rotateX(Math.PI / 2), rm); torus.frustumCulled = false; torus.position.y = 0.02; wave.add(torus);
  const torus2 = torus.clone(); torus2.scale.set(0.96, 1, 0.96); torus2.position.y = 0.05; wave.add(torus2);
  // debris sparks
  const N = isMobile ? 2500 : 5000, p = new Float32Array(N * 3), s = new Float32Array(N);
  for (let i = 0; i < N; i++) { const th = rnd() * Math.PI * 2, ph = Math.acos(rnd()); p.set([Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th)], i * 3); s[i] = rnd(); }
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(p, 3)); dg.setAttribute('aS', new THREE.BufferAttribute(s, 1));
  const dm = mat({ ...ADD,
    vertexShader: `attribute float aS; varying float vS; void main(){ vS=aS; vec3 q=position*uWaveR*(.88+aS*.16); q.y+=aS*aS*uWaveR*.08; vec4 mv=modelViewMatrix*vec4(q,1.); gl_PointSize=clamp(500./-mv.z,1.,4.); gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `varying float vS; void main(){ float a=smoothstep(.5,0.,length(gl_PointCoord-.5)); float life=1.-smoothstep(300.,1400.,uWaveR);
      gl_FragColor=vec4(mix(vec3(1.,.2,.05),vec3(1.,.8,.3),vS)*a*life*uBlack*step(uRestoreR,uWaveR-1.)*.9,1.); }` });
  const debris = new THREE.Points(dg, dm); debris.frustumCulled = false; wave.add(debris);
  wave.userData = { sphere, torus, torus2 };
}

// ---------------- volumetric light shafts ----------------
const shafts = new THREE.Group(); scene.add(shafts);
{
  const m = mat({ ...ADD, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform vec3 uCol; varying vec2 vUv; varying vec3 vN; varying vec3 vW; void main(){
      vec3 v=normalize(cameraPosition-vW); float face=pow(abs(dot(normalize(vN),v)),3.);
      float streak=.55+.45*noise(vec2(vUv.x*40.,vUv.y*2.-uTime*.2));
      float a=face*streak*smoothstep(0.,.25,vUv.y)*smoothstep(1.,.6,vUv.y)*.03*(1.-.6*uBlack);
      gl_FragColor=vec4(uCol*a,1.); }` });
  const cols = [[0.25, 0.45, 1], [0.2, 1, 1], [1, 0.3, 0.7], [0.5, 0.6, 1], [1, 0.7, 0.3]];
  for (let i = 0; i < 9; i++) {
    const mm = m.clone(); mm.uniforms = { ...U, uCol: { value: new THREE.Vector3(...cols[i % cols.length]) } };
    const c = new THREE.Mesh(new THREE.CylinderGeometry(70 + rnd() * 50, 4, 1400, 32, 1, true), mm);
    c.position.set((rnd() - 0.5) * 900, 560, (rnd() - 0.5) * 900);
    c.rotation.set((rnd() - 0.5) * 0.6, 0, (rnd() - 0.5) * 0.6);
    c.userData.sp = (rnd() - 0.5) * 0.12; shafts.add(c);
  }
}

// ---------------- clouds ----------------
{
  const m = mat({ transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform float uSeed; varying vec2 vUv; varying vec3 vW; void main(){
      float n=fbm(vUv*3.+uSeed+vec2(uTime*.01,0.)); float edge=smoothstep(.5,.15,length(vUv-.5));
      float a=smoothstep(.42,.8,n)*edge;
      float dc=length(cameraPosition-vW); a*=smoothstep(8.,90.,dc);
      vec3 c=mix(vec3(.02,.05,.14),vec3(.15,.35,.8),smoothstep(.6,.9,n));
      gl_FragColor=vec4(c,a*.4); }` });
  for (let i = 0; i < 26; i++) {
    const mm = m.clone(); mm.uniforms = { ...U, uSeed: { value: rnd() * 100 } };
    const p = new THREE.Mesh(new THREE.PlaneGeometry(700, 700).rotateX(-Math.PI / 2), mm);
    p.position.set((rnd() - 0.5) * 900 + 80, 380 + rnd() * 320, (rnd() - 0.5) * 900 + 400); scene.add(p);
  }
}

// ---------------- orbital satellite mesh rings + entry portal ----------------
const orbit = new THREE.Group(); orbit.position.set(0, 980, 260); scene.add(orbit);
const ringMat = mat({ ...ADD,
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `uniform vec3 uCol; uniform float uDash; varying vec2 vUv; void main(){
    float d=step(.35,fract(vUv.x*uDash-uTime*.15)); float flow=pow(fract(vUv.x*3.-uTime*.25),10.)*3.;
    gl_FragColor=vec4(uCol*(.6*d+flow+.15)*.5,1.); }` });
{
  const cols = [[0.2, 0.95, 1], [1, 0.7, 0.2], [0.6, 0.4, 1]];
  [380, 470, 560].forEach((r, i) => {
    const mm = ringMat.clone(); mm.uniforms = { ...U, uCol: { value: new THREE.Vector3(...cols[i]) }, uDash: { value: 120 + i * 40 } };
    const t = new THREE.Mesh(new THREE.TorusGeometry(r, 1.1 + i * 0.3, 6, 360), mm);
    t.rotation.set(Math.PI / 2 + (i - 1) * 0.22, (i - 1) * 0.15, 0); t.userData.sp = 0.02 * (i % 2 ? -1 : 1); orbit.add(t);
  });
  const sg = new THREE.OctahedronGeometry(4.5, 0); const sm = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.4, 1.0) });
  const sats = new THREE.InstancedMesh(sg, sm, 90); const M = new THREE.Matrix4(); const pts = [];
  for (let i = 0; i < 90; i++) { const r = [380, 470, 560][i % 3], a = rnd() * Math.PI * 2; const p = new THREE.Vector3(Math.cos(a) * r, (rnd() - 0.5) * 60, Math.sin(a) * r); pts.push(p); M.makeRotationY(a); M.setPosition(p); sats.setMatrixAt(i, M); }
  orbit.add(sats);
  const lp = []; pts.forEach((p, i) => { const q = pts[(i * 11 + 5) % pts.length]; if (p.distanceTo(q) < 420) lp.push(p.x, p.y, p.z, q.x, q.y, q.z); });
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  orbit.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: new THREE.Color(0.25, 0.8, 1.2), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending })));
}
// the DOOR: monumental light threshold right ahead of frame 1
const PORTAL_POS = new THREE.Vector3(0, 1188, 1070);
const portal = new THREE.Group(); portal.position.copy(PORTAL_POS); portal.rotation.x = -0.2; scene.add(portal);
{
  const fm = mat({ ...ADD, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; varying vec3 vP; void main(){ vUv=uv; vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform vec3 uCol; varying vec2 vUv; varying vec3 vP; void main(){
      float run=pow(fract(vUv.x*2.-uTime*.5),8.)*4.;
      gl_FragColor=vec4(uCol*(.23+run*.37),1.); }` });
  // tall rectangular door frame of light, nested and receding
  for (let i = 0; i < 7; i++) {
    const w = 34 + i * 9, h = 56 + i * 12;
    const shape = new THREE.CurvePath();
    const pts = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2 - w * 0.18], [0, h / 2 + w * 0.08], [-w / 2, h / 2 - w * 0.18], [-w / 2, -h / 2]];
    for (let k = 0; k < pts.length - 1; k++) shape.add(new THREE.LineCurve3(new THREE.Vector3(...pts[k], 0), new THREE.Vector3(...pts[k + 1], 0)));
    const mm = fm.clone(); mm.uniforms = { ...U, uCol: { value: i % 2 ? new THREE.Vector3(1.0, 0.65, 0.2) : new THREE.Vector3(0.25, 1.0, 1.1) } };
    const tube = new THREE.Mesh(new THREE.TubeGeometry(shape, 200, i === 0 ? 0.32 : 0.16, 6, true), mm);
    tube.position.z = -i * 14; tube.userData.i = i; portal.add(tube);
  }
  // threshold membrane (shimmering plasma you glide through)
  const mem = mat({ ...ADD, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vUv; void main(){ vec2 c=vUv-.5; float r=length(c*vec2(1.,.62));
      float n=fbm(vec2(atan(c.y,c.x)*2.,r*6.-uTime*.8));
      float a=smoothstep(.5,.1,r)*(.03+.12*smoothstep(.55,.9,n));
      gl_FragColor=vec4(mix(vec3(.1,.6,1.),vec3(1.,.5,.9),n)*a,1.); }` });
  const membrane = new THREE.Mesh(new THREE.PlaneGeometry(34, 62), mem); membrane.position.y = 3; portal.add(membrane);
}

// ---------------- 5D X-RAY SERVICE BAY + SCULPTURAL ROBOTAXI ----------------
const C = new THREE.Vector3(0, 62, -620);
const bay = new THREE.Group(); bay.position.set(C.x, 0, C.z); scene.add(bay);
const parts = {}; const anchors = {};
const carG = new THREE.Group(); carG.position.set(C.x, C.y - 0.7 * 8, C.z); carG.scale.setScalar(8); scene.add(carG);
let scanSheet, lidarSpin, wheels = [];
{
  // floor + architecture
  const fm = mat({ ...ADD, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec2 vUv; varying vec3 vW; void main(){ vec2 c=vUv-.5; float r=length(c)*2.;
      float rings=pow(1.-abs(fract(r*14.-uTime*.3)-.5)*2.,18.); float spokes=pow(1.-abs(fract(atan(c.y,c.x)/6.2832*24.)-.5)*2.,30.);
      float a=(rings*.6+spokes*.35+.03)*smoothstep(1.,.2,r);
      gl_FragColor=vec4(vec3(.1,.9,1.)*a,1.); }` });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(150, 96).rotateX(-Math.PI / 2), fm); floor.position.y = 0.5; bay.add(floor);
  const pm = new THREE.MeshBasicMaterial({ color: 0x03060d });
  const em = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 1.4, 1.6) });
  const gm = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.9, 0.25) });
  const emD = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.35, 0.4) }), gmD = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 0.22, 0.05) });
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2;
    const px = Math.cos(a) * 120, pz = Math.sin(a) * 120;
    const col = new THREE.Mesh(new THREE.BoxGeometry(8, 190, 8), pm); col.position.set(px, 95, pz); col.lookAt(0, 95, 0); bay.add(col);
    const edge = new THREE.Mesh(new THREE.BoxGeometry(0.4, 190, 0.4), i % 2 ? gmD : emD); edge.position.set(px * 0.965, 95, pz * 0.965); bay.add(edge);
  }
  const crown = new THREE.Mesh(new THREE.TorusGeometry(120, 0.8, 6, 160).rotateX(Math.PI / 2), em); crown.position.y = 190; bay.add(crown);
  const crown2 = new THREE.Mesh(new THREE.TorusGeometry(120, 0.6, 6, 160).rotateX(Math.PI / 2), gm); crown2.position.y = 4; bay.add(crown2);
  // gantry rings encircling the car (fly-through hoops)
  const hm = mat({ ...ADD,
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vUv; void main(){ float d=step(.5,fract(vUv.x*90.)); float f=pow(fract(vUv.x*2.+uTime*.4),12.)*4.;
      gl_FragColor=vec4(vec3(.15,1.,.8)*(.35+d*.5+f)*.45,1.); }` });
  [-46, -24, 24, 46].forEach(z => { const r = new THREE.Mesh(new THREE.TorusGeometry(44, 0.35, 6, 160), hm); r.position.set(0, C.y, z); bay.add(r); });
  // laser rails
  for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; const l = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 140), i % 2 ? gmD : emD); l.position.set(Math.cos(a) * 44, C.y + Math.sin(a) * 44, 0); bay.add(l); }
  // scanning laser sheet
  const sm = mat({ ...ADD, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vUv; void main(){ vec2 c=vUv-.5; float r=length(c)*2.;
      float grid=max(step(.94,fract(vUv.x*30.)),step(.94,fract(vUv.y*30.)));
      float a=smoothstep(1.,.3,r)*(.025+grid*.1)+smoothstep(.02,0.,abs(r-.98))*.4;
      gl_FragColor=vec4(mix(vec3(.1,1.,.7),vec3(.2,.8,1.),vUv.y)*a,1.); }` });
  scanSheet = new THREE.Mesh(new THREE.CircleGeometry(34, 64), sm); scanSheet.position.set(0, C.y, 0); bay.add(scanSheet);

  // ---- the car ----
  const holo = (col, alpha = 1) => mat({ ...ADD, side: THREE.DoubleSide,
    uniforms: { ...U, uColor: { value: new THREE.Vector3(...col) }, uAlpha: { value: alpha } },
    vertexShader: `varying vec3 vN; varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uAlpha; varying vec3 vN; varying vec3 vW; void main(){
      vec3 v=normalize(cameraPosition-vW); float fr=pow(1.-abs(dot(normalize(vN),v)),2.2);
      float lines=step(.9,fract(vW.y*.9+uTime*.2))*.35+step(.93,fract(vW.z*.32))*.5;
      float scan=exp(-abs(vW.z-uScanZ)*.45);
      vec3 c=uColor*(fr*1.05+.02+lines*(.08+fr*.6))+vec3(.3,1.,.75)*scan*(.08+fr*.6);
      gl_FragColor=vec4(c*uAlpha,1.); }` });
  const edgeMat = (c) => new THREE.LineBasicMaterial({ color: new THREE.Color(...c), transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false });
  const add = (name, mesh, dir, edges) => {
    const g = new THREE.Group(); g.add(mesh);
    if (edges) g.add(new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 18), edgeMat(edges)));
    g.userData.dir = new THREE.Vector3(...dir); g.userData.base = mesh.position.clone(); mesh.position.set(0, 0, 0); g.position.copy(g.userData.base);
    carG.add(g); (parts[name] = parts[name] || []).push(g); return g;
  };
  // body shell: shaped superellipsoid
  const bodyGeo = new THREE.SphereGeometry(1, 96, 48); const P = bodyGeo.attributes.position; const v = new THREE.Vector3();
  for (let i = 0; i < P.count; i++) {
    v.fromBufferAttribute(P, i);
    const sx = Math.sign(v.x) * Math.pow(Math.abs(v.x), 0.45), sz = Math.sign(v.z) * Math.pow(Math.abs(v.z), 0.38), sy = Math.sign(v.y) * Math.pow(Math.abs(v.y), 0.6);
    let x = sx * 1.02, z = sz * 2.45, y = sy > 0 ? sy * 0.5 : sy * 0.32;
    const nose = clamp(z / 2.45, -1, 1); if (y > 0) y *= 1 - 0.45 * Math.pow(Math.max(nose, 0), 1.6) - 0.15 * Math.pow(Math.max(-nose, 0), 2);
    P.setXYZ(i, x, y + 0.62, z);
  }
  bodyGeo.computeVertexNormals();
  const bodyG = add('body', new THREE.Mesh(bodyGeo, holo([0.2, 0.85, 1.4])), [0, 1.1, 0], [0.2, 0.55, 0.9]);
  const back = new THREE.Mesh(bodyGeo, new THREE.MeshBasicMaterial({ color: 0x01040a, transparent: true, opacity: 0.5, depthWrite: false })); back.scale.setScalar(0.985); back.renderOrder = -1; bodyG.add(back);
  const can = new THREE.SphereGeometry(1, 64, 24, 0, Math.PI * 2, 0, Math.PI / 2); can.scale(0.82, 0.5, 1.55);
  const canopy = new THREE.Mesh(can, holo([0.6, 0.4, 1.4])); canopy.position.set(0, 0.98, -0.15); add('glass', canopy, [0, 2.6, 0], [0.7, 0.5, 1.4]);
  // cabin seats
  [[-0.38, 0.55], [0.38, 0.55], [-0.38, -0.75], [0.38, -0.75]].forEach(([x, z]) => {
    const s = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.5, 0.55), holo([0.9, 0.5, 1.3])); s.position.set(x, 0.78, z); add('glass', s, [0, 1.8, 0], [0.8, 0.5, 1.2]);
  });
  // wheels
  [[-1.0, 1.5], [1.0, 1.5], [-1.0, -1.55], [1.0, -1.55]].forEach(([x, z], i) => {
    const tg = new THREE.TorusGeometry(0.38, 0.14, 16, 48).rotateY(Math.PI / 2);
    const w = new THREE.Mesh(tg, holo([0.12, 0.5, 0.7])); w.position.set(x, 0.38, z);
    const g = add('wheel', w, [Math.sign(x) * 1.1, -0.25, Math.sign(z) * 0.3], [0.1, 0.45, 0.5]);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.12, 6).rotateZ(Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.0, 0.3), wireframe: true }));
    g.add(hub); wheels.push(g);
  });
  // light bars
  const lb = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.05, 0.05), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 2.2, 2.4) })); lb.position.set(0, 0.78, 2.42); add('body', lb, [0, 0.6, 1.4]);
  const rb = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.06, 0.05), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.15, 0.2) })); rb.position.set(0, 0.86, -2.42); add('body', rb, [0, 0.6, -1.4]);
  [-1.02, 1.02].forEach(x => { const s = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 3.6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 1.6, 2.0) })); s.position.set(x, 0.62, 0); add('body', s, [Math.sign(x) * 1.2, 1.1, 0]); });
  // roof lidar turret
  const lid = new THREE.Group(); lid.position.set(0, 1.5, -0.05);
  lid.add(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.22, 24), holo([0.3, 1.3, 1.3])));
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 1.8, 1.6), wireframe: true })); dome.position.y = 0.1; lid.add(dome);
  lidarSpin = new THREE.Group(); lid.add(lidarSpin);
  const beamM = mat({ ...ADD, side: THREE.DoubleSide, vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vUv; void main(){ gl_FragColor=vec4(vec3(.2,1.,.8)*pow(1.-vUv.x,2.)*.7,1.); }` });
  for (let k = 0; k < 3; k++) { const b = new THREE.Mesh(new THREE.PlaneGeometry(5, 0.6).translate(2.5, 0, 0), beamM); b.rotation.y = k * 2.094; lidarSpin.add(b); }
  const lidG = new THREE.Group(); lidG.add(lid); lidG.userData.dir = new THREE.Vector3(0, 3.6, 0); lidG.userData.base = new THREE.Vector3(); carG.add(lidG); parts.lidar = [lidG];
  // battery pack
  const bm = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 1.7, 0.8), wireframe: true });
  const bat = new THREE.InstancedMesh(new THREE.BoxGeometry(0.26, 0.14, 0.42), bm, 4 * 7); const M = new THREE.Matrix4(); let q = 0;
  for (let a = 0; a < 4; a++) for (let b = 0; b < 7; b++) { M.makeTranslation(-0.48 + a * 0.32, 0.2, -1.5 + b * 0.5); bat.setMatrixAt(q++, M); }
  const batG = new THREE.Group(); batG.add(bat); batG.userData.dir = new THREE.Vector3(0, -1.6, 0); batG.userData.base = new THREE.Vector3(); carG.add(batG); parts.battery = [batG];
  const batGlow = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.06, 3.5), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.6, 0.3), transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false })); batGlow.position.y = 0.12; batG.add(batGlow);
  // dual-mesh transceiver core
  const core = new THREE.Group(); core.position.set(0, 0.85, 0);
  core.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.32, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.8, 1.2, 0.3), wireframe: true })));
  core.add(new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 2.0, 1.2) })));
  const coreG = new THREE.Group(); coreG.add(core); coreG.userData.dir = new THREE.Vector3(0, 0.4, 0); coreG.userData.base = new THREE.Vector3(); carG.add(coreG); parts.core = [coreG]; parts.coreInner = core;
  // forensic black box
  const bbx = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.26, 0.32), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.08, 0.05, 0.01) }));
  bbx.position.set(0, 0.55, -1.95); const bbG = add('blackbox', bbx, [0, 0.9, -1.8], [2.0, 1.4, 0.4]);
  // front-left radar
  const rad = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.08), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.8, 0.4, 1.2) })); rad.position.set(-0.78, 0.55, 2.3);
  add('radar', rad, [-1.2, 0.3, 1.4], [1.5, 0.6, 1.5]);
  // anchors for callouts
  const mk = (name, parent, pos) => { const o = new THREE.Object3D(); o.position.set(...pos); parent.add(o); anchors[name] = o; };
  mk('radar', parts.radar[0], [0, 0, 0]); mk('lidar', lidG, [0, 1.75, -0.05]); mk('blackbox', bbG, [0, 0, 0]);
  mk('body', parts.body[0], [0.9, 0.9, 1.2]); mk('wheel', wheels[0], [0, 0, 0]); mk('glass', parts.glass[0], [0.5, 0.2, 0.5]);
}

// ---------------- 4D V2G REACTOR TUNNEL ----------------
const TZ0 = -760, TZ1 = -1620, TY = 62, TR = 44;
const tunnel = new THREE.Group(); scene.add(tunnel);
const tRings = [];
{
  const wall = mat({ ...ADD, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec2 vUv; varying vec3 vW; void main(){
      vec2 p=vec2(vUv.x*8., vUv.y*60.+uTime*(1.+uFleet*3.)*uFlow);
      float n=fbm(p+fbm(p*.5+uTime*.2)*2.);
      vec3 night=mix(vec3(.05,.2,.9),vec3(.7,.1,1.),n), day=mix(vec3(1.,.45,.08),vec3(1.,.9,.5),n);
      vec3 c=mix(night,day,uDay);
      float veins=pow(1.-abs(fract(n*6.)-.5)*2.,14.);
      float a=(.02+.1*smoothstep(.45,.85,n)+veins*.22)*(.5+uFleet*.7);
      float inside=smoothstep(${(TR + 25).toFixed(1)}, ${TR.toFixed(1)}, length(cameraPosition.xy-vec2(0., ${TY.toFixed(1)})));
      a*=mix(.12,1.,inside);
      float dc=length(cameraPosition-vW); a*=smoothstep(2.,30.,dc);
      gl_FragColor=vec4(c*a,1.); }` });
  const cyl = new THREE.Mesh(new THREE.CylinderGeometry(TR, TR, TZ0 - TZ1, 72, 1, true).rotateX(Math.PI / 2), wall);
  cyl.position.set(0, TY, (TZ0 + TZ1) / 2); tunnel.add(cyl);
  const rm = mat({ ...ADD,
    uniforms: { ...U, uI: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform float uI; varying vec2 vUv; void main(){
      float n=noise(vec2(vUv.x*40.+uTime*3.*uFlow+uI*7., vUv.y*4.));
      float plasma=smoothstep(.35,.9,n);
      vec3 night=mix(vec3(.1,.8,1.),vec3(.8,.2,1.),fract(uI*.13)), day=mix(vec3(1.,.6,.15),vec3(1.,.95,.7),fract(uI*.21));
      vec3 c=mix(night,day,uDay)*(.22+plasma*1.05);
      gl_FragColor=vec4(c,1.); }` });
  const n = 58;
  for (let i = 0; i < n; i++) {
    const z = TZ0 - 10 - i * ((TZ0 - TZ1 - 20) / n);
    const mm = rm.clone(); mm.uniforms = { ...U, uI: { value: i } };
    const ring = new THREE.Mesh(new THREE.TorusGeometry(TR - 3 - (i % 3) * 2.5, i % 4 === 0 ? 1.1 : 0.45, 8, 128, Math.PI * (i % 4 === 0 ? 2 : 1.35)), mm);
    ring.position.set(0, TY, z); ring.rotation.z = rnd() * 6.28; ring.userData.sp = (0.3 + rnd() * 0.6) * (i % 2 ? 1 : -1);
    tunnel.add(ring); tRings.push(ring);
  }
  // bi-directional power-flow particles
  const N = isMobile ? 5000 : 11000; const a = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) a.set([rnd() * 6.283, 6 + Math.pow(rnd(), 0.6) * (TR - 10), rnd(), rnd() < 0.5 ? 1 : -1], i * 4);
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3)); pg.setAttribute('aP', new THREE.BufferAttribute(a, 4));
  const pm = mat({ ...ADD,
    vertexShader: `attribute vec4 aP; varying float vD; varying float vVis; void main(){
      float len=${(TZ0 - TZ1).toFixed(1)}; float sp=(60.+uFleet*260.);
      float z=${TZ0.toFixed(1)} - mod(aP.z*len + aP.w*uFlow*uTime*sp, len);
      float ang=aP.x + uTime*.25*aP.w + (z*.004)*aP.w;
      vec3 p=vec3(cos(ang)*aP.y, ${TY.toFixed(1)}+sin(ang)*aP.y, z);
      vD=aP.w; vVis=step(fract(aP.x*91.7), .15+uFleet*.85);
      vec4 mv=viewMatrix*vec4(p,1.); gl_PointSize=clamp(320./-mv.z,1.,7.)*vVis; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `varying float vD; varying float vVis; void main(){ if(vVis<.5) discard; float a=smoothstep(.5,0.,length(gl_PointCoord-.5));
      vec3 toGrid=mix(vec3(.2,1.,1.),vec3(1.,.8,.3),uDay), toFleet=mix(vec3(.9,.3,1.),vec3(1.,.5,.1),uDay);
      gl_FragColor=vec4((vD>0.?toGrid:toFleet)*a*.95,1.); }` });
  const pts = new THREE.Points(pg, pm); pts.frustumCulled = false; tunnel.add(pts);
  // docked fleet pods lining the reactor
  const dm = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.15, 0.9, 1.3) });
  const D = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.9, 3.6, 4, 8).rotateX(Math.PI / 2), dm, 240); const M = new THREE.Matrix4(); const Q = new THREE.Quaternion();
  for (let i = 0; i < 240; i++) { const ang = (i % 12) / 12 * Math.PI * 2, z = TZ0 - 30 - Math.floor(i / 12) * 40; Q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), ang); M.compose(new THREE.Vector3(Math.cos(ang) * (TR - 2), TY + Math.sin(ang) * (TR - 2), z), Q, new THREE.Vector3(1, 1, 1)); D.setMatrixAt(i, M); }
  tunnel.add(D); tunnel.userData.dock = dm;
  // end-of-tunnel megawatt core portal
  const cm = mat({ ...ADD, side: THREE.DoubleSide, vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vUv; void main(){ float r=length(vUv-.5)*2.; float a=smoothstep(1.,.0,r); float sw=.5+.5*sin(atan(vUv.y-.5,vUv.x-.5)*8.+uTime*2.-r*10.);
      gl_FragColor=vec4(mix(vec3(.3,.9,1.),vec3(1.,.95,.8),a)*a*a*(1.+sw)*.7,1.); }` });
  const coreDisc = new THREE.Mesh(new THREE.CircleGeometry(TR, 64), cm); coreDisc.position.set(0, TY, TZ1 + 2); tunnel.add(coreDisc);
  const entry = new THREE.Mesh(new THREE.TorusGeometry(TR + 2, 1.6, 8, 160), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.2, 0.4) })); entry.position.set(0, TY, TZ0); tunnel.add(entry);
}

// ---------------- camera-space: warp streaks + weightless photons ----------------
{
  const N = 420; const g = new THREE.InstancedBufferGeometry().copy(new THREE.BoxGeometry(0.06, 0.06, 1)); g.instanceCount = N;
  const a = new Float32Array(N * 3); for (let i = 0; i < N; i++) a.set([rnd() * 6.283, 4 + rnd() * 26, rnd()], i * 3);
  g.setAttribute('aS', new THREE.InstancedBufferAttribute(a, 3));
  const m = mat({ ...ADD,
    vertexShader: `attribute vec3 aS; varying float vA; void main(){ float z=-mod(aS.z*240.+uTravel*2400., 240.)-4.;
      vec3 p=vec3(cos(aS.x)*aS.y, sin(aS.x)*aS.y, z); vec3 lp=position; lp.z*=1.+uSpeed*60.; p+=lp;
      vA=uSpeed*smoothstep(-240.,-150.,z)*smoothstep(-2.,-30.,z); gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`,
    fragmentShader: `varying float vA; void main(){ gl_FragColor=vec4(vec3(.6,.95,1.)*vA*3.,1.); }` });
  const s = new THREE.Mesh(g, m); s.frustumCulled = false; camera.add(s);
  // drifting dust / photons, world-space wrapped around the camera
  const DN = isMobile ? 700 : 1400; const dp = new Float32Array(DN * 3); for (let i = 0; i < DN; i++) dp.set([rnd(), rnd(), rnd()], i * 3);
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
  const dm = mat({ ...ADD,
    vertexShader: `varying float vA; varying float vH; void main(){ vec3 box=vec3(120.); vec3 o=position*box + vec3(sin(uTime*.13+position.x*40.), cos(uTime*.11+position.y*30.), sin(uTime*.09+position.z*50.))*6.;
      vec3 p=mod(o - cameraPosition + box*.5, box) - box*.5 + cameraPosition;
      vec4 mv=viewMatrix*vec4(p,1.); float d=-mv.z; vA=smoothstep(2.,10.,d)*smoothstep(60.,25.,d); vH=fract(position.x*13.);
      gl_PointSize=clamp(140./d,1.,10.); gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `varying float vA; varying float vH; void main(){ float a=smoothstep(.5,0.,length(gl_PointCoord-.5));
      vec3 c=vH>.85? vec3(1.,.75,.35) : vec3(.55,.9,1.); gl_FragColor=vec4(c*a*vA*.55,1.); }` });
  const dust = new THREE.Points(dg, dm); dust.frustumCulled = false; scene.add(dust);
}

// ---------------- the flight spline ----------------
const K = [
  [0.000, [0, 1200, 1135], [0, 1150, 900]],
  [0.030, [0, 1182, 1050], [0, 1060, 700]],
  [0.070, [90, 1010, 760], [0, 520, 200]],
  [0.120, [200, 600, 560], [0, 120, 60]],
  [0.170, [140, 250, 380], [0, 50, 0]],
  [0.220, [0, 58, 250], [0, 34, 0]],
  [0.270, [0, 34, 150], [0, 30, 0]],
  [0.330, [8, 44, 60], [-30, 52, -120]],
  [0.390, [-8, 42, -110], [0, 56, -320]],
  [0.440, [0, 74, -330], [0, 62, -620]],
  [0.480, [25, 72, -520], [0, 62, -620]],
  [0.520, [70, 80, -588], [0, 62, -620]],
  [0.560, [52, 94, -664], [0, 62, -620]],
  [0.600, [-52, 72, -668], [0, 62, -620]],
  [0.635, [-42, 64, -566], [0, 62, -620]],
  [0.660, [0, 62, -578], [0, 62, -660]],
  [0.690, [0, 62, -668], [0, 62, -820]],
  [0.730, [0, 62, -820], [0, 62, -1000]],
  [0.800, [0, 62, -1080], [0, 62, -1300]],
  [0.880, [0, 62, -1520], [0, 62, -1800]],
  [0.915, [0, 150, -1700], [0, 320, -1880]],
  [0.950, [0, 420, -1640], [0, 330, -1300]],
  [0.980, [0, 300, -1300], [0, 200, -300]],
  [1.000, [0, 250, -1180], [0, 170, 0]]
];
const posC = new THREE.CatmullRomCurve3(K.map(k => new THREE.Vector3(...k[1])), false, 'centripetal');
const tgtC = new THREE.CatmullRomCurve3(K.map(k => new THREE.Vector3(...k[2])), false, 'centripetal');
function tToU(t) { t = clamp(t, 0, 1); for (let i = 0; i < K.length - 1; i++) if (t <= K[i + 1][0]) return (i + (t - K[i][0]) / (K[i + 1][0] - K[i][0])) / (K.length - 1); return 1; }
const ZONES = [[0, 0.22, 'ZONE 01 · ORBIT', '4D'], [0.22, 0.44, 'ZONE 02 · BLACKOUT', '4D'], [0.44, 0.68, 'ZONE 03 · X-RAY', '5D'], [0.68, 0.88, 'ZONE 04 · V2G CORE', '4D'], [0.88, 1.01, 'ZONE 05 · HORIZON', '5D']];

// ---------------- post-processing (bloom + chromatic aberration) ----------------
let composer = null, caPass = null, bloom = null;
try {
  composer = new EffectComposer(renderer);
  composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  composer.addPass(new RenderPass(scene, camera));
  bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.85, 0.5, 0.42);
  composer.addPass(bloom);
  caPass = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uCA: { value: 0.004 }, uTime: { value: 0 }, uFlash: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform sampler2D tDiffuse; uniform float uCA, uTime, uFlash; varying vec2 vUv;
      void main(){ vec2 c=vUv-.5; float r=length(c); vec2 off=c*uCA*(.4+r*2.);
        vec3 col=vec3(texture2D(tDiffuse,vUv+off).r, texture2D(tDiffuse,vUv).g, texture2D(tDiffuse,vUv-off).b);
        col*=1.-smoothstep(.42,.95,r)*.6;
        col+=vec3(1.,.25,.08)*uFlash*(.08+r*.25);
        float gr=fract(sin(dot(vUv*vec2(1234.5,987.6)+fract(uTime),vec2(12.9898,78.233)))*43758.5453);
        col+=(gr-.5)*.025;
        gl_FragColor=vec4(max(col,0.),1.); }`
  });
  composer.addPass(caPass);
  composer.addPass(new OutputPass());
} catch (e) { console.warn('Post-processing unavailable, rendering direct.', e); composer = null; }

// ---------------- flight state + input ----------------
const S = { t: 0, target: 0, vel: 0, auto: true, autoSpeed: 0.0105, mx: 0, my: 0, smx: 0, smy: 0, boost: 0, lastInput: -10, audio: false, roll: 0, lastScanCycle: 0 };
function setAuto(on) { S.auto = on; const b = $('#btnAuto'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.querySelector('b').textContent = on ? 'ON' : 'OFF'; }
function takeOver() { if (S.auto) setAuto(false); S.lastInput = U.uTime.value; }
function nudge(d) { takeOver(); S.target = clamp(S.target + d, 0, 1); }
addEventListener('wheel', (e) => { if (e.target.closest('#dial,#modal')) return; e.preventDefault(); nudge(e.deltaY * 0.00022 * (e.deltaMode === 1 ? 30 : 1)); }, { passive: false });
let drag = null;
canvas.addEventListener('pointerdown', (e) => { drag = { y: e.clientY, id: e.pointerId }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => { if (drag && drag.id === e.pointerId) { const dy = drag.y - e.clientY; drag.y = e.clientY; nudge(dy * (e.pointerType === 'touch' ? 0.0011 : 0.0006)); } });
const endDrag = () => { drag = null; }; canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
addEventListener('pointermove', (e) => { S.mx = e.clientX / innerWidth * 2 - 1; S.my = e.clientY / innerHeight * 2 - 1; });
addEventListener('keydown', (e) => {
  if (!$('#modal').hidden) { if (e.key === 'Escape') closeModal(); return; }
  if (e.target.closest && e.target.closest('input')) return;
  if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === 'ArrowRight') { e.preventDefault(); nudge(e.key === 'PageDown' ? 0.06 : 0.02); }
  if (e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'ArrowLeft') { e.preventDefault(); nudge(e.key === 'PageUp' ? -0.06 : -0.02); }
  if (e.code === 'Space') { e.preventDefault(); fireBlackout(); }
  if (e.key === 'Shift') S.boost = 1;
  if (e.key === 'Home') nudge(-1); if (e.key === 'End') nudge(1);
});
addEventListener('keyup', (e) => { if (e.key === 'Shift') S.boost = 0; });
$('#btnAuto').addEventListener('click', () => { setAuto(!S.auto); if (S.auto && S.target >= 0.999) { S.target = 0; } });
$('#btnWave').addEventListener('click', () => fireBlackout());
$('#btnAudio').addEventListener('click', toggleAudio);
$$('.rail button').forEach(b => b.addEventListener('click', () => { takeOver(); S.target = parseFloat(b.dataset.t); }));

// blackout
const B = { start: -999, active: false };
function fireBlackout() {
  B.start = U.uTime.value; B.active = true; U.uBlackStart.value = B.start;
  const btn = $('#btnWave'); btn.classList.add('fire'); setTimeout(() => btn.classList.remove('fire'), 600);
  S.flash = 1; audioDrop();
}
let inZone2Prev = false;

// ---------------- audio (procedural Web Audio drone synth) ----------------
let AC = null, A = {};
function toggleAudio() {
  S.audio = !S.audio; const b = $('#btnAudio'); b.classList.toggle('on', S.audio); b.setAttribute('aria-pressed', S.audio); b.querySelector('b').textContent = S.audio ? 'ON' : 'OFF';
  if (S.audio && !AC) {
    AC = new (window.AudioContext || window.webkitAudioContext)();
    A.master = AC.createGain(); A.master.gain.value = 0; A.pan = AC.createStereoPanner(); A.master.connect(A.pan).connect(AC.destination);
    A.filter = AC.createBiquadFilter(); A.filter.type = 'lowpass'; A.filter.frequency.value = 260; A.filter.Q.value = 6; A.filter.connect(A.master);
    [41.2, 55, 82.4, 110.2, 164.8].forEach((f, i) => { const o = AC.createOscillator(); o.type = i % 2 ? 'sawtooth' : 'triangle'; o.frequency.value = f; o.detune.value = (i - 2) * 6; const g = AC.createGain(); g.gain.value = [0.5, 0.3, 0.16, 0.08, 0.04][i]; o.connect(g).connect(A.filter); o.start(); });
    const lfo = AC.createOscillator(); lfo.frequency.value = 0.12; const lg = AC.createGain(); lg.gain.value = 80; lfo.connect(lg).connect(A.filter.frequency); lfo.start();
    A.delay = AC.createDelay(1); A.delay.delayTime.value = 0.33; A.fb = AC.createGain(); A.fb.gain.value = 0.38; A.delay.connect(A.fb).connect(A.delay); A.delay.connect(A.master);
  }
  if (AC) { if (AC.state === 'suspended') AC.resume(); A.master.gain.setTargetAtTime(S.audio ? 0.22 : 0, AC.currentTime, 0.3); }
}
function audioDrop() {
  if (!AC || !S.audio) return; const t = AC.currentTime;
  const o = AC.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(26, t + 1.8);
  const g = AC.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(1.1, t + 0.04); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
  o.connect(g).connect(AC.destination); o.start(t); o.stop(t + 2.5);
  const buf = AC.createBuffer(1, AC.sampleRate * 1.2, AC.sampleRate); const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
  const n = AC.createBufferSource(); n.buffer = buf; const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500; const ng = AC.createGain(); ng.gain.value = 0.5; n.connect(f).connect(ng).connect(AC.destination); n.start(t);
}
function audioPing() {
  if (!AC || !S.audio) return; const t = AC.currentTime;
  const o = AC.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(1320, t); o.frequency.exponentialRampToValueAtTime(1180, t + 0.9);
  const g = AC.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
  o.connect(g); g.connect(A.master); g.connect(A.delay); o.start(t); o.stop(t + 1.2);
}

// ---------------- 4D dial ----------------
const tod = $('#tod'), fleet = $('#fleet');
const fmt$ = (v) => '$' + Math.round(v).toLocaleString('en-US');
function dialUpdate() {
  const h = parseFloat(tod.value), n = parseInt(fleet.value, 10);
  const hh = Math.floor(h) % 24, mm = Math.round((h - Math.floor(h)) * 60);
  $('#todOut').textContent = String(h >= 24 ? 24 : hh).padStart(2, '0') + ':' + String(h >= 24 ? 0 : mm).padStart(2, '0');
  $('#fleetOut').textContent = n;
  let mode = 'RIDES + DEPOT ROTATION', flow = 1;
  if (h < 6 || h >= 24) { mode = 'OFF-PEAK CHARGE'; flow = -1; } else if (h < 17) { mode = 'DAYTIME RIDE PEAK'; flow = -1; } else if (h < 21) { mode = 'V2G DISCHARGE TO GRID'; flow = 1; } else { mode = 'RIDES + DEPOT ROTATION'; flow = 1; }
  $('#modeOut').textContent = mode;
  $('#rideOut').textContent = fmt$(n * 32 * 14);
  $('#v2gOut').textContent = fmt$(n * 60 * 0.14);
  U.uDay.value = clamp(Math.sin((h - 6) / 12 * Math.PI) * 1.4, 0, 1);
  U.uFleet.value = n / 600; S.flowTarget = flow;
}
['input', 'change'].forEach(ev => { tod.addEventListener(ev, dialUpdate); fleet.addEventListener(ev, dialUpdate); });
['pointerdown', 'wheel', 'touchstart'].forEach(ev => $('#dial').addEventListener(ev, (e) => e.stopPropagation(), { passive: true }));
dialUpdate(); U.uFlow.value = S.flowTarget;

// ---------------- modal ----------------
function openModal() { $('#modal').hidden = false; takeOver(); }
function closeModal() { $('#modal').hidden = true; }
$('#btnAccess').addEventListener('click', openModal);
$('#mClose').addEventListener('click', closeModal);
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
$('#modal').addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
$('#mCopy').addEventListener('click', async () => {
  const em = 'joeperronebiz@gmail.com', b = $('#mCopy');
  try { await navigator.clipboard.writeText(em); } catch (_) { const ta = document.createElement('textarea'); ta.value = em; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (__) {} ta.remove(); }
  b.textContent = 'COPIED ✓'; setTimeout(() => b.textContent = 'COPY EMAIL', 1600);
});

// ---------------- DOM refs ----------------
const zEls = $$('.zt').map(el => ({ el, a: parseFloat(el.dataset.a), b: parseFloat(el.dataset.b) }));
const railBtns = $$('.rail button');
const coEls = $$('.co').map(el => ({ el, p: el.dataset.p, side: el.classList.contains('L') ? 'L' : 'R' }));
const svcEl = $('#svc'); const coSvg = $('#calloutSvg'); const coWrap = $('#callouts'); const dial = $('#dial');
if (isMobile) coEls.forEach(c => { if (!['radar', 'lidar', 'blackbox'].includes(c.p)) c.el.classList.add('hideM'); });
const hud = { zone: $('#hudZone'), alt: $('#hudAlt'), spd: $('#hudSpd'), phase: $('#hudPhase'), oem: $('#oemCount'), mesh: $('#meshPct') };
const ladderG = $('#ladderG'), ladderP = $('#ladderP'), railFill = $('#railFill'), progFill = $('#progFill');

// ---------------- resize ----------------
function onResize() {
  const w = innerWidth, h = innerHeight; camera.aspect = w / h; camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); renderer.setSize(w, h, false);
  if (composer) { composer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); composer.setSize(w, h); }
}
addEventListener('resize', onResize);

// ---------------- frame loop ----------------
const clock = new THREE.Clock();
const P = new THREE.Vector3(), T = new THREE.Vector3(), P2 = new THREE.Vector3(), tmp = new THREE.Vector3();
const prevTan = new THREE.Vector3(), tan = new THREE.Vector3();
let lastUI = 0, sv = 0;
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const time = (U.uTime.value += dt);
  // autopilot: gentle zero-g forward drift from frame 1, eased in
  if (S.auto) {
    const ease = sstep(0, 2.5, time);
    const slow = 1 - 0.45 * Math.max(0, Math.sin(((S.target % 0.22) / 0.22) * Math.PI)) * 0;
    S.target = Math.min(1, S.target + S.autoSpeed * dt * ease * slow * (1 + S.boost * 3));
    if (S.target >= 1) setAuto(false);
  } else if (S.boost) S.target = Math.min(1, S.target + 0.05 * dt);
  // spring-damped weightless inertia (critically damped follow)
  const k = 7.5, c = 2 * Math.sqrt(k) * 0.92;
  const acc = k * (S.target - S.t) - c * sv; sv += acc * dt; S.t = clamp(S.t + sv * dt, 0, 1);
  const speed = Math.abs(sv);
  S.vel = lerp(S.vel, speed, 1 - Math.exp(-dt * 5));
  const t = S.t;

  // camera on spline
  const u = tToU(t);
  posC.getPoint(u, P); tgtC.getPoint(u, T);
  // 6-DOF weightless float drift
  const fl = 1 - sstep(0.62, 0.7, t) * 0.6;
  P.x += Math.sin(time * 0.37) * 1.6 * fl; P.y += Math.sin(time * 0.29 + 1.3) * 1.2 * fl; P.z += Math.cos(time * 0.23) * 1.0 * fl;
  camera.position.copy(P);
  camera.up.set(0, 1, 0); camera.lookAt(T);
  // banking from path curvature
  posC.getTangent(clamp(u - 0.004, 0, 1), prevTan); posC.getTangent(clamp(u + 0.004, 0, 1), tan);
  const turn = prevTan.x * tan.z - prevTan.z * tan.x;
  let rollT = clamp(turn * 14, -0.6, 0.6) * (1 - sstep(0.955, 0.99, t)) - S.smx * 0.22 + Math.sin(time * 0.41) * 0.035;
  rollT += Math.PI * 2 * sstep(0.428, 0.47, t);          // barrel roll diving into the bay
  rollT += Math.PI * 2 * sstep(0.88, 0.935, t) * -1;      // corkscrew out of the reactor
  if (t > 0.69 && t < 0.88) rollT += Math.sin(time * 0.5) * 0.25;
  const kf = (r) => 1 - Math.exp(-dt * r);
  S.roll = S.snap ? rollT : lerp(S.roll, rollT, kf(5.5));
  S.smx = lerp(S.smx, S.mx, kf(3)); S.smy = lerp(S.smy, S.my, kf(3));
  camera.rotateY(-S.smx * 0.12); camera.rotateX(-S.smy * 0.08); camera.rotateZ(S.roll);
  const fov = 66 + clamp(S.vel * 900, 0, 30) + S.boost * 8 + (isMobile ? 8 : 0);
  camera.fov = S.snap ? fov : lerp(camera.fov, fov, kf(6)); camera.updateProjectionMatrix(); S.snap = false;
  U.uSpeed.value = clamp(S.vel * 22 + S.boost * 0.8, 0, 1.2); U.uTravel.value += (S.vel * 0.6 + 0.002 + S.boost * 0.02) * dt * 10;

  // fog by altitude / zone
  const fd = t < 0.2 ? lerp(0.00028, 0.0013, sstep(0.08, 0.2, t)) : t < 0.68 ? 0.0013 : t < 0.88 ? 0.0009 : lerp(0.0009, 0.00034, sstep(0.88, 0.95, t));
  U.uFogD.value = fd;

  // zone 2 auto blackout
  const inZ2 = t > 0.25 && t < 0.43;
  if (inZ2 && (!inZone2Prev || (!B.active && time - B.start > 16))) fireBlackout();
  inZone2Prev = inZ2;
  if (B.active) {
    const e = time - B.start; U.uWaveR.value = e * U.uWaveSpeed.value; U.uRestoreR.value = Math.max(0, (e - 9) * U.uWaveSpeed.value); U.uBlack.value = 1;
    if (U.uRestoreR.value > 1500) { B.active = false; U.uBlack.value = 0; U.uWaveR.value = 0; U.uRestoreR.value = 0; }
  }
  const R = Math.max(U.uWaveR.value, 0.01); wave.scale.setScalar(R); wave.visible = B.active && U.uRestoreR.value < 1;
  S.flash = (S.flash || 0) * Math.pow(0.04, dt);

  // animate world
  orbit.children.forEach(o => { if (o.userData.sp) o.rotation.z += o.userData.sp * dt; });
  orbit.rotation.y += dt * 0.01;
  portal.children.forEach(ch => { if (ch.userData.i !== undefined) ch.rotation.z = Math.sin(time * 0.3 + ch.userData.i * 0.5) * 0.04 * ch.userData.i; });
  portal.visible = t < 0.12; tunnel.visible = t > 0.4 && t < 0.955; bay.visible = carG.visible = t > 0.36 && t < 0.8;
  shafts.children.forEach(s => { s.rotation.y += s.userData.sp * dt; });
  const flowT = S.flowTarget || 1; U.uFlow.value = lerp(U.uFlow.value, flowT, 0.03);
  tRings.forEach((r, i) => { r.rotation.z += r.userData.sp * dt * (0.4 + U.uFleet.value * 2.6); });
  // X-ray bay
  const ex = sstep(0.475, 0.6, t);
  U.uExplode.value = ex;
  carG.children.forEach(g => { if (g.userData.dir) g.position.copy(g.userData.base).addScaledVector(g.userData.dir, ex); });
  wheels.forEach((w, i) => { w.children[0].rotation.x += dt * 4; w.children[2] && (w.children[2].rotation.x += dt * 4); });
  lidarSpin.rotation.y += dt * 3.2; parts.coreInner.rotation.y += dt * 0.8; parts.coreInner.rotation.x += dt * 0.5;
  carG.rotation.y = Math.sin(time * 0.15) * 0.06;
  const scanCycle = (time * 0.45) % 1; const scanZ = C.z + 26 - scanCycle * 52;
  scanSheet.position.z = scanZ - C.z; U.uScanZ.value = scanZ;
  if (scanCycle < S.lastScanCycle && t > 0.45 && t < 0.68) audioPing();
  S.lastScanCycle = scanCycle;

  // audio reactive
  if (AC && S.audio) { A.filter.frequency.setTargetAtTime(220 + clamp(S.vel * 30000, 0, 2600) + S.boost * 800, AC.currentTime, 0.15); A.pan.pan.setTargetAtTime(clamp(-S.roll * 0.4, -0.8, 0.8), AC.currentTime, 0.2); }

  // post
  if (caPass) { caPass.uniforms.uCA.value = 0.0035 + clamp(S.vel * 3, 0, 0.05) + S.boost * 0.02 + (S.flash || 0) * 0.03; caPass.uniforms.uTime.value = time; caPass.uniforms.uFlash.value = S.flash || 0; }
  if (bloom) bloom.strength = 0.85 + (S.flash || 0) * 0.8;

  try { if (composer) composer.render(dt); else renderer.render(scene, camera); }
  catch (e) { console.warn('composer failed, falling back', e); composer = null; renderer.render(scene, camera); }

  updateUI(t, time);
  requestAnimationFrame(frame);
}

function zoneIdx(t) { for (let i = 0; i < ZONES.length; i++) if (t < ZONES[i][1]) return i; return 4; }
function updateUI(t, time) {
  const zi = zoneIdx(t);
  hud.zone.textContent = ZONES[zi][2]; hud.phase.textContent = ZONES[zi][3];
  hud.alt.textContent = String(Math.max(4, Math.round(camera.position.y * 0.34))).padStart(3, '0');
  hud.spd.textContent = String(Math.round(140 + clamp(S.vel * 9000, 0, 600) + S.boost * 200 + Math.sin(time * 1.7) * 3));
  railBtns.forEach((b, i) => b.classList.toggle('act', i === zi));
  railFill.style.height = (t * 100) + '%'; progFill.style.width = (t * 100) + '%';
  // pitch ladder & bank horizon
  const pitch = Math.asin(clamp(new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).y, -1, 1));
  ladderG.setAttribute('transform', 'rotate(' + (-S.roll * 57.3).toFixed(2) + ')');
  ladderP.setAttribute('transform', 'translate(0 ' + (pitch * 57.3 * 6 % 120).toFixed(1) + ')');
  // floating cinema typography
  zEls.forEach(z => {
    const span = z.b - z.a, fi = 0.022;
    let o = sstep(z.a, z.a + fi, t) * (z.b > 1 ? 1 : (1 - sstep(z.b - fi, z.b, t)));
    if (z.a === 0) o = (1 - sstep(z.b - fi, z.b, t)) * sstep(0.3, 0.9, time);
    const lp = clamp((t - z.a) / span, 0, 1);
    const sc = 0.94 + lp * 0.1, tz = -60 + lp * 120;
    z.el.style.opacity = o.toFixed(3); z.el.style.visibility = o > 0.01 ? 'visible' : 'hidden';
    const base = z.el.classList.contains('z5') ? 'translateY(-50%) ' : '';
    z.el.style.transform = base + 'translateZ(' + tz.toFixed(1) + 'px) rotateZ(' + (Math.sin(S.roll) * 5).toFixed(2) + 'deg) rotateY(' + (S.smx * 3).toFixed(2) + 'deg) scale(' + sc.toFixed(3) + ')';
    z.el.style.filter = o < 0.98 ? 'blur(' + ((1 - o) * 10).toFixed(1) + 'px)' : 'none';
  });
  const z3o = zEls.find(z => z.el.classList.contains('z3')); svcEl.style.opacity = z3o.el.style.opacity; svcEl.style.visibility = z3o.el.style.visibility;
  // blackout readouts
  if (U.uBlack.value > 0.5) {
    const frac = clamp(U.uWaveR.value / 520, 0, 1) - clamp(U.uRestoreR.value / 520, 0, 1);
    hud.oem.textContent = Math.round(102 * (1 - clamp(frac, 0, 1)));
  } else hud.oem.textContent = '102';
  hud.mesh.textContent = '100';
  // dial
  const dv = sstep(0.71, 0.73, t) * (1 - sstep(0.86, 0.875, t));
  dial.style.opacity = dv.toFixed(3); dial.style.visibility = dv > 0.01 ? 'visible' : 'hidden';
  // x-ray callouts
  const cv = sstep(0.49, 0.51, t) * (1 - sstep(0.635, 0.65, t));
  coWrap.style.opacity = cv.toFixed(3);
  if (cv > 0.01) positionCallouts(); else coSvg.innerHTML = '';
}
function positionCallouts() {
  const W = innerWidth, H = innerHeight;
  const vis = coEls.filter(c => !c.el.classList.contains('hideM'));
  const pts = vis.map(c => { anchors[c.p].getWorldPosition(tmp); tmp.project(camera); return { c, ok: tmp.z < 1 && tmp.z > -1, px: (tmp.x * 0.5 + 0.5) * W, py: (-tmp.y * 0.5 + 0.5) * H }; });
  const half = Math.ceil(pts.length / 2);
  pts.sort((a, b) => a.px - b.px);
  const L = pts.slice(0, half).sort((a, b) => a.py - b.py), Rr = pts.slice(half).sort((a, b) => a.py - b.py);
  const cw = isMobile ? 150 : 250, top0 = isMobile ? H * 0.40 : H * 0.36, gap = isMobile ? 62 : 92;
  let html = '';
  const place = (arr, side) => arr.forEach((q, i) => {
    const x = side === 'L' ? (isMobile ? 20 : W * 0.06) : W - (isMobile ? 52 + cw : 190 + cw);
    const y = top0 + i * gap + (isMobile && side === 'R' ? gap * 1.6 : 0);
    q.c.el.style.left = x + 'px'; q.c.el.style.top = y + 'px';
    q.c.el.classList.toggle('L', side === 'L'); q.c.el.classList.toggle('R', side === 'R');
    q.c.el.style.opacity = q.ok ? 1 : 0.25; if (!q.ok) return;
    const ax = side === 'L' ? x + cw : x, ay = y, mx = side === 'L' ? ax + 24 : ax - 24;
    html += '<path d="M' + ax.toFixed(1) + ' ' + ay.toFixed(1) + ' L' + mx.toFixed(1) + ' ' + ay.toFixed(1) + ' L' + q.px.toFixed(1) + ' ' + q.py.toFixed(1) + '"/>';
    html += '<circle cx="' + q.px.toFixed(1) + '" cy="' + q.py.toFixed(1) + '" r="5"/><circle class="c2" cx="' + q.px.toFixed(1) + '" cy="' + q.py.toFixed(1) + '" r="1.8"/>';
  });
  if (isMobile) {
    const all = pts.slice().sort((a, b) => a.py - b.py);
    const x = 20, cw = 150, y0 = H * 0.60, g = 56;
    all.forEach((q, i) => {
      const y = y0 + i * g;
      q.c.el.style.left = x + 'px'; q.c.el.style.top = y + 'px';
      q.c.el.classList.add('L'); q.c.el.classList.remove('R');
      q.c.el.style.opacity = q.ok ? 1 : 0.25; if (!q.ok) return;
      const ax = x + cw, ay = y, mx = ax + 18 + i * 8;
      html += '<path d="M' + ax.toFixed(1) + ' ' + ay.toFixed(1) + ' L' + mx.toFixed(1) + ' ' + ay.toFixed(1) + ' L' + q.px.toFixed(1) + ' ' + q.py.toFixed(1) + '"/>';
      html += '<circle cx="' + q.px.toFixed(1) + '" cy="' + q.py.toFixed(1) + '" r="5"/><circle class="c2" cx="' + q.px.toFixed(1) + '" cy="' + q.py.toFixed(1) + '" r="1.8"/>';
    });
  } else { place(L, 'L'); place(Rr, 'R'); }
  coSvg.innerHTML = html;
}

// test / deep-link hooks
window.__rtm = {
  setT(v, auto = false) { setAuto(auto); S.target = v; S.t = v; sv = 0; S.vel = 0; S.snap = true; },
  blackout: fireBlackout, state: S,
  blackoutAt(age) { fireBlackout(); B.start -= age; U.uBlackStart.value = B.start; S.flash = 0; },
  fps() { return new Promise(r => { const t0 = U.uTime.value, w0 = performance.now(); setTimeout(() => r({ sim: U.uTime.value - t0, wall: (performance.now() - w0) / 1000 }), 2000); }); }, setDial(h, n) { tod.value = h; fleet.value = n; dialUpdate(); }
};
const q = new URLSearchParams(location.search);
if (q.has('t')) window.__rtm.setT(parseFloat(q.get('t')));

requestAnimationFrame(frame);
