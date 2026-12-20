// @ts-nocheck
// Jeff avatar, 3D (features.redesign). Ported from design/redesign/jeff-avatar.html, in the multi-instance
// form the mockup uses (jeff-app-mockup.html v16): every .rd-jav element on the page is one figure; at most
// 4 animate at a time (the rest show the static SVG), frozen ones (data-jf) paint once.
// White hat, slim band high on the head, crown wider than the head, hat not tall, head opaque.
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

const SG=48,WH=true,FPS=30;
// geometry (model units; figure spans y -1 .. ~0.8)
const HR=.62, PV=-.38, RC=-.38, BW=.42, SY=.45;
const HD=[];for(let i=0;i<=16;i++){const a=-Math.PI/2+i/16*Math.PI;HD.push({r:HR*Math.cos(a),y:PV+HR*Math.sin(a)});}
const BT=.7;
const BD=[{r:BW,y:.44},{r:BW+.01,y:.55},{r:BW+.03,y:BT},{r:.3,y:.8}];
const PF=[];for(let k=0;k<4;k++){const a=k*Math.PI/2;PF.push({x:.45*Math.cos(a),y:.9,z:.45*Math.sin(a),r:.27});}
PF.push({x:0,y:.99,z:0,r:.29});PF.push({x:0,y:.88,z:0,r:.4});

/* ---------- the mesh, laid out once ---------- */
// Rings of SG points round the y axis; balls 13 x 24; eyes 11 x 20 (each a grid of rows x columns, closed
// round the columns). Vertex order and triangle order are those of the original per-frame build.
const RCOS=new Float64Array(SG),RSIN=new Float64Array(SG);
for(let j=0;j<SG;j++){const th=j/SG*Math.PI*2;RCOS[j]=Math.cos(th);RSIN[j]=Math.sin(th);}
const BCA=new Float64Array(13),BSA=new Float64Array(13),BCT=new Float64Array(24),BST=new Float64Array(24);
for(let i=0;i<=12;i++){const a=-Math.PI/2+i/12*Math.PI;BCA[i]=Math.cos(a);BSA[i]=Math.sin(a);}
for(let j=0;j<24;j++){const th=j/24*Math.PI*2;BCT[j]=Math.cos(th);BST[j]=Math.sin(th);}
const EYY=new Float64Array(220),EQ4=new Float64Array(220),ENX=new Float64Array(220),ENZ=new Float64Array(220);
for(let i=0;i<=10;i++){const a=-Math.PI/2+i/10*Math.PI;for(let j=0;j<20;j++){const q=j/20*Math.PI*2,ux=Math.cos(a)*Math.cos(q),uy=Math.sin(a),uz=Math.cos(a)*Math.sin(q),n=i*20+j;
  const yy=Math.sign(uy)*Math.pow(Math.abs(uy),.6);EYY[n]=yy;EQ4[n]=Math.sqrt(1-yy*yy*yy*yy);ENX[n]=ux/(Math.hypot(ux,uz)||1);ENZ[n]=uz/(Math.hypot(ux,uz)||1);}}
const HAT_RINGS=[{r:0,y:BD[0].y}].concat(BD);
const N_HEAD=HD.length*SG, N_EYES=2*11*20, N_HAT=HAT_RINGS.length*SG+PF.length*13*24;
const V_HEAD=0, V_EYES=V_HEAD+N_HEAD, V_HAT=V_EYES+N_EYES, V_HULL=V_HAT+N_HAT, V_ALL=V_HULL+N_HAT;
const IDX=[];
function gridIdx(base,rows,n){for(let i=0;i<rows-1;i++)for(let j=0;j<n;j++){const k=(j+1)%n,a=base+i*n+j,b=base+i*n+k,d=base+(i+1)*n+k,e=base+(i+1)*n+j;IDX.push(a,b,d,a,d,e);}}
function hatIdx(base){gridIdx(base,HAT_RINGS.length,SG);let b=base+HAT_RINGS.length*SG;for(let i=0;i<PF.length;i++,b+=13*24)gridIdx(b,13,24);}
const I_HEAD=IDX.length;gridIdx(V_HEAD,HD.length,SG);
const I_EYES=IDX.length;gridIdx(V_EYES,11,20);gridIdx(V_EYES+220,11,20);
const I_HAT=IDX.length;hatIdx(V_HAT);
const I_HULL=IDX.length;hatIdx(V_HULL);
const I_END=IDX.length;
const INDICES=new Uint16Array(IDX);IDX.length=0;
const VERTS=new Float32Array(V_ALL*3);

/* ---------- pose: the head and hat transforms for one frame, no allocation ---------- */
let yc0=1,ys0=0,yc1=1,ys1=0,cb=1,sb=0,cc=1,sc=0,sx=1,sqf=1,hxc=1,hxs=0,hzc=1,hzs=0,hty=0,px=0,py=0,pz=0;
function pose(S){yc0=Math.cos(S.yaw);ys0=Math.sin(S.yaw);const a1=S.yaw+S.hy;yc1=Math.cos(a1);ys1=Math.sin(a1);cb=Math.cos(S.pitch);sb=Math.sin(S.pitch);
  cc=Math.cos(S.roll);sc=Math.sin(S.roll);sx=1-S.sq*.5;sqf=1+S.sq;hxc=Math.cos(S.hx);hxs=Math.sin(S.hx);hzc=Math.cos(S.hz);hzs=Math.sin(S.hz);hty=S.ht;}
// head(S,x,y,z,ya) of the original, result in px/py/pz; `hy` picks the hat's extra yaw.
function head(x,y,z,hy){y-=RC;x*=sx;z*=sx;const ca=hy?yc1:yc0,sa=hy?ys1:ys0,x1=x*ca+z*sa,z1=-x*sa+z*ca;
  const y2=y*cb-z1*sb,z2=y*sb+z1*cb;px=x1*cc-y2*sc;py=(x1*sc+y2*cc+RC+1)*sqf-1;pz=z2;}
function hat(x,y,z){y+=hty;const x1=x*hxc-y*hxs,y1=x*hxs+y*hxc;const y2=y1*hzc-z*hzs,z2=y1*hzs+z*hzc;head(x1,y2+PV,z2,true);}

let Wc=0,SCc=0,CXc=0,CYc=0,ZB=0;
// One vertex into VERTS, in clip space (X(q)/W*2-1, 1-Y(q)/W*2, -(z-zb)*.3, as put() did).
function emit(v){const o=v*3;VERTS[o]=(CXc+px*SCc)/Wc*2-1;VERTS[o+1]=1-(CYc-py*SCc)/Wc*2;VERTS[o+2]=-(pz-ZB)*.3;}
function ringsHat(v,rings){for(let i=0;i<rings.length;i++){const r=rings[i].r,y=rings[i].y;for(let j=0;j<SG;j++){hat(r*RCOS[j],y,r*RSIN[j]);emit(v++);}}return v;}
function ball(v,c0,c1,c2,r){for(let i=0;i<=12;i++){const rc=r*BCA[i];for(let j=0;j<24;j++){px=c0+rc*BCT[j];py=c1+r*1*BSA[i];pz=c2+rc*BST[j];emit(v++);}}return v;}
const HULL_RINGS=HAT_RINGS.map(()=>({r:0,y:0}));
const CEN=new Float64Array(PF.length*3);

function build(S,W,big,wt,work){
  Wc=W;SCc=W*.39;CXc=W/2;CYc=W*.455;pose(S);
  const ow=big? .035:.06;
  // head
  ZB=0;let v=V_HEAD;
  for(let i=0;i<HD.length;i++){const r=HD[i].r,y=HD[i].y;for(let j=0;j<SG;j++){head(r*RCOS[j],y,r*RSIN[j],false);emit(v++);}}
  // eyes
  v=V_EYES;
  for(let s=-1;s<=1;s+=2){const th0=Math.PI/2-s*.36-S.gx*.32,el0=-.1+S.gy*(S.gy>0? .08:.14),ea=big? .065:.1,eb=.16*Math.max(S.open,.02)+ea,ce=Math.cos(el0);
    for(let n=0;n<220;n++){const yy=EYY[n],q4=EQ4[n],el=el0+eb*yy/HR,th=th0-ea*q4*ENX[n]/HR/ce,R=HR+.04*ENZ[n]*q4;
      head(R*Math.cos(el)*Math.cos(th),RC+R*Math.sin(el),R*Math.cos(el)*Math.sin(th),false);emit(v++);}}
  // hat, then its outline hull (pushed back by .9)
  for(let i=0;i<PF.length;i++){const f=PF[i];hat(f.x,f.y,f.z);CEN[i*3]=px;CEN[i*3+1]=py;CEN[i*3+2]=pz;}
  v=ringsHat(V_HAT,HAT_RINGS);
  for(let i=0;i<PF.length;i++){const f=PF[i],wob=i<5?1+.03*Math.sin(wt*3+i*1.7)*(work?2:1):1;v=ball(v,CEN[i*3],CEN[i*3+1],CEN[i*3+2],f.r*wob*(1-S.sq*.3));}
  ZB=.9;
  HULL_RINGS[0].r=BW+ow;HULL_RINGS[0].y=BD[0].y-ow;for(let i=0;i<BD.length;i++){HULL_RINGS[i+1].r=BD[i].r+ow;HULL_RINGS[i+1].y=BD[i].y;}
  v=ringsHat(V_HULL,HULL_RINGS);
  for(let i=0;i<PF.length;i++){const f=PF[i],wob=i<5?1+.03*Math.sin(wt*3+i*1.7)*(work?2:1):1;v=ball(v,CEN[i*3],CEN[i*3+1],CEN[i*3+2],f.r*wob*(1-S.sq*.3)+ow);}
}

// The WebGL program and buffers for one context.
function setup(gl,c){c.addEventListener('webglcontextlost',e=>{e.preventDefault();fail()});
  const sh=(t,s)=>{const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);return o;};const pr=gl.createProgram();
  gl.attachShader(pr,sh(gl.VERTEX_SHADER,'attribute vec3 p;void main(){gl_Position=vec4(p,1.);}'));gl.attachShader(pr,sh(gl.FRAGMENT_SHADER,'precision mediump float;uniform vec4 c;void main(){gl_FragColor=c;}'));
  gl.linkProgram(pr);gl.useProgram(pr);const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,VERTS.byteLength,gl.DYNAMIC_DRAW);gl.enableVertexAttribArray(0);gl.bindAttribLocation(pr,0,'p');gl.linkProgram(pr);gl.useProgram(pr);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
  const ib=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,INDICES,gl.STATIC_DRAW);
  gl.enable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.clearColor(0,0,0,0);return{c,gl,u:gl.getUniformLocation(pr,'c')};}
const GLO={antialias:true,premultipliedAlpha:true,alpha:true};
// One offscreen context per canvas size, for figures copied into a 2D canvas (frozen ones, and large ones with
// the hat's band lines drawn on top).
const GLS={};
function glFor(W){if(GLS[W])return GLS[W];const c=document.createElement('canvas');c.width=c.height=W;const gl=c.getContext('webgl',GLO);if(!gl)throw new Error('nogl');return GLS[W]=setup(gl,c);}
// An animated figure draws straight into its own WebGL canvas on the page: no copy into a 2D canvas per frame.
function own(c){if(c.__g)return c.__g;const gl=c.getContext('webgl',GLO);if(!gl)throw new Error('nogl');return c.__g=setup(gl,c);}
const RGB={};
function rgb(h){if(RGB[h])return RGB[h];let x=h.slice(1);if(x.length===3)x=x.replace(/./g,'$&$&');return RGB[h]=[0,2,4].map(k=>parseInt(x.substr(k,2),16)/255);}
function draw(c,S,fg,bg,wt,work,size){const W=c.width,sc=W*.39,cx=W/2,cy=W*.455,X=(x)=>cx+x*sc,Y=(y)=>cy-y*sc;
  const big=size>=100,direct=c.dataset.gl==='1',G=direct?own(c):glFor(W),gl=G.gl;
  build(S,W,big,wt,work);
  gl.viewport(0,0,W,W);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  gl.bufferSubData(gl.ARRAY_BUFFER,0,VERTS);
  const F=rgb(fg),B=rgb(bg);
  const put=(from,to,col)=>{gl.uniform4f(G.u,col[0],col[1],col[2],1);gl.drawElements(gl.TRIANGLES,to-from,gl.UNSIGNED_SHORT,from*2);};
  put(I_HEAD,I_EYES,F);put(I_EYES,I_HAT,B);put(I_HAT,I_HULL,WH?B:F);if(WH)put(I_HULL,I_END,F);
  if(direct)return;
  const g=c.getContext('2d');
  g.clearRect(0,0,W,W);g.globalAlpha=1;g.drawImage(G.c,0,0);g.lineJoin='round';
  g.strokeStyle=bg;g.lineCap='round';
  if(big){pose(S);hat(0,BT,0);const oz=pz;g.lineWidth=sc*.022;g.strokeStyle=WH?fg:bg;
    for(let k=0;k<4;k++){const am=Math.PI/4+k*Math.PI/2;hat(Math.cos(am),BT,Math.sin(am));const nz=pz-oz;if(nz<.2)continue;
      hat((BW+.03)*Math.cos(am),BT+.02,(BW+.03)*Math.sin(am));const ax=X(px),ay=Y(py);hat((BW+.14)*Math.cos(am),BT+.2,(BW+.14)*Math.sin(am));
      g.globalAlpha=Math.min(1,nz*1.6)*.6;g.beginPath();g.moveTo(ax,ay);g.lineTo(X(px),Y(py));g.stroke();}}
  g.globalAlpha=1;}

/* ---------- motion ---------- */
const K={yaw:[90,11],pitch:[110,12],roll:[90,11],sq:[220,13],open:[900,48],gx:[140,16],gy:[140,16],hx:[70,5],hz:[70,5],hy:[50,6],ht:[90,8]};
// "braucht dich" nods every NOD seconds; idle looks around every LOOK..LOOK+LOOKR seconds and rests in between.
const KEYS=Object.keys(K),NOD=4,LOOK=3.5,LOOKR=2.5;
const RMQ=matchMedia('(prefers-reduced-motion: reduce)'),INST=new Map();
let ok=true,live=[],vis=new Set(),raf=0,tmr=0,last=0,pend=0,sleptAt=0,focused=document.hasFocus();
function make(){return{yaw:.2,pitch:0,roll:0,sq:0,open:1,gx:0,gy:0,hx:-.2,hz:0,hy:0,ht:0};}
function inst(k){let o=INST.get(k);if(!o){const S=make(),V={},T=Object.assign({},S);for(const q in S)V[q]=0;o={S,V,T,mode:'idle',req:null,t:0,wt:0,acc:0,nextAct:.6,step:0,nextBlink:1.5+Math.random()*2,blinkEnd:0,rest:false};INST.set(k,o)}return o}
function setMode(o,m){o.mode=m;o.rest=false;const T=o.T,V=o.V;if(m==='done'){T.yaw=.2;T.open=.3;V.ht=4.2;V.hy=-14;V.sq=-.6;o.doneEnd=o.t+2.6}else T.open=1;if(m==='idle'){o.nextAct=o.t+.4;T.gy=0}}
function brain(o){const T=o.T,V=o.V,t=o.t,mode=o.mode;
  if(mode==='done'&&t>o.doneEnd)setMode(o,'idle');
  if(mode==='work'){T.yaw=.65*Math.sin(t*2.2);T.pitch=.1*Math.sin(t*4.4);T.sq=.04*Math.sin(t*6.5);T.roll=0;T.gx=.6*Math.sin(t*2.2+.5);T.gy=0;}
  // "braucht dich": a nod every 2.4 s, standing still in between
  else if(mode==='need'){T.yaw=.5;T.roll=.07;T.gx=.5;T.gy=.8;T.sq=0;const ph=t%NOD;T.pitch=ph<.18? .14:-.26;}
  else if(mode==='done'){T.pitch=0;T.gx=0;T.gy=.3;T.sq=0;T.roll=-.08;}
  // idle: looks around now and then; between looks it rests (no breathing, so it can stand still)
  else{T.sq=0;if(t>o.nextAct){const seq=[[.6,0,0,.5,0],[-.5,0,0,-.5,0],[.15,-.24,.04,0,.8],[.2,0,0,0,0],[.45,.12,-.05,.4,-.6],[.2,0,0,0,0]];const a=seq[o.step++%seq.length];T.yaw=a[0];T.pitch=a[1];T.roll=a[2];T.gx=a[3];T.gy=a[4];o.nextAct=t+LOOK+Math.random()*LOOKR;}}
  if(o.mode!=='done'){if(t>o.nextBlink){o.blinkEnd=t+.12;o.nextBlink=t+2.5+Math.random()*3;}T.open=t<o.blinkEnd?0:1;}
  const cl=(v,m)=>Math.max(-m,Math.min(m,v));
  T.hx=(o.mode==='done'?-.3:-.2)+cl(V.yaw*.08,.35)-cl(V.roll*.25,.35);T.hz=cl(V.pitch*.14,.3);T.hy=cl(-V.yaw*.12,.8);T.ht=0;}
function phys(o){const S=o.S,T=o.T,V=o.V,h=1/120;for(const k in S){const a=K[k][0]*(T[k]-S[k])-K[k][1]*V[k];V[k]+=a*h;S[k]+=V[k]*h;}if(S.ht<0){S.ht=0;if(V.ht<0){V.sq=V.ht*.2;V.ht=0;}}}
// Settled: what is left of the motion moves the figure by less than a quarter of a device pixel (`eps` in
// model units for this canvas); snap to the target.
function settle(o,eps){if(o.mode==='work'||o.mode==='done')return false;const S=o.S,T=o.T,V=o.V;
  for(const k of KEYS)if(Math.abs(T[k]-S[k])>eps||Math.abs(V[k])>eps*8)return false;
  for(const k of KEYS){S[k]=T[k];V[k]=0}return true}
// When this figure moves next on its own (seconds of its own clock).
function due(o){if(o.mode==='need')return Math.min(o.nextBlink,o.t-(o.t%NOD)+NOD);return Math.min(o.nextBlink,o.nextAct)}
function fail(){ok=false;stop();document.querySelectorAll('.rd-jav canvas').forEach(c=>c.remove());document.querySelectorAll('.rd-jav.anim').forEach(e=>e.classList.remove('anim'))}
function paint(el){const c=el.querySelector('canvas');if(!c||!ok)return;const o=inst(el.dataset.jk),d=el.closest('.dark,.rd-dark');try{draw(c,o.S,d?'#f2f2f2':'#111',d?'#141414':'#fff',o.wt,o.mode==='work',+el.dataset.sz)}catch(e){fail()}}
const io=('IntersectionObserver' in window)?new IntersectionObserver(es=>{es.forEach(e=>e.isIntersecting?vis.add(e.target):vis.delete(e.target));sched()}):null;
// The canvas is the figure's size in device pixels, no larger. A frozen figure (painted once; the app icon
// is captured from one) keeps at least 2x.
const px_=(el)=>Math.max(1,Math.round((+el.dataset.sz)*(devicePixelRatio||1)));
// An animated figure under 100px (no band lines) is a WebGL canvas of its own; others a 2D canvas fed from
// the shared offscreen context.
function canvasOf(el){let c=el.querySelector('canvas');const w=el.dataset.jf?(+el.dataset.sz)*Math.max(2,Math.ceil(devicePixelRatio||1)):px_(el),gl=!el.dataset.jf&&+el.dataset.sz<100?'1':'';
  if(c&&(c.dataset.gl||'')!==gl){c.remove();c=null}
  if(c&&c.width!==w)(c.width=c.height=w);if(!c){c=document.createElement('canvas');c.width=c.height=w;if(gl)c.dataset.gl=gl;el.appendChild(c);return [c,true]}return [c,false]}
function scan(){pend=0;if(io)io.disconnect();vis.clear();live=[...document.querySelectorAll('.rd-jav')];let n=0;
  // A frozen figure is painted once per canvas size and look; a scan runs after every render of any figure, and
  // repainting each older message's Jeff then cost a WebGL draw per figure per keystroke (docs/perf.md).
  live.forEach(el=>{if(el.dataset.jf){if(ok&&el.getClientRects().length){const [c,fresh]=canvasOf(el),pw=c.width+(el.closest('.dark,.rd-dark')?'d':'l');el.classList.add('anim');if(fresh||c.dataset.pw!==pw){c.dataset.pw=pw;paint(el)}}return}
    const o=inst(el.dataset.jk),m=el.dataset.jm||'idle';if(o.req!==m){o.req=m;setMode(o,m)}
    let c=el.querySelector('canvas');
    if(ok&&n<4&&el.getClientRects().length){n++;const [cv,fresh]=canvasOf(el);c=cv;if(fresh)c.addEventListener('pointerdown',()=>{o.V.sq=-1.2;o.V.ht=2.4;o.rest=false;wake()})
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
    if(settle(o,.25/((el.querySelector('canvas')?.width||88)*.39))){if(!o.rest){o.rest=true;paint(el)}next=Math.min(next,due(o)-o.t)}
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
