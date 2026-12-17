// @ts-nocheck
// The Jeff figure as it was before the Dec 2026 rewrite (per-frame mesh build), kept only as the reference
// for web/test/avatar.browser.test.ts: the new one must paint the same pixels for the same pose.
// Jeff avatar, 3D (features.redesign). Ported as it is from design/redesign/jeff-avatar.html, in the
// multi-instance form the mockup uses (jeff-app-mockup.html v16): every .rd-javo element on the page is
// one figure; at most 4 animate at a time (the rest show the static SVG), frozen ones (data-jf) paint once.
// White hat, slim band high on the head, crown wider than the head, hat not tall, head opaque.
// React only renders the placeholder span (JeffAvatar.tsx) and calls JAV.req() after each change.
export const JAV=(()=>{

const dpr=2,SG=48,WH=true;
// geometry (model units; figure spans y -1 .. ~0.8)
const HR=.62, PV=-.38, RC=-.38, BW=.42, SY=.45;
const HD=[];for(let i=0;i<=16;i++){const a=-Math.PI/2+i/16*Math.PI;HD.push({r:HR*Math.cos(a),y:PV+HR*Math.sin(a)});}
const BT=.7;
const BD=[{r:BW,y:.44},{r:BW+.01,y:.55},{r:BW+.03,y:BT},{r:.3,y:.8}];
const PF=[];for(let k=0;k<4;k++){const a=k*Math.PI/2;PF.push({x:.45*Math.cos(a),y:.9,z:.45*Math.sin(a),r:.27});}
PF.push({x:0,y:.99,z:0,r:.29});PF.push({x:0,y:.88,z:0,r:.4});

function make(){const S={yaw:.2,pitch:0,roll:0,sq:0,open:1,gx:0,gy:0,hx:-.2,hz:0,hy:0,ht:0};return S;}
function head(S,x,y,z,ya){y-=RC;const sx=1-S.sq*.5;x*=sx;z*=sx;const a=S.yaw+(ya||0),ca=Math.cos(a),sa=Math.sin(a),x1=x*ca+z*sa,z1=-x*sa+z*ca;
  const cb=Math.cos(S.pitch),sb=Math.sin(S.pitch),y2=y*cb-z1*sb,z2=y*sb+z1*cb;
  const cc=Math.cos(S.roll),sc=Math.sin(S.roll);return[x1*cc-y2*sc,(x1*sc+y2*cc+RC+1)*(1+S.sq)-1,z2];}
function hat(S,x,y,z){y+=S.ht;const c=Math.cos(S.hx),s=Math.sin(S.hx),x1=x*c-y*s,y1=x*s+y*c;
  const c2=Math.cos(S.hz),s2=Math.sin(S.hz),y2=y1*c2-z*s2,z2=y1*s2+z*c2;return head(S,x1,y2+PV,z2,S.hy);}
const GLS={};
function glFor(W){if(GLS[W])return GLS[W];const c=document.createElement('canvas');c.width=c.height=W;const gl=c.getContext('webgl',{antialias:true,premultipliedAlpha:true,alpha:true});if(!gl)throw new Error('nogl');c.addEventListener('webglcontextlost',e=>{e.preventDefault();fail()});
  const sh=(t,s)=>{const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);return o;};const pr=gl.createProgram();
  gl.attachShader(pr,sh(gl.VERTEX_SHADER,'attribute vec3 p;void main(){gl_Position=vec4(p,1.);}'));gl.attachShader(pr,sh(gl.FRAGMENT_SHADER,'precision mediump float;uniform vec4 c;void main(){gl_FragColor=c;}'));
  gl.linkProgram(pr);gl.useProgram(pr);const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.enableVertexAttribArray(0);gl.bindAttribLocation(pr,0,'p');gl.linkProgram(pr);gl.useProgram(pr);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
  gl.enable(gl.DEPTH_TEST);gl.clearColor(0,0,0,0);return GLS[W]={c,gl,u:gl.getUniformLocation(pr,'c')};}
function rgb(h){h=h.slice(1);if(h.length===3)h=h.replace(/./g,'$&$&');return[0,2,4].map(k=>parseInt(h.substr(k,2),16)/255);}
function grid(A,P){for(let i=0;i<P.length-1;i++){const n=P[i].length;for(let j=0;j<n;j++){const k=(j+1)%n,a=P[i][j],b=P[i][k],d=P[i+1][k],e=P[i+1][j];A.push(a,b,d,a,d,e);}}}
function rings(R,f){return R.map(rg=>{const a=[];for(let j=0;j<SG;j++){const th=j/SG*Math.PI*2;a.push(f(rg.r*Math.cos(th),rg.y,rg.r*Math.sin(th)));}return a;});}
function ball(A,c,r,sy){const P=[];for(let i=0;i<=12;i++){const a=-Math.PI/2+i/12*Math.PI,row=[];for(let j=0;j<24;j++){const th=j/24*Math.PI*2;row.push([c[0]+r*Math.cos(a)*Math.cos(th),c[1]+r*sy*Math.sin(a),c[2]+r*Math.cos(a)*Math.sin(th)]);}P.push(row);}grid(A,P);}
function draw(c,S,fg,bg,t,work){const g=c.getContext('2d'),W=c.width,sc=W*.39,cx=W/2,cy=W*.455,X=p=>cx+p[0]*sc,Y=p=>cy-p[1]*sc;
  const big=W>=100*dpr,hc=head(S,0,RC,0),G=glFor(W),gl=G.gl;
  const hf=(x,y,z)=>hat(S,x,y,z),ow=big?.035:.06;
  const A={head:[],eyes:[],hat:[],hull:[]};
  grid(A.head,rings(HD,(x,y,z)=>head(S,x,y,z)));
  for(const s of[-1,1]){const th0=Math.PI/2-s*.36-S.gx*.32,el0=-.1+S.gy*(S.gy>0?.08:.14),ea=big?.065:.1,eb=.16*Math.max(S.open,.02)+ea,P=[];
    for(let i=0;i<=10;i++){const a=-Math.PI/2+i/10*Math.PI,row=[];for(let j=0;j<20;j++){const q=j/20*Math.PI*2,ux=Math.cos(a)*Math.cos(q),uy=Math.sin(a),uz=Math.cos(a)*Math.sin(q);
      const m=Math.max(Math.abs(ux),Math.abs(uz))||1,k=Math.sqrt(1-uy*uy)/Math.hypot(ux,uz||1e-9)||0,px=ux*k,pz=uz*k,yy=Math.sign(uy)*Math.pow(Math.abs(uy),.6);const el=el0+eb*yy/HR,th=th0-ea*Math.sqrt(1-yy*yy*yy*yy)*(ux/(Math.hypot(ux,uz)||1))/HR/Math.cos(el0),R=HR+.04*(uz/(Math.hypot(ux,uz)||1))*Math.sqrt(1-yy*yy*yy*yy);row.push(head(S,R*Math.cos(el)*Math.cos(th),RC+R*Math.sin(el),R*Math.cos(el)*Math.sin(th)));}P.push(row);}grid(A.eyes,P);}
  grid(A.hat,rings([{r:0,y:BD[0].y}].concat(BD),hf));
  grid(A.hull,rings([{r:BW+ow,y:BD[0].y-ow}].concat(BD.map(b=>({r:b.r+ow,y:b.y}))),hf));
  for(let i=0;i<PF.length;i++){const f=PF[i],wob=i<5?1+.03*Math.sin(t*3+i*1.7)*(work?2:1):1,p=hf(f.x,f.y,f.z),r=f.r*wob*(1-S.sq*.3);ball(A.hat,p,r,1);ball(A.hull,p,r+ow,1);}
  gl.viewport(0,0,W,W);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const put=(pts,col,cull,zb)=>{const a=new Float32Array(pts.length*3);for(let i=0;i<pts.length;i++){const q=pts[i];a[i*3]=X(q)/W*2-1;a[i*3+1]=1-Y(q)/W*2;a[i*3+2]=-(q[2]-(zb||0))*.3;}
    if(cull){gl.enable(gl.CULL_FACE);gl.cullFace(cull);}else gl.disable(gl.CULL_FACE);gl.bufferData(gl.ARRAY_BUFFER,a,gl.DYNAMIC_DRAW);gl.uniform4f(G.u,col[0],col[1],col[2],1);gl.drawArrays(gl.TRIANGLES,0,pts.length);};
  const F=rgb(fg),B=rgb(bg);
  put(A.head,F);put(A.eyes,B);put(A.hat,WH?B:F);if(WH)put(A.hull,F,0,.9);
  g.clearRect(0,0,W,W);g.globalAlpha=1;g.drawImage(G.c,0,0);g.lineJoin='round';
  g.strokeStyle=bg;g.lineCap='round';
  if(!WH&&W>=50*dpr){g.lineWidth=sc*(big?.04:.06);const o=hat(S,0,SY,0);
    for(let j=0;j<SG;j++){const a0=j/SG*Math.PI*2,a1=(j+1)/SG*Math.PI*2,am=(a0+a1)/2,n=hat(S,Math.cos(am),SY,Math.sin(am)),nz=n[2]-o[2];if(nz<.2)continue;const p=hat(S,(BW+.006)*Math.cos(a0),SY,(BW+.006)*Math.sin(a0)),q=hat(S,(BW+.006)*Math.cos(a1),SY,(BW+.006)*Math.sin(a1));g.globalAlpha=Math.min(1,nz*1.6)*.75;g.beginPath();g.moveTo(X(p),Y(p));g.lineTo(X(q),Y(q));g.stroke();}}
  if(big){const o=hat(S,0,BT,0);g.lineWidth=sc*.022;g.strokeStyle=WH?fg:bg;
    for(let k=0;k<4;k++){const am=Math.PI/4+k*Math.PI/2,n=hat(S,Math.cos(am),BT,Math.sin(am)),nz=n[2]-o[2];if(nz<.2)continue;const p=hat(S,(BW+.03)*Math.cos(am),BT+.02,(BW+.03)*Math.sin(am)),q=hat(S,(BW+.14)*Math.cos(am),BT+.2,(BW+.14)*Math.sin(am));g.globalAlpha=Math.min(1,nz*1.6)*.6;g.beginPath();g.moveTo(X(p),Y(p));g.lineTo(X(q),Y(q));g.stroke();}}
  g.globalAlpha=1;}


const K={yaw:[90,11],pitch:[110,12],roll:[90,11],sq:[220,13],open:[900,48],gx:[140,16],gy:[140,16],hx:[70,5],hz:[70,5],hy:[50,6],ht:[90,8]};
const RMQ=matchMedia('(prefers-reduced-motion: reduce)'),INST=new Map();let ok=true,live=[],vis=new Set(),raf=0,last=0,pend=0;
function inst(k){let o=INST.get(k);if(!o){const S=make(),V={},T=Object.assign({},S);for(const q in S)V[q]=0;o={S,V,T,mode:'idle',req:null,t:0,acc:0,nextAct:.6,step:0,nextBlink:1.5+Math.random()*2,blinkEnd:0};INST.set(k,o)}return o}
function setMode(o,m){o.mode=m;const T=o.T,V=o.V;if(m==='done'){T.yaw=.2;T.open=.3;V.ht=4.2;V.hy=-14;V.sq=-.6;o.doneEnd=o.t+2.6}else T.open=1;if(m==='idle'){o.nextAct=o.t+.4;T.gy=0}}
function brain(o){const T=o.T,V=o.V,t=o.t,mode=o.mode;
  if(mode==='done'&&t>o.doneEnd)setMode(o,'idle');
  if(mode==='work'){T.yaw=.65*Math.sin(t*2.2);T.pitch=.1*Math.sin(t*4.4);T.sq=.04*Math.sin(t*6.5);T.roll=0;T.gx=.6*Math.sin(t*2.2+.5);T.gy=0;}
  else if(mode==='need'){T.yaw=.5;T.roll=.07;T.gx=.5;T.gy=.8;T.sq=0;const ph=t%2.4;T.pitch=ph<.18?.14:-.26;}
  else if(mode==='done'){T.pitch=0;T.gx=0;T.gy=.3;T.sq=0;T.roll=-.08;}
  else{T.sq=.012*Math.sin(t*1.6);if(t>o.nextAct){const seq=[[.6,0,0,.5,0],[-.5,0,0,-.5,0],[.15,-.24,.04,0,.8],[.2,0,0,0,0],[.45,.12,-.05,.4,-.6],[.2,0,0,0,0]];const a=seq[o.step++%seq.length];T.yaw=a[0];T.pitch=a[1];T.roll=a[2];T.gx=a[3];T.gy=a[4];o.nextAct=t+1.3+Math.random()*1.2;}}
  if(o.mode!=='done'){if(t>o.nextBlink){o.blinkEnd=t+.12;o.nextBlink=t+2.5+Math.random()*3;}T.open=t<o.blinkEnd?0:1;}
  const cl=(v,m)=>Math.max(-m,Math.min(m,v));
  T.hx=(o.mode==='done'?-.3:-.2)+cl(V.yaw*.08,.35)-cl(V.roll*.25,.35);T.hz=cl(V.pitch*.14,.3);T.hy=cl(-V.yaw*.12,.8);T.ht=0;}
function phys(o){const S=o.S,T=o.T,V=o.V,h=1/120;for(const k in S){const a=K[k][0]*(T[k]-S[k])-K[k][1]*V[k];V[k]+=a*h;S[k]+=V[k]*h;}if(S.ht<0){S.ht=0;if(V.ht<0){V.sq=V.ht*.2;V.ht=0;}}}
function fail(){ok=false;cancelAnimationFrame(raf);raf=0;document.querySelectorAll('.rd-javo canvas').forEach(c=>c.remove());document.querySelectorAll('.rd-javo.anim').forEach(e=>e.classList.remove('anim'))}
function paint(el){const c=el.querySelector('canvas');if(!c||!ok)return;const o=inst(el.dataset.jk),d=el.closest('.dark,.rd-dark');try{draw(c,o.S,d?'#f2f2f2':'#111',d?'#141414':'#fff',o.t,o.mode==='work')}catch(e){fail()}}
const io=('IntersectionObserver' in window)?new IntersectionObserver(es=>{es.forEach(e=>e.isIntersecting?vis.add(e.target):vis.delete(e.target));sched()}):null;
function scan(){pend=0;if(io)io.disconnect();vis.clear();live=[...document.querySelectorAll('.rd-javo')];let n=0;
  live.forEach(el=>{if(el.dataset.jf){if(ok&&el.getClientRects().length){let c=el.querySelector('canvas');if(!c){c=document.createElement('canvas');c.width=c.height=(+el.dataset.sz)*Math.max(2,Math.ceil(devicePixelRatio||1));el.appendChild(c)}el.classList.add('anim');paint(el)}return}
    const o=inst(el.dataset.jk),m=el.dataset.jm||'idle';if(o.req!==m){o.req=m;setMode(o,m)}
    let c=el.querySelector('canvas');
    if(ok&&n<4&&el.getClientRects().length){n++;if(!c){c=document.createElement('canvas');c.width=c.height=(+el.dataset.sz)*Math.max(2,Math.ceil(devicePixelRatio||1));el.appendChild(c);c.addEventListener('pointerdown',()=>{o.V.sq=-1.2;o.V.ht=2.4;sched()})}
      el.classList.add('anim');if(io)io.observe(el);else vis.add(el);
      if(RMQ.matches){for(let i=0;i<240;i++){o.t+=1/120;phys(o)}}paint(el)}
    else{if(c)c.remove();el.classList.remove('anim')}});
  sched()}
function req(){if(!pend)pend=requestAnimationFrame(scan)}
function sched(){if(RMQ.matches||!ok||document.hidden){cancelAnimationFrame(raf);raf=0;return}if(!raf){last=performance.now();raf=requestAnimationFrame(loop)}}
function loop(now){raf=0;const d=Math.min(.05,(now-last)/1000);last=now;let any=false;
  live.forEach(el=>{if(el.dataset.jf||!el.isConnected||!el.classList.contains('anim')||!vis.has(el))return;any=true;const o=inst(el.dataset.jk);o.t+=d;o.acc+=d;brain(o);while(o.acc>1/120){phys(o);o.acc-=1/120}paint(el)});
  if(any)raf=requestAnimationFrame(loop)}
document.addEventListener('visibilitychange',sched);
return {req,scan,_draw:draw};
})();
