// Núcleo hidrológico e hidráulico del visor. Lo usan el navegador y las pruebas en Node.
const NUCLEO = (() => {
  'use strict';
  // ---------------------------------------------------------------- descompresión (deflate sin cabecera)
  const inflar = (() => {
    const lb=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258], le=[0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
    const db=[1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577], de=[0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
    const cl=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
    function tabla(largos) {
      let max=1;
      for (const l of largos) if (l>max) max=l;
      const cuenta=new Uint32Array(max+1), sig=new Uint32Array(max+1), t=new Uint16Array(1<<max);
      for (const l of largos) if (l) cuenta[l]++;
      for (let i=1,c=0;i<=max;i++) { c=(c+cuenta[i-1])<<1; sig[i]=c; }
      for (let s=0;s<largos.length;s++) {
        const l=largos[s];
        if (!l) continue;
        let c=sig[l]++, r=0;
        for (let i=0;i<l;i++) { r=r<<1|c&1; c>>=1; }
        for (let i=r;i<1<<max;i+=1<<l) t[i]=s<<4|l;
      }
      return {t,mascara:(1<<max)-1};
    }
    const fijoL=new Uint8Array(288), fijoD=new Uint8Array(30).fill(5);
    for (let i=0;i<288;i++) fijoL[i]=i<144?8:i<256?9:i<280?7:8;
    return function (src) {
      let out=new Uint8Array(Math.max(1024,src.length*5)), o=0, p=0, buf=0, n=0;
      const bits=k => {
        while (n<k) { buf|=(src[p++]||0)<<n; n+=8; }
        const v=buf&(1<<k)-1;
        buf>>>=k; n-=k;
        return v;
      };
      const cabe=k => { if (o+k>out.length) { const b=new Uint8Array(Math.max(out.length*2,o+k)); b.set(out); out=b; } };
      const simbolo=({t,mascara}) => {
        while (n<15) { buf|=(src[p++]||0)<<n; n+=8; }
        const e=t[buf&mascara], l=e&15;
        buf>>>=l; n-=l;
        return e>>4;
      };
      for (let fin=0;!fin;) {
        fin=bits(1);
        const tipo=bits(2);
        if (tipo===0) {
          p-=n>>3; buf=n=0;
          const k=src[p]|src[p+1]<<8;
          p+=4; cabe(k); out.set(src.subarray(p,p+k),o); p+=k; o+=k;
          continue;
        }
        let L=fijoL, D=fijoD;
        if (tipo===2) {
          const hl=bits(5)+257, hd=bits(5)+1, hc=bits(4)+4, c=new Uint8Array(19), todo=new Uint8Array(hl+hd);
          for (let i=0;i<hc;i++) c[cl[i]]=bits(3);
          const t=tabla(c);
          for (let i=0;i<hl+hd;) {
            const s=simbolo(t);
            if (s<16) todo[i++]=s;
            else { const v=s===16?todo[i-1]:0; for (let r=s===16?3+bits(2):s===17?3+bits(3):11+bits(7);r--;) todo[i++]=v; }
          }
          L=todo.subarray(0,hl); D=todo.subarray(hl);
        }
        const tl=tabla(L), td=tabla(D);
        for (;;) {
          const s=simbolo(tl);
          if (s<256) { if (o===out.length) cabe(1); out[o++]=s; continue; }
          if (s===256) break;
          const k=lb[s-257]+bits(le[s-257]), d=simbolo(td), dist=db[d]+bits(de[d]);
          cabe(k);
          for (let i=0;i<k;i++,o++) out[o]=out[o-dist];
        }
      }
      return out.slice(0,o);
    };
  })();
  const tipos={u1:Uint8Array,i2:Int16Array,u2:Uint16Array,i4:Int32Array,f4:Float32Array};
  function abrir(texto) {
    const crudo=atob(texto), src=new Uint8Array(crudo.length);
    for (let i=0;i<src.length;i++) src[i]=crudo.charCodeAt(i);
    const u=inflar(src), largo=new DataView(u.buffer).getUint32(0,true), {_:lista,...cab}=JSON.parse(new TextDecoder().decode(u.subarray(4,4+largo)));
    for (const [nombre,tipo,ini,n] of lista) cab[nombre]=new tipos[tipo](u.buffer,4+largo+ini,n);
    return cab;
  }
  // índices guardados como saltos de un byte (255 = suma 255 y sigue)
  function indices(saltos) {
    let n=0;
    for (const s of saltos) if (s!==255) n++;
    const out=new Int32Array(n);
    for (let i=0,k=0,v=-1,a=0;i<saltos.length;i++) { a+=saltos[i]; if (saltos[i]!==255) { v+=a; a=0; out[k++]=v; } }
    return out;
  }
  const acumula=d => { const o=new Int32Array(d.length); for (let i=0,v=0;i<d.length;i++) o[i]=v+=d[i]; return o; };

  // ---------------------------------------------------------------- parámetros
  const base={
    cn:[45,53,66,74,74],   // número de curva por franja de altitud (0-150, 150-300, 300-450, 450-600 y >600 m)
    dcn:0,                 // ajuste del usuario
    memoria:7,             // días de vaciado del suelo
    nc:.05, nl:.08,        // rugosidad de Manning en cauce y en llanura (s/m^1/3)
    lecho:75               // infiltración en el lecho (mm/h; un tercio por encima de 300 m)
  };
  const ETAPAS=[.1,.25,.5,.75,1,1.5,2,2.5,3,4,5,6.5];
  const FRANJAS=5;
  // La lluvia aumenta con la altitud: 14 % cada 100 m hasta 700 m (estaciones de San Cristóbal y Santa Cruz).
  const altitud=z => 1+.14*Math.min(700,Math.max(0,z))/100;
  // Sección llena según el área aportante (Bieger et al., 2015; relación que usa SWAT+).
  const ancho=area => 2.70*Math.max(.02,area)**.352;
  const tirante=area => .30*Math.max(.02,area)**.213;
  const retencion=(cn,dcn) => 25400/Math.min(95,Math.max(30,cn+dcn))-254;
  // Reparto de la lluvia de una hora en cuartos de hora, según la curva IDF del INAMHI (M0221).
  const CUARTOS=[.19,.40,.23,.18];

  // Número de curva continuo de Michel, Andréassian y Perrin (2005): el suelo guarda agua y escurre más cuanto más lleno está.
  function escorrentia(lluvia,z,cn,par,humedad,sub) {
    const S=retencion(cn,par.dcn), Sa=S/3, F=altitud(z), n=lluvia.length, q=new Float32Array(n*sub), estado=new Float32Array(n);
    const vacia=Math.exp(-1/(24*par.memoria*sub));
    let V=.7*S*humedad;
    for (let h=0;h<n;h++) {
      const P=lluvia[h]*F;
      for (let k=0;k<sub;k++) {
        let p=P*(sub===4 ? (P>2 ? CUARTOS[k] : .25) : 1/sub);
        if (p>0) {
          if (V<Sa) { const falta=Math.min(p,Sa-V); V+=falta; p-=falta; }
          if (p>0) {
            const u=Math.max(0,1-(V-Sa)/S), guarda=S*(u-u/(1+u*p/S));
            V+=guarda;
            q[h*sub+k]=p-guarda;
          }
        }
        V*=vacia;
      }
      estado[h]=V/(S+Sa);
    }
    return {q,estado,S};
  }

  // ---------------------------------------------------------------- cuenca
  class Cuenca {
    constructor(datos) {
      Object.assign(this,datos);
      const t=abrir(datos.T);
      this.t=t; this.n=t.ord.length;
      this.ini=new Uint32Array(this.n+1);
      for (let i=0;i<this.n;i++) this.ini[i+1]=this.ini[i]+t.nv[i];
      this.ancho=Float32Array.from(t.A,ancho);
      this.tirante=Float32Array.from(t.A,tirante);
    }
    // Agua que puede perderse por el lecho de todos los cauces situados aguas arriba (m³/s)
    perdidas(par) {
      if (this.lecho?.par===par.lecho) return this.lecho;
      const m=new Float32Array(this.n), entra=new Int16Array(this.n), {sig,L,zi}=this.t;
      for (let i=0;i<this.n;i++) { m[i]=par.lecho*(zi[i]>300?1/3:1)/3.6e6*this.ancho[i]*L[i]; if (sig[i]>=0) entra[sig[i]]++; }
      const cola=[];
      for (let i=0;i<this.n;i++) if (!entra[i]) cola.push(i);
      while (cola.length) { const i=cola.pop(), j=sig[i]; if (j>=0) { m[j]+=m[i]; if (!--entra[j]) cola.push(j); } }
      return this.lecho={par:par.lecho,m};
    }
    // Mallas de 10 m (llanura y charcas) y de 30 m (ladera); se descomprimen al elegir la cuenca.
    malla() {
      if (this.g) return this.g;
      const g=abrir(this.G);
      g.celda=indices(g.fi); g.tramo=acumula(g.ft); g.charca=indices(g.pi); g.cual=acumula(g.pp); g.ladera=indices(g.ci);
      const nc=g.pT.length/3, fondo=new Float32Array(nc);
      for (let i=0;i<g.charca.length;i++) fondo[g.cual[i]]=Math.max(fondo[g.cual[i]],g.ph[i]*.05);
      // volumen acumulado de cada charca en diez alturas, para pasar de volumen a nivel de agua
      const vol=new Float32Array(nc*11);
      for (let i=0;i<g.charca.length;i++) { const c=g.cual[i], d=g.ph[i]*.05; for (let k=1;k<=10;k++) { const y=d-fondo[c]*(1-k/10); if (y>0) vol[c*11+k]+=y*g.cel*g.cel; } }
      g.fondo=fondo; g.vol=vol; g.nc=nc;
      return this.g=g;
    }
    // Agua en cada charca (m bajo su rebose) para una escorrentía acumulada por franja (mm)
    charcas(mm) {
      const g=this.malla(), falta=new Float32Array(g.nc);
      for (let c=0;c<g.nc;c++) {
        let v=0;
        for (let b=0;b<FRANJAS;b++) v+=g.pA[c*FRANJAS+b]*(mm[b]||0)*1000;
        let k=1;
        while (k<10 && g.vol[c*11+k]<v) k++;
        const a=g.vol[c*11+k-1], b=g.vol[c*11+k], f=Math.min(1,Math.max(0,(v-a)/Math.max(1e-6,b-a)));
        falta[c]=v>0 ? g.fondo[c]*(1-(k-1+f)/10) : Infinity;
      }
      return falta;
    }
    // Segmentos de un orden con su distancia hasta la salida: [x1, z1, x2, z2, orden, distancia1, distancia2]
    red(orden) {
      const out=[];
      for (let i=0;i<this.n;i++) {
        if (this.t.ord[i]!==orden) continue;
        const p=this.puntos(i);
        for (let k=p.length-2,d=this.t.dfin[i];k>=0;k--) { const a=p[k], b=p[k+1], l=Math.hypot(b[0]-a[0],b[1]-a[1]); out.push([a[0],a[1],b[0],b[1],orden,d+l,d]); d+=l; }
      }
      return out;
    }
    puntos(i) {
      const {xy}=this.t, out=[];
      for (let k=this.ini[i];k<this.ini[i+1];k++) out.push([xy[2*k],xy[2*k+1]]);
      return out;
    }
    // Curva de gasto por tramo: cauce rectangular + llanura medida en el DTM (altura sobre el cauce).
    hidraulica(par) {
      const clave=par.nc+'|'+par.nl;
      if (this.curvas?.clave===clave) return this.curvas;
      const nc=8, k=nc+1+ETAPAS.length, h=new Float32Array(this.n*k), q=new Float32Array(this.n*k), v=new Float32Array(this.n*k), cap=new Float32Array(this.n);
      for (let i=0;i<this.n;i++) {
        const W=this.ancho[i], D=this.tirante[i], s=Math.sqrt(this.t.S[i]);
        const cauce=(y,lleno) => { const A=W*y, R=A/(W+2*Math.min(y,lleno)); return [A,Math.min(R**(2/3)*s/par.nc,Math.sqrt(9.81*y))]; };
        for (let j=1;j<=nc;j++) { const y=D*j/nc, [A,u]=cauce(y,D); h[i*k+j]=y; v[i*k+j]=u; q[i*k+j]=A*u; }
        cap[i]=q[i*k+nc];
        ETAPAS.forEach((e,j) => {
          const c=i*k+nc+1+j, [A,u]=cauce(D+e,D), B=Math.max(0,this.t.B[i*12+j]-W), Af=Math.max(0,this.t.Af[i*12+j]-W*e);
          const R=B>0?Af/B:0;
          h[c]=D+e; v[c]=u; q[c]=Math.max(q[c-1]*1.001,A*u+(R>0?Af*Math.min(R**(2/3)*s/par.nl,Math.sqrt(9.81*R)):0));
        });
      }
      return this.curvas={clave,k,nc,h,q,v,cap};
    }
    // Calado total (m), desborde sobre la orilla (m) y velocidad del cauce (m/s) para un caudal
    nivel(i,caudal,par) {
      const {k,h,q,v}=this.hidraulica(par), a=i*k;
      if (!(caudal>0)) return {h:0,e:0,v:0};
      let j=1;
      while (j<k-1 && q[a+j]<caudal) j++;
      const f=Math.min(1,(caudal-q[a+j-1])/Math.max(1e-9,q[a+j]-q[a+j-1])), y=h[a+j-1]+(h[a+j]-h[a+j-1])*f;
      // cerca del fondo el caudal crece con y^(5/3)
      const yy=j===1 ? h[a+1]*(caudal/q[a+1])**.6 : y;
      return {h:yy,e:Math.max(0,yy-this.tirante[i]),v:v[a+j-1]+(v[a+j]-v[a+j-1])*(j===1?(caudal/q[a+1])**.4:f)};
    }
    // Lluvia de la cuenca (mm/h, a nivel del mar) como media ponderada de los puntos meteorológicos
    lluvia(porPunto) {
      const n=porPunto[0].length, out=new Float32Array(n);
      for (const [i,w] of this.pm) for (let h=0,s=porPunto[i];h<n;h++) out[h]+=w*s[h];
      return out;
    }
    exceso(lluvia,par,humedad,sub) {
      return this.zb.map((z,b) => this.ab[b]>0 ? escorrentia(lluvia,z,par.cn[b],par,humedad,sub) : null);
    }
    // Lluvia-escorrentía-tránsito. grupo[h] = intervalo de salida de cada hora (-1: no se guarda). lista = tramos.
    simular(lluvia,{par,humedad=.4,sub=4,grupo,grupos,lista,areas}) {
      const franjas=this.exceso(lluvia,par,humedad,sub), n=lluvia.length, ids=lista || Array.from({length:this.n},(_,i)=>i);
      const max=new Float32Array(grupos*ids.length), media=new Float32Array(grupos*ids.length), cuenta=new Float32Array(grupos);
      for (let h=0;h<n;h++) if (grupo[h]>=0) cuenta[grupo[h]]+=sub;
      const pierde=this.perdidas(par).m, activas=[0,1,2,3,4].filter(b=>franjas[b]), entra=new Float32Array(n*sub), aCaudal=1000*sub/3600;
      ids.forEach((i,j) => {
        const escala=areas ? areas[j]/this.t.A[i] : 1;
        entra.fill(0);
        for (const b of activas) {
          const a=this.t.ar[i*FRANJAS+b]*escala*aCaudal, q=franjas[b].q;
          if (a>0) for (let s=0;s<entra.length;s++) entra[s]+=a*q[s];
        }
        // cuatro embalses lineales en serie (K = 0,2·Tc): equivale al hidrograma unitario del SCS
        const d=Math.exp(-1/(sub*Math.max(.02,.2*this.t.Tc[i]))), c=1-d, menos=pierde[i]*escala;
        let s1=0,s2=0,s3=0,s4=0;
        for (let h=0,s=0;h<n;h++) {
          const g=grupo[h];
          for (let k=0;k<sub;k++,s++) {
            s1=s1*d+entra[s]*c; s2=s2*d+s1*c; s3=s3*d+s2*c; s4=s4*d+s3*c;
            if (g>=0 && s4>menos) { const o=g*ids.length+j, q=s4-menos; if (q>max[o]) max[o]=q; media[o]+=q; }
          }
        }
      });
      for (let g=0;g<grupos;g++) for (let j=0;j<ids.length;j++) media[g*ids.length+j]/=Math.max(1,cuenta[g]);
      return {max,media,franjas,ids,sub};
    }
  }
  // Estado de un cruce a nivel del cauce, con los límites de calado y calado·velocidad para vehículos (AIDR, Guía 7-3).
  function cruce(c,q,cuenca,par) {
    const {h,e,v}=cuenca.nivel(c.t,q,par), dv=h*v;
    const k=q<.02||h<.03 ? 0 : e>0||h>=.5||dv>=.6 ? 4 : h>=.3||dv>=.3 ? 3 : h>=.15||dv>=.15 ? 2 : 1;
    return {q,h,e,v,dv,k};
  }
  return {inflar,abrir,indices,acumula,Cuenca,escorrentia,altitud,ancho,tirante,retencion,cruce,base,ETAPAS,CUARTOS,FRANJAS};
})();
if (typeof module!=='undefined') module.exports=NUCLEO;
