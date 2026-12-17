// @ts-nocheck
// Jeff avatar, 3D (features.redesign). Ported from design/redesign/jeff-avatar.html, in the multi-instance
// form the mockup uses (jeff-app-mockup.html v16): every .rd-jav element on the page is one figure; at most
// 4 animate at a time (the rest show the static SVG), frozen ones (data-jf) paint once.
// Jeff's real face, as on the iPhone (ios/Jeff/Design/JeffAvatar.swift): a black head with two white eyes,
// nothing on his head (DESIGN.md "Jeff avatar"). Same in light and dark; dark mode adds a faint rim (components.css).
// React only renders the placeholder span (JeffAvatar.tsx) and calls JAV.req() after each change.
//
// Cheap to keep on screen (Dec 2026, it used to cost a CPU core's tenth and the GPU's whole idle load):
// - The mesh is laid out once (index buffers, trig tables); a frame only moves the vertices, into one reused
//   Float32Array. Nothing is allocated per frame.
// - At most 30 frames a second, like the iPhone (JeffAvatar.swift); the physics keeps its fixed 1/120 s step,
//   so the motion is the same, only sampled less often.
// - At rest it stands still: once the motion has died down it paints one last frame and the loop ends until
//   the next gesture (a look around, a blink, the "braucht dich" nod) is due. "work" keeps moving.
// - It pauses while the page is hidden, the window has no focus, the figure is off screen, or reduced
//   motion is on.
export const JAV=(()=>{

const SG=48,FPS=30;
// geometry (model units): the head is a ball of radius HR round (0, PV); it fills 82% of the box like the iPhone's
const HR=.62, PV=-.38, RC=-.38, FILL=.82;
const HD=[];for(let i=0;i<=16;i++){const a=-Math.PI/2+i/16*Math.PI;HD.push({r:HR*Math.cos(a),y:PV+HR*Math.sin(a)});}

/* ---------- the mesh, laid out once ---------- */
// Rings of SG points round the y axis; eyes 11 x 20 (each a grid of rows x columns, closed
// round the columns). Vertex order and triangle order are those of the original per-frame build.
const RCOS=new Float64Array(SG),RSIN=new Float64Array(SG);
for(let j=0;j<SG;j++){const th=j/SG*Math.PI*2;RCOS[j]=Math.cos(th);RSIN[j]=Math.sin(th);}
const EYY=new Float64Array(220),EQ4=new Float64Array(220),ENX=new Float64Array(220),ENZ=new Float64Array(220);
for(let i=0;i<=10;i++){const a=-Math.PI/2+i/10*Math.PI;for(let j=0;j<20;j++){const q=j/20*Math.PI*2,ux=Math.cos(a)*Math.cos(q),uy=Math.sin(a),uz=Math.cos(a)*Math.sin(q),n=i*20+j;
  const yy=Math.sign(uy)*Math.pow(Math.abs(uy),.6);EYY[n]=yy;EQ4[n]=Math.sqrt(1-yy*yy*yy*yy);ENX[n]=ux/(Math.hypot(ux,uz)||1);ENZ[n]=uz/(Math.hypot(ux,uz)||1);}}
const N_HEAD=HD.length*SG, N_EYES=2*11*20;
const V_HEAD=0, V_EYES=V_HEAD+N_HEAD, V_ALL=V_EYES+N_EYES;
const IDX=[];
function gridIdx(base,rows,n){for(let i=0;i<rows-1;i++)for(let j=0;j<n;j++){const k=(j+1)%n,a=base+i*n+j,b=base+i*n+k,d=base+(i+1)*n+k,e=base+(i+1)*n+j;IDX.push(a,b,d,a,d,e);}}
const I_HEAD=IDX.length;gridIdx(V_HEAD,HD.length,SG);
const I_EYES=IDX.length;gridIdx(V_EYES,11,20);gridIdx(V_EYES+220,11,20);
const I_END=IDX.length;
const INDICES=new Uint16Array(IDX);IDX.length=0;
const VERTS=new Float32Array(V_ALL*3);

/* ---------- pose: the head's transform for one frame, no allocation ---------- */
let yc0=1,ys0=0,cb=1,sb=0,cc=1,sc=0,sx=1,sqf=1,px=0,py=0,pz=0;
// The head turns half as far as the motion asks (TURN): without anything on top, a full turn carried the eyes onto
// the edge of the ball, where white on white read as a cut head.
const TURN=.5;
function pose(S){yc0=Math.cos(S.yaw*TURN);ys0=Math.sin(S.yaw*TURN);cb=Math.cos(S.pitch);sb=Math.sin(S.pitch);
  cc=Math.cos(S.roll);sc=Math.sin(S.roll);sx=1-S.sq*.5;sqf=1+S.sq;}
// A point of the head (turned, nodded, tilted, squashed from its bottom), result in px/py/pz.
function head(x,y,z){y-=RC;x*=sx;z*=sx;const x1=x*yc0+z*ys0,z1=-x*ys0+z*yc0;
  const y2=y*cb-z1*sb,z2=y*sb+z1*cb;px=x1*cc-y2*sc;py=(x1*sc+y2*cc+RC+1)*sqf-1;pz=z2;}

let Wc=0,SCc=0,CXc=0,CYc=0;
// One vertex into VERTS, in clip space.
function emit(v){const o=v*3;VERTS[o]=(CXc+px*SCc)/Wc*2-1;VERTS[o+1]=1-(CYc-py*SCc)/Wc*2;VERTS[o+2]=-pz*.3;}

// The head centred in the box at FILL of its width.
function build(S,W,big){
  Wc=W;SCc=W*FILL/(2*HR);CXc=W/2;CYc=W/2+PV*SCc;pose(S);
  // head
  let v=V_HEAD;
  for(let i=0;i<HD.length;i++){const r=HD[i].r,y=HD[i].y;for(let j=0;j<SG;j++){head(r*RCOS[j],y,r*RSIN[j]);emit(v++);}}
  // eyes
  v=V_EYES;
  for(let s=-1;s<=1;s+=2){const th0=Math.PI/2-s*.36-S.gx*.2,el0=-.1+S.gy*(S.gy>0?.08:.14),ea=big?.065:.1,eb=.16*Math.max(S.open,.02)+ea,ce=Math.cos(el0);
    for(let n=0;n<220;n++){const yy=EYY[n],q4=EQ4[n],el=el0+eb*yy/HR,th=th0-ea*q4*ENX[n]/HR/ce,R=HR+.04*ENZ[n]*q4;
      head(R*Math.cos(el)*Math.cos(th),RC+R*Math.sin(el),R*Math.cos(el)*Math.sin(th));emit(v++);}}
}

// The WebGL program and buffers for one context.
function setup(gl,c){c.addEventListener('webglcontextlost',e=>{e.preventDefault();fail()});
  const sh=(t,s)=>{const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);return o;};const pr=gl.createProgram();
  gl.attachShader(pr,sh(gl.VERTEX_SHADER,'attribute vec3 p;void main(){gl_Position=vec4(p,1.);}'));gl.attachShader(pr,sh(gl.FRAGMENT_SHADER,'precision mediump float;uniform vec4 c;void main(){gl_FragColor=c;}'));
  gl.linkProgram(pr);gl.useProgram(pr);const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,VERTS.byteLength,gl.DYNAMIC_DRAW);gl.enableVertexAttribArray(0);gl.bindAttribLocation(pr,0,'p');gl.linkProgram(pr);gl.useProgram(pr);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
  const ib=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,INDICES,gl.STATIC_DRAW);
  gl.enable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.clearColor(0,0,0,0);return{c,gl,u:gl.getUniformLocation(pr,'c')};}
const GLO={antialias:true,premultipliedAlpha:true,alpha:true};
// One offscreen context per canvas size, for figures copied into a 2D canvas (frozen ones, and large ones).
const GLS={};
function glFor(W){if(GLS[W])return GLS[W];const c=document.createElement('canvas');c.width=c.height=W;const gl=c.getContext('webgl',GLO);if(!gl)throw new Error('nogl');return GLS[W]=setup(gl,c);}
// An animated figure draws straight into its own WebGL canvas on the page: no copy into a 2D canvas per frame.
function own(c){if(c.__g)return c.__g;const gl=c.getContext('webgl',GLO);if(!gl)throw new Error('nogl');return c.__g=setup(gl,c);}
const RGB={};
function rgb(h){if(RGB[h])return RGB[h];let x=h.slice(1);if(x.length===3)x=x.replace(/./g,'$&$&');return RGB[h]=[0,2,4].map(k=>parseInt(x.substr(k,2),16)/255);}
function draw(c,S,fg,bg,wt,work,size){const W=c.width;
  const big=size>=100,direct=c.dataset.gl==='1',G=direct?own(c):glFor(W),gl=G.gl;
  build(S,W,big);
  gl.viewport(0,0,W,W);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  gl.bufferSubData(gl.ARRAY_BUFFER,0,VERTS);
  const F=rgb(fg),B=rgb(bg);
  const put=(from,to,col)=>{gl.uniform4f(G.u,col[0],col[1],col[2],1);gl.drawElements(gl.TRIANGLES,to-from,gl.UNSIGNED_SHORT,from*2);};
  put(I_HEAD,I_EYES,F);put(I_EYES,I_END,B);
  if(direct)return;
  const g=c.getContext('2d');
  g.clearRect(0,0,W,W);g.globalAlpha=1;g.drawImage(G.c,0,0);}

/* ---------- motion ---------- */
const K={yaw:[90,11],pitch:[110,12],roll:[90,11],sq:[220,13],open:[900,48],gx:[140,16],gy:[140,16]};
// "braucht dich" nods every NOD seconds; idle looks around every LOOK..LOOK+LOOKR seconds and rests in between.
const KEYS=Object.keys(K),NOD=4,LOOK=3.5,LOOKR=2.5;
const RMQ=matchMedia('(prefers-reduced-motion: reduce)'),INST=new Map();
let ok=true,live=[],vis=new Set(),raf=0,tmr=0,last=0,pend=0,sleptAt=0,focused=document.hasFocus();
function make(){return{yaw:.2,pitch:0,roll:0,sq:0,open:1,gx:0,gy:0};}
function inst(k){let o=INST.get(k);if(!o){const S=make(),V={},T=Object.assign({},S);for(const q in S)V[q]=0;o={S,V,T,mode:'idle',req:null,t:0,wt:0,acc:0,nextAct:.6,step:0,nextBlink:1.5+Math.random()*2,blinkEnd:0,rest:false};INST.set(k,o)}return o}
function setMode(o,m){o.mode=m;o.rest=false;const T=o.T,V=o.V;if(m==='done'){T.yaw=.2;T.open=.3;V.sq=-.6;V.pitch=-3;o.doneEnd=o.t+2.6}else T.open=1;if(m==='idle'){o.nextAct=o.t+.4;T.gy=0}}
function brain(o){const T=o.T,V=o.V,t=o.t,mode=o.mode;
  if(mode==='done'&&t>o.doneEnd)setMode(o,'idle');
  if(mode==='work'){T.yaw=.65*Math.sin(t*2.2);T.pitch=.1*Math.sin(t*4.4);T.sq=.04*Math.sin(t*6.5);T.roll=0;T.gx=.6*Math.sin(t*2.2+.5);T.gy=0;}
  // "braucht dich": a nod every 2.4 s, standing still in between
  else if(mode==='need'){T.yaw=.5;T.roll=.07;T.gx=.5;T.gy=.8;T.sq=0;const ph=t%NOD;T.pitch=ph<.18?.14:-.26;}
  else if(mode==='done'){T.pitch=0;T.gx=0;T.gy=.3;T.sq=0;T.roll=-.08;}
  // idle: looks around now and then; between looks it rests (no breathing, so it can stand still)
  else{T.sq=0;if(t>o.nextAct){const seq=[[.6,0,0,.5,0],[-.5,0,0,-.5,0],[.15,-.24,.04,0,.8],[.2,0,0,0,0],[.45,.12,-.05,.4,-.6],[.2,0,0,0,0]];const a=seq[o.step++%seq.length];T.yaw=a[0];T.pitch=a[1];T.roll=a[2];T.gx=a[3];T.gy=a[4];o.nextAct=t+LOOK+Math.random()*LOOKR;}}
  if(o.mode!=='done'){if(t>o.nextBlink){o.blinkEnd=t+.12;o.nextBlink=t+2.5+Math.random()*3;}T.open=t<o.blinkEnd?0:1;}
}
function phys(o){const S=o.S,T=o.T,V=o.V,h=1/120;for(const k in S){const a=K[k][0]*(T[k]-S[k])-K[k][1]*V[k];V[k]+=a*h;S[k]+=V[k]*h;}}
// Settled: what is left of the motion moves the figure by less than a quarter of a device pixel (`eps` in
// model units for this canvas); snap to the target.
function settle(o,eps){if(o.mode==='work'||o.mode==='done')return false;const S=o.S,T=o.T,V=o.V;
  for(const k of KEYS)if(Math.abs(T[k]-S[k])>eps||Math.abs(V[k])>eps*8)return false;
  for(const k of KEYS){S[k]=T[k];V[k]=0}return true}
// When this figure moves next on its own (seconds of its own clock).
function due(o){if(o.mode==='need')return Math.min(o.nextBlink,o.t-(o.t%NOD)+NOD);return Math.min(o.nextBlink,o.nextAct)}
function fail(){ok=false;stop();document.querySelectorAll('.rd-jav canvas').forEach(c=>c.remove());document.querySelectorAll('.rd-jav.anim').forEach(e=>e.classList.remove('anim'))}
function paint(el){const c=el.querySelector('canvas');if(!c||!ok)return;const o=inst(el.dataset.jk);try{draw(c,o.S,'#111','#fff',o.wt,o.mode==='work',+el.dataset.sz)}catch(e){fail()}}
const io=('IntersectionObserver' in window)?new IntersectionObserver(es=>{es.forEach(e=>e.isIntersecting?vis.add(e.target):vis.delete(e.target));sched()}):null;
// The canvas is the figure's size in device pixels, no larger. A frozen figure (painted once; the app icon
// is captured from one) keeps at least 2x.
const px_=(el)=>Math.max(1,Math.round((+el.dataset.sz)*(devicePixelRatio||1)));
// An animated figure under 100px is a WebGL canvas of its own; others a 2D canvas fed from
// the shared offscreen context.
function canvasOf(el){let c=el.querySelector('canvas');const w=el.dataset.jf?(+el.dataset.sz)*Math.max(2,Math.ceil(devicePixelRatio||1)):px_(el),gl=!el.dataset.jf&&+el.dataset.sz<100?'1':'';
  if(c&&(c.dataset.gl||'')!==gl){c.remove();c=null}
  if(c&&c.width!==w)(c.width=c.height=w);if(!c){c=document.createElement('canvas');c.width=c.height=w;if(gl)c.dataset.gl=gl;el.appendChild(c);return [c,true]}return [c,false]}
function scan(){pend=0;if(io)io.disconnect();vis.clear();live=[...document.querySelectorAll('.rd-jav')];let n=0;
  live.forEach(el=>{if(el.dataset.jf){if(ok&&el.getClientRects().length){canvasOf(el);el.classList.add('anim');paint(el)}return}
    const o=inst(el.dataset.jk),m=el.dataset.jm||'idle';if(o.req!==m){o.req=m;setMode(o,m)}
    let c=el.querySelector('canvas');
    if(ok&&n<4&&el.getClientRects().length){n++;const [cv,fresh]=canvasOf(el);c=cv;if(fresh)c.addEventListener('pointerdown',()=>{o.V.sq=-1.2;o.V.pitch=-4;o.rest=false;wake()})
      el.classList.add('anim');if(io)io.observe(el);else vis.add(el);
      if(RMQ.matches){for(let i=0;i<240;i++){o.t+=1/120;phys(o)}}paint(el)}
    else{if(c)c.remove();el.classList.remove('anim')}});
  sched()}
function req(){if(!pend)pend=requestAnimationFrame(scan)}
const paused=()=>RMQ.matches||!ok||document.hidden||!focused;
function stop(){cancelAnimationFrame(raf);clearTimeout(tmr);raf=0;tmr=0}
// The figures on screen that animate.
const moving=()=>live.filter(el=>!el.dataset.jf&&el.isConnected&&el.classList.contains('anim')&&vis.has(el));
function sched(){if(paused()){if(raf||tmr)sleptAt=sleptAt||performance.now();stop();return}if(!raf&&!tmr)wake()}
// Start (again): the time slept counts for every figure's clock, so the next gesture comes on time.
function wake(){if(paused())return;stop();const now=performance.now();if(sleptAt){const s=(now-sleptAt)/1000;for(const el of moving())inst(el.dataset.jk).t+=s;sleptAt=0}last=now;raf=requestAnimationFrame(loop)}
function loop(){raf=0;
  // The clock is performance.now(): a requestAnimationFrame time is the frame's start and can lie well before.
  // Too early for the next frame (a fast display): wait for the following one.
  const now=performance.now();
  if(now-last<1000/FPS-5){raf=requestAnimationFrame(loop);return}
  const d=Math.min(.05,(now-last)/1000);last=now;let busy=false,next=Infinity;
  for(const el of moving()){const o=inst(el.dataset.jk);o.t+=d;brain(o);o.acc+=d;while(o.acc>1/120){phys(o);o.acc-=1/120}
    if(settle(o,.25/((el.querySelector('canvas')?.width||88)*FILL/(2*HR)))){if(!o.rest){o.rest=true;paint(el)}next=Math.min(next,due(o)-o.t)}
    else{o.rest=false;o.wt+=d;busy=true;paint(el)}}
  if(paused())return void(sleptAt=performance.now());
  // Moving: the next frame in about 1/30 s. All at rest: sleep until the next gesture is due.
  // (aim a little before now + 1/30 s and let requestAnimationFrame land on the display frame)
  if(busy)tmr=setTimeout(()=>{tmr=0;raf=requestAnimationFrame(loop)},Math.max(0,now+1000/FPS-performance.now()-4));
  else if(next<Infinity){sleptAt=performance.now();tmr=setTimeout(()=>{tmr=0;wake()},Math.max(16,next*1000))}}
document.addEventListener('visibilitychange',sched);
addEventListener('blur',()=>{focused=false;sched()});
addEventListener('focus',()=>{focused=true;sched()});
RMQ.addEventListener?.('change',()=>req());
// _draw: for the pixel comparison with the old figure (web/test/avatar.browser.test.ts).
return {req,scan,_draw:draw};
})();
