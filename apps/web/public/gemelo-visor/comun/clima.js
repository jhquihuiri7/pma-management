// Datos meteorológicos en vivo: modelos (Open-Meteo), estaciones locales (GSC-USFQ, METAR, archivo o URL propia) y satélite (NASA GIBS).
const CLIMA = (() => {
  'use strict';
  const HORA=3600, DIA=86400, LOCAL=21600;
  const comunes=window.ATLAS.comunes, clave=window.ATLAS.cfg.clave, puntos=window.ATLAS.puntos;
  const km=(a,b)=>Math.hypot((a.lat-b.lat)*110.6,(a.lon-b.lon)*111.3);
  const iso=t=>new Date(t*1000).toISOString().slice(0,10), isoHora=t=>new Date(t*1000).toISOString().slice(0,19)+'Z';
  const ahoraHora=()=>Math.floor(Date.now()/3600000)*HORA;
  // ---------------------------------------------------------------- estado de cada fuente
  const fuentes={
    ifs:{nombre:'ECMWF IFS · 9 km',uso:'Lluvia y pronóstico a 10 días'},
    icon:{nombre:'DWD ICON · 13 km',uso:'Lluvia y pronóstico a 7 días'},
    imerg:{nombre:'NASA IMERG · satélite',uso:'Cuándo y dónde llueve'},
    smap:{nombre:'NASA SMAP L4 · satélite',uso:'Humedad inicial del suelo'},
    goes:{nombre:'NOAA GOES-19 · satélite',uso:'Nubes en el mapa y radiación'},
    gsc:{nombre:'Estaciones GSC-USFQ',uso:'Lluvia medida cada 5 min'},
    metar:{nombre:'Aeropuertos SEST y SEGS',uso:'Tiempo observado (METAR)'},
    propia:{nombre:'Estación propia',uso:'Archivo CSV o dirección web'}
  };
  for (const f of Object.values(fuentes)) Object.assign(f,{estado:'espera',dato:null,nota:''});
  fuentes.propia.nota='Sin datos cargados'; fuentes.goes.nota='Se consulta al usarla';
  const oyentes=new Set();
  const avisar=que=>oyentes.forEach(f=>{ try { f(que); } catch (e) { console.error(e); } });
  function marcar(id,estado,dato,nota='') { Object.assign(fuentes[id],{estado,nota}); if (dato) fuentes[id].dato=dato; avisar('estado'); }

  async function json(url,ms=35000) {
    const r=await fetch(url,{signal:AbortSignal.timeout(ms),cache:'no-store'});
    if (!r.ok) throw Error('HTTP '+r.status);
    return r.json();
  }
  async function enTandas(lista,ancho,tarea) {
    let i=0;
    await Promise.all(Array.from({length:Math.min(ancho,lista.length)},async()=>{ while (i<lista.length) await tarea(lista[i++]); }));
  }

  // ---------------------------------------------------------------- modelos
  const CAMPOS=['precipitation','cloud_cover','temperature_2m','wind_speed_10m','wind_direction_10m','is_day','shortwave_radiation'];
  const lugar=lista=>({latitude:lista.map(p=>p.lat).join(','),longitude:lista.map(p=>p.lon).join(',')});
  const comoLista=x=>Array.isArray(x)?x:[x];
  function serieModelo(respuesta,sufijo) {
    const h=respuesta.hourly, c=n=>h[n+sufijo] || h[n];
    return {t:h.time,lluvia:c('precipitation'),nube:c('cloud_cover'),temp:c('temperature_2m'),viento:c('wind_speed_10m'),dir:c('wind_direction_10m'),dia:c('is_day'),sol:c('shortwave_radiation'),alt:respuesta.elevation};
  }
  let vivo=null, archivo=new Map();
  // Pronóstico y últimos 14 días: ECMWF IFS + ICON
  async function modelosVivos(forzar=false) {
    if (!forzar && vivo && performance.now()-vivo.en<14*60000) return vivo;
    try {
      const q=new URLSearchParams({...lugar(puntos),hourly:CAMPOS.join(','),models:'ecmwf_ifs,icon_seamless',past_hours:'336',forecast_hours:'240',timeformat:'unixtime',timezone:'GMT'});
      const d=comoLista(await json('https://api.open-meteo.com/v1/forecast?'+q));
      if (d.length!==puntos.length) throw Error('Respuesta incompleta');
      vivo={en:performance.now(),reloj:Date.now(),ifs:d.map(x=>serieModelo(x,'_ecmwf_ifs')),icon:d.map(x=>serieModelo(x,'_icon_seamless'))};
      const hay=s=>s.lluvia?.some(Number.isFinite), t=Math.min(ahoraHora(),vivo.ifs[0].t.at(-1));
      marcar('ifs',hay(vivo.ifs[0])?'bien':'falla',t,hay(vivo.ifs[0])?'':'Sin valores'); marcar('icon',hay(vivo.icon[0])?'bien':'falla',t,hay(vivo.icon[0])?'':'Sin valores');
    } catch (e) {
      if (!vivo) { marcar('ifs','falla',null,'Sin conexión'); marcar('icon','falla',null,'Sin conexión'); throw e; }
      marcar('ifs','parcial',null,'Se conserva la última consulta'); marcar('icon','parcial',null,'Se conserva la última consulta');
    }
    return vivo;
  }
  // Fechas anteriores: archivo del ECMWF IFS (desde 2017) o ERA5
  async function modeloArchivo(ini,fin,lista) {
    const modelo=ini>=Date.UTC(2017,0,2)/1000 ? 'ecmwf_ifs' : 'era5', id=[iso(ini),iso(fin),modelo,lista.map(p=>p.i).join()].join('|');
    if (!archivo.has(id)) {
      const q=new URLSearchParams({...lugar(lista),hourly:CAMPOS.join(','),models:modelo,start_date:iso(ini),end_date:iso(fin),timeformat:'unixtime',timezone:'GMT'});
      archivo.set(id,json('https://archive-api.open-meteo.com/v1/archive?'+q,90000).then(d=>({modelo,series:comoLista(d).map(x=>serieModelo(x,''))})).catch(e=>{ archivo.delete(id); throw e; }));
      if (archivo.size>6) archivo.delete(archivo.keys().next().value);
    }
    return archivo.get(id);
  }

  // ---------------------------------------------------------------- satélite (NASA GIBS)
  const CAJA=[-92.2,-1.9,-88.8,1.1];
  const MAPA='https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&STYLES=&FORMAT=image/png&TRANSPARENT=true&SRS=EPSG:4326&BBOX='+CAJA.join(',');
  async function recorte(capa,w,h,tiempo) {
    const r=await fetch(MAPA+'&LAYERS='+capa+'&WIDTH='+w+'&HEIGHT='+h+'&TIME='+tiempo,{signal:AbortSignal.timeout(40000)});
    if (!r.ok) throw Error('HTTP '+r.status);
    const im=await createImageBitmap(await r.blob(),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
    const lienzo=document.createElement('canvas');
    lienzo.width=w; lienzo.height=h;
    const ctx=lienzo.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(im,0,0);
    return ctx.getImageData(0,0,w,h);
  }
  const tablas={};
  function valores(imagen,tabla) {
    const t=tablas[tabla] ??= new Map(comunes.colores[tabla]), {data}=imagen, out=new Float32Array(data.length/4).fill(NaN);
    for (let i=0;i<out.length;i++) {
      if (data[i*4+3]<128) continue;
      const c=data[i*4]<<16|data[i*4+1]<<8|data[i*4+2];
      let v=t.get(c);
      if (v===undefined) {
        let mejor=1e9;
        for (const [k,x] of comunes.colores[tabla]) {
          const d=((k>>16)-(c>>16))**2+((k>>8&255)-(c>>8&255))**2+((k&255)-(c&255))**2;
          if (d<mejor) { mejor=d; v=x; }
        }
        t.set(c,v);
      }
      out[i]=v;
    }
    return out;
  }
  // Último instante publicado de una capa
  async function ultimo(capa,matriz,dias) {
    const r=await fetch('https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/1.0.0/'+capa+'/default/'+matriz+'/all/'+iso(Date.now()/1000-dias*DIA)+'--'+iso(Date.now()/1000+DIA)+'.xml',{signal:AbortSignal.timeout(30000),cache:'no-store'});
    if (!r.ok) throw Error('HTTP '+r.status);
    const tramos=[...(await r.text()).matchAll(/<Domain>([^<]+)<\/Domain>/g)].map(m=>m[1]).join(',').split(',').filter(Boolean);
    const fines=tramos.map(t=>{ const p=t.split('/'), f=p.length>1?p[1]:p[0]; return Date.parse(f.length===10?f+'T00:00:00Z':f)/1000; }).filter(Number.isFinite);
    if (!fines.length) throw Error('Sin imágenes recientes');
    return Math.max(...fines);
  }
  // IMERG: milímetros por hora en cada punto (media de 3 × 3 celdas de 0,1°). La clave es el final de la hora.
  const imerg=new Map();
  const cajas=puntos.map(p=>{ const c=Math.floor((p.lon-CAJA[0])*10+1e-6), f=Math.floor((CAJA[3]-p.lat)*10+1e-6), l=[]; for (let a=-1;a<=1;a++) for (let b=-1;b<=1;b++) l.push((f+a)*34+c+b); return l; });
  let imergFin=null, imergEn=0;
  async function lluviaSatelite(ini,fin,progreso) {
    try {
      if (!imergFin || performance.now()-imergEn>20*60000) { imergFin=await ultimo('IMERG_Precipitation_Rate_30min','2km',4); imergEn=performance.now(); }
      const tope=Math.min(fin,imergFin+1800), faltan=[];
      for (let t=Math.ceil(ini/HORA)*HORA;t<=tope;t+=HORA) if (!imerg.has(t)) faltan.push(t);
      const reciente=tope-2*DIA;
      let hechas=0, fallos=0;
      await enTandas(faltan.reverse(),8,async t=>{
        const medias=t>reciente ? [t-HORA,t-HORA/2] : [t-HORA/2];
        try {
          const mapas=await Promise.all(medias.map(m=>recorte('IMERG_Precipitation_Rate_30min',34,30,isoHora(m)).then(x=>valores(x,'imerg'))));
          const celdas=new Float32Array(1020);
          for (const m of mapas) for (let i=0;i<1020;i++) if (m[i]>0) celdas[i]+=m[i]/mapas.length;
          imerg.set(t,{celdas,p:cajas.map(l=>l.reduce((s,i)=>s+celdas[i],0)/9)});
        } catch { fallos++; }
        if (++hechas%24===0) progreso?.(hechas/faltan.length);
      });
      const hay=[...imerg.keys()].filter(t=>t>=ini&&t<=fin);
      marcar('imerg',hay.length?(fallos>faltan.length/4?'parcial':'bien'):'falla',imergFin+1800,hay.length?'':'No hay imágenes del periodo');
      return hay.length;
    } catch (e) { marcar('imerg','falla',null,'Sin conexión con NASA GIBS'); return 0; }
  }
  // SMAP: grado de humedad (0 = mínimo, 1 = máximo de 2015-2026) en la isla
  const humedades=new Map();
  const zonas={isabela:[-1.05,.2,-91.6,-90.8],'santa-cruz':[-.8,-.45,-90.6,-90.1],'san-cristobal':[-1,-.65,-89.7,-89.2],floreana:[-1.4,-1.15,-90.6,-90.3]};
  let smapFin=null;
  async function humedadSuelo(fecha) {
    try {
      smapFin ??= await ultimo('SMAP_L4_Analyzed_Root_Zone_Soil_Moisture','2km',20);
      const inicio=Math.min(fecha,smapFin);
      if (inicio<Date.UTC(2015,3,2)/1000) return null;
      // la serie tiene días sin imagen: se busca hasta cinco días atrás
      for (let atras=0;atras<6;atras++) {
        const h=await humedadDia(iso(inicio-atras*DIA)).catch(e=>{ if (e.vacia) return null; throw e; });
        if (h) { marcar('smap','bien',smapFin+DIA/2,'Al inicio del cálculo: '+Math.round(h.w*100)+' %'); return h; }
      }
      throw Error('sin datos');
    } catch { marcar('smap','falla',null,'Sin datos de humedad'); return null; }
  }
  async function humedadDia(dia) {
      if (!humedades.has(dia)) {
        const v=valores(await recorte('SMAP_L4_Analyzed_Root_Zone_Soil_Moisture',68,60,dia),'smap'), [a,b,c,d]=zonas[clave];
        let s=0,n=0;
        for (let i=0;i<v.length;i++) { const la=CAJA[3]-(Math.floor(i/68)+.5)*.05, lo=CAJA[0]+(i%68+.5)*.05; if (Number.isFinite(v[i]) && la>=a && la<=b && lo>=c && lo<=d) { s+=v[i]; n++; } }
        if (!n) throw Object.assign(Error('sin datos'),{vacia:true});
        const [m,M]=comunes.smap[clave];
        humedades.set(dia,{dia,theta:s/n,w:Math.min(1,Math.max(0,(s/n-m)/(M-m)))});
      }
      return humedades.get(dia);
  }
  // Mediana de 3 × 3 (píxeles sueltos) y cierre de 3 × 3 (halos entre la escala gris y la de color al remuestrear)
  function mediana(v,w,h) {
    const out=new Float32Array(v), a=[];
    for (let y=1;y<h-1;y++) for (let x=1;x<w-1;x++) {
      a.length=0;
      for (let j=-1;j<2;j++) for (let i=-1;i<2;i++) { const q=v[(y+j)*w+x+i]; if (Number.isFinite(q)) a.push(q); }
      if (a.length>4) out[y*w+x]=a.sort((p,q)=>p-q)[a.length>>1];
    }
    return vecinos(vecinos(out,w,h,Math.min),w,h,Math.max);
  }
  function vecinos(v,w,h,f) {
    const out=new Float32Array(v);
    for (let y=1;y<h-1;y++) for (let x=1;x<w-1;x++) { let m=v[y*w+x]; for (let j=-1;j<2;j++) for (let i=-1;i<2;i++) { const q=v[(y+j)*w+x+i]; if (Number.isFinite(q)) m=Number.isFinite(m)?f(m,q):q; } out[y*w+x]=m; }
    return out;
  }
  // Nubes GOES-19 (canal infrarrojo limpio, °C)
  const nubes=new Map(), vacias=new Map();
  let goesFin=null, goesEn=0;
  async function nubesGOES(t) {
    try {
      if (!goesFin || performance.now()-goesEn>5*60000) { goesFin=await ultimo('GOES-East_ABI_Band13_Clean_Infrared','2km',2); goesEn=performance.now(); }
      // la última hora publicada puede llegar vacía: se retrocede de diez en diez minutos
      for (let k=0,m=Math.min(goesFin,Math.floor(t/600)*600);k<6;k++,m-=600) {
        if (!nubes.has(m)) {
          if (performance.now()-(vacias.get(m) ?? -1e9)<5*60000) continue;
          const v=valores(await recorte('GOES-East_ABI_Band13_Clean_Infrared',340,300,isoHora(m)),'b13');
          if (!v.some(Number.isFinite)) { vacias.set(m,performance.now()); continue; }
          nubes.set(m,mediana(v,340,300));
          if (nubes.size>40) nubes.delete(nubes.keys().next().value);
        }
        marcar('goes','bien',m);
        return {t:m,v:nubes.get(m),w:340,h:300};
      }
      throw Error('vacía');
    } catch { marcar('goes',goesFin?'parcial':'falla',null,'Sin imagen para esa hora'); return null; }
  }

  // ---------------------------------------------------------------- estaciones locales
  const red=comunes.estaciones.map(e=>({...e,horas:new Map(),fina:null,temp:null,dato:null}));
  red.push({id:'gsc',nombre:'GSC Puerto Baquerizo',red:'GSC-USFQ',lat:-.89565,lon:-89.6087,alt:20,isla:'san-cristobal',horas:new Map(),fina:null,temp:null,dato:null},
    {id:'sest',nombre:'Aeropuerto San Cristóbal',red:'METAR',lat:-.9102,lon:-89.6174,alt:19,isla:'san-cristobal',horas:new Map(),dato:null},
    {id:'segs',nombre:'Aeropuerto Baltra',red:'METAR',lat:-.4538,lon:-90.2659,alt:63,isla:'santa-cruz',horas:new Map(),dato:null});
  const porNombre={Junco:'junco',Mirador:'mirador','Cerro Alto':'cerro',Merceditas:'merceditas',GSC:'gsc'};
  // Totales diarios medidos (día local). 65535 = sin dato
  for (const e of [...red,...comunes.modelo]) {
    if (!e.d) continue;
    const u=NUCLEO.inflar(Uint8Array.from(atob(e.d),c=>c.charCodeAt(0)));
    e.diario=new Uint16Array(u.buffer,0,e.n); e.t0=Date.parse(e.ini+'T00:00:00Z')/1000;
    delete e.d;
  }
  const totalDia=(e,dia)=>{ const x=e.dias?.get(dia); if (x!==undefined) return x; const i=Math.round((dia-e.t0)/DIA), v=e.diario && i>=0 && i<e.diario.length ? e.diario[i] : 65535; return v===65535 ? null : v/10; };
  function serieGSC(cuerpo) {
    const out={};
    for (const b of cuerpo?.x?.data || []) for (const s of comoLista(b.data)) if (s?.name && Array.isArray(s.x)) out[s.name]=s.x.map((x,i)=>[Date.parse(x.slice(0,19)+'Z')/1000+5*HORA,s.y[i]]).filter(([t,v])=>Number.isFinite(t)&&Number.isFinite(v));
    return out;
  }
  // El visor de la USFQ publica los datos por WebSocket. Las horas de esas series están en UTC-5.
  function estacionesGSC() {
    return new Promise(resolve=>{
      let ws, listo=false, temperaturas=false;
      const fin=ok=>{ if (listo) return; listo=true; clearTimeout(reloj); try { ws?.close(); } catch {} resolve(ok); };
      const reloj=setTimeout(()=>fin(temperaturas),50000);
      try { ws=new WebSocket('wss://weathergsc.usfq.edu.ec/websocket/'); } catch { return fin(false); }
      ws.onerror=()=>fin(temperaturas);
      ws.onclose=()=>fin(temperaturas);
      ws.onmessage=({data})=>{
        let m;
        try { m=JSON.parse(data); } catch { return; }
        if (m.config) {
          const d={'.clientdata_pixelratio':1,'.clientdata_url_protocol':'https:','.clientdata_url_hostname':'weathergsc.usfq.edu.ec','.clientdata_url_port':'','.clientdata_url_pathname':'/','.clientdata_url_search':'','.clientdata_url_hash_initial':'','.clientdata_url_hash':'','.clientdata_singletons':'',variable_selection_xh:'Rain_Tot',Variable_selection_xd:'Rain_Tot'};
          for (const id of ['Time_series_xh','Time_series_xd']) Object.assign(d,{['.clientdata_output_'+id+'_width']:900,['.clientdata_output_'+id+'_height']:500,['.clientdata_output_'+id+'_hidden']:false});
          ws.send(JSON.stringify({method:'init',data:d}));
          return;
        }
        const v=m.values;
        if (!v) return;
        if (!temperaturas && v.Time_series_xd && v.Time_series_xh) {
          const horas=serieGSC(v.Time_series_xd), finas=serieGSC(v.Time_series_xh);
          for (const e of red) {
            const n=Object.keys(porNombre).find(k=>porNombre[k]===e.id);
            if (!n) continue;
            for (const [t,x] of horas[n] || []) e.horas.set(Math.round((t+60)/HORA)*HORA,x);
            e.fina=finas[n] || null;
            e.dato=Math.max(e.fina?.at(-1)?.[0] || 0,horas[n]?.at(-1)?.[0] || 0) || null;
          }
          temperaturas=true;
          const vivas=red.filter(e=>e.red==='GSC-USFQ'&&Date.now()/1000-e.dato<3*HORA);
          marcar('gsc',vivas.length?'bien':'parcial',Math.max(...red.filter(e=>e.red==='GSC-USFQ').map(e=>e.dato||0)),vivas.length?vivas.map(e=>e.nombre).join(' y ')+' en línea':'Ninguna transmite ahora');
          avisar('estaciones');
          try { ws.send(JSON.stringify({method:'update',data:{variable_selection_xh:'Air_Temp'}})); } catch { fin(true); }
        } else if (temperaturas && v.Time_series_xh) {
          const t=serieGSC(v.Time_series_xh);
          for (const [n,id] of Object.entries(porNombre)) { const e=red.find(x=>x.id===id); e.temp=t[n]?.at(-1)?.[1] ?? null; }
          avisar('estaciones');
          fin(true);
        }
      };
    }).then(ok=>{ if (!ok) marcar('gsc',red.some(e=>e.red==='GSC-USFQ'&&e.horas.size)?'parcial':'falla',null,'Sin conexión con weathergsc.usfq.edu.ec'); return ok; });
  }
  const tiempoMetar={DZ:'llovizna',RA:'lluvia',SH:'chubascos',TS:'tormenta',FG:'niebla',BR:'neblina',HZ:'calima',VC:'en las cercanías'};
  async function aeropuertos() {
    try {
      const {data}=await json('https://mesonet.agron.iastate.edu/api/1/currents.json?network=EC__ASOS');
      let hay=0;
      for (const d of data) {
        const e=red.find(x=>x.id===String(d.station).toLowerCase());
        if (!e) continue;
        const c=f=>Number.isFinite(f)?(f-32)/1.8:null, cod=String(d.wxcodes || '');
        Object.assign(e,{dato:Date.parse(d.utc_valid)/1000,temp:c(d.tmpf),humedad:d.relh,viento:Number.isFinite(d.sknt)?d.sknt*1.852:null,dir:d.drct,texto:Object.keys(tiempoMetar).filter(k=>cod.includes(k)).map(k=>tiempoMetar[k]).join(' ')||'sin lluvia',metar:d.raw});
        hay++;
      }
      marcar('metar',hay?'bien':'falla',Math.max(...red.filter(e=>e.red==='METAR').map(e=>e.dato||0))||null);
      avisar('estaciones');
    } catch { marcar('metar','falla',null,'Sin conexión'); }
  }
  // CSV histórico del GSC: fecha y una columna de lluvia diaria por estación
  const columnasGSC={junco:'junco',cerro_alto:'cerro',mirador:'mirador',merceditas:'merceditas'};
  function leerGSC(filas,cab,cf) {
    let n=0, desde='9999', hasta='';
    cab.forEach((c,i)=>{
      const e=red.find(x=>x.id===columnasGSC[c]);
      if (!e) return;
      const dias=new Map();
      for (const f of filas.slice(1)) {
        const d=f[cf].slice(0,10), t=Date.parse(d+'T00:00:00Z')/1000, v=Number(f[i]);
        if (f[i]==='' || f[i]===undefined || !Number.isFinite(v) || v<0 || !Number.isFinite(t)) continue;
        dias.set(t,v); n++;
        if (d<desde) desde=d;
        if (d>hasta) hasta=d;
      }
      if (dias.size) { e.dias=dias; e.dato=Math.max(e.dato||0,Math.max(...dias.keys())+DIA/2+LOCAL); }
    });
    if (!n) throw Error('El archivo no tiene lluvias válidas.');
    marcar('propia','bien',Date.parse(hasta)/1000+DIA/2+LOCAL,'Histórico del GSC-USFQ');
    avisar('estaciones');
    return {n,desde,hasta,horario:false};
  }
  // CSV propio: una columna de fecha y otra de lluvia en mm. Acepta el de la Fundación Charles Darwin.
  function leerCSV(texto,lugarEstacion) {
    const filas=texto.replace(/^\ufeff/,'').split(/\r?\n/).filter(l=>l.trim()), sep=[';','\t',','].sort((a,b)=>filas[0].split(b).length-filas[0].split(a).length)[0];
    const parte=l=>l.split(sep).map(x=>x.trim().replace(/^"|"$/g,'')), cab=parte(filas[0]).map(x=>x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,''));
    const cf=cab.findIndex(x=>/fecha|date|time|hora/.test(x)), cl=cab.findIndex(x=>/precip|lluvia|rain|\bmm\b/.test(x));
    if (cf>=0 && cl<0 && cab.some(x=>columnasGSC[x])) return leerGSC(filas.map(parte),cab,cf);
    if (cf<0 || cl<0) throw Error('No encuentro una columna de fecha y otra de lluvia. Usa encabezados como «fecha» y «lluvia».');
    const horas=new Map(), dias=new Map();
    let n=0, horario=false;
    for (const l of filas.slice(1)) {
      const c=parte(l), v=Number(String(c[cl]??'').replace(',','.'));
      if (c[cl]==='' || !Number.isFinite(v) || v<0) continue;
      let f=c[cf].replace('T',' ');
      const m=f.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})(.*)$/);
      if (m) f=m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0')+m[4];
      const d=f.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
      if (!d) continue;
      const t=Date.UTC(+d[1],d[2]-1,+d[3],+(d[4]||0),+(d[5]||0))/1000;
      if (d[4]!==undefined && (d[4]!=='00' && d[4]!=='0' || horario)) horario=true;
      if (d[4]!==undefined) { const h=Math.ceil((t+LOCAL+1)/HORA)*HORA; horas.set(h,(horas.get(h)||0)+v); }
      const dia=Math.floor(t/DIA)*DIA; dias.set(dia,(dias.get(dia)||0)+v);
      n++;
    }
    if (!n) throw Error('El archivo no tiene filas con fecha y lluvia válidas.');
    const ks=[...dias.keys()].sort((a,b)=>a-b), e={id:'propia',nombre:lugarEstacion.nombre,red:'Propia',lat:lugarEstacion.lat,lon:lugarEstacion.lon,alt:lugarEstacion.alt,isla:clave,horas:horario?horas:new Map(),dias,dato:horario ? [...horas.keys()].reduce((a,b)=>Math.max(a,b)) : ks.at(-1)+DIA/2+LOCAL,temp:null};
    const i=red.findIndex(x=>x.id==='propia');
    if (i>=0) red[i]=e; else red.push(e);
    marcar('propia','bien',e.dato,n+' registros · '+e.nombre);
    avisar('estaciones');
    return {n,desde:iso(ks[0]),hasta:iso(ks.at(-1)),horario};
  }

  // ---------------------------------------------------------------- lluvia combinada
  // Pesos ajustados con estaciones de 2025-2026: 0,60·IFS + 1,14·ICON (0,95·IFS cuando falta ICON), a nivel del mar.
  // IMERG mide muy poca lluvia aquí, pero acierta cuándo llueve fuerte: su total de 24 h (hasta 1,5 mm) suma 15,2 mm por mm.
  function mezclar(lista,t0,n,{ifs,icon,sat=true,medidas=true}) {
    const P=lista.map(()=>new Float32Array(n)), meteo=lista.map(()=>[]), origen=new Uint8Array(n), cubre=new Uint8Array(n);
    lista.forEach((p,k)=>{
      const a=new Map(), b=new Map();
      ifs?.[k] && ifs[k].t.forEach((t,j)=>a.set(t,j));
      icon?.[k] && icon[k].t.forEach((t,j)=>b.set(t,j));
      for (let h=0;h<n;h++) {
        const t=t0+h*HORA, i=a.get(t), j=b.get(t), x=i===undefined?null:ifs[k].lluvia[i], y=j===undefined?null:icon[k].lluvia[j];
        const hayX=Number.isFinite(x), hayY=Number.isFinite(y);
        P[k][h]=hayX&&hayY ? .6*x+1.14*y : hayX ? .95*x : hayY ? 2*y : 0;
        if (k===0) { cubre[h]=hayX||hayY?1:0; origen[h]=(hayX?1:0)|(hayY?2:0); }
        const s=i===undefined?(j===undefined?null:icon[k]):ifs[k], q=i===undefined?j:i;
        meteo[k][h]=s ? {nube:hayX&&hayY&&Number.isFinite(icon[k].nube?.[j])?(s.nube[q]+icon[k].nube[j])/2:s.nube?.[q],temp:s.temp?.[q],viento:s.viento?.[q],dir:s.dir?.[q],dia:s.dia?.[q],sol:s.sol?.[q],alt:s.alt} : null;
      }
      if (sat && imerg.size) {
        // la suma de 24 h va centrada en cada hora; se exige que esté completa
        const I=new Float32Array(n+48).fill(NaN);
        for (let h=-24;h<n+24;h++) { const v=imerg.get(t0+h*HORA); if (v) I[h+24]=v.p[p.i]; }
        for (let h=0;h<n;h++) {
          let ini=h+24-12, falta=false, s=0;
          if (!Number.isFinite(I[h+24+11])) ini=h+24-23;
          for (let q=ini;q<ini+24;q++) { if (!Number.isFinite(I[q])) { falta=true; break; } s+=I[q]; }
          if (falta) continue;
          P[k][h]=.75*P[k][h]+(s>0 ? 15.2*Math.min(s,1.5)*I[h+24]/s : 0);
          if (k===0) origen[h]|=4;
        }
      }
    });
    if (medidas) medir(lista,t0,n,P,origen);
    return {t0,n,P,meteo,origen,cubre};
  }
  function medir(lista,t0,n,P,origen) {
    const F=NUCLEO.altitud, horarias=red.filter(e=>e.horas.size), copia=P.map(p=>p.slice());
    // 1) pluviógrafos horarios: mandan a menos de 20 km y corrigen el total de 24 h en el resto del archipiélago
    lista.forEach((p,k)=>{
      const cerca=horarias.map(e=>[e,km(p,e)]).filter(([,d])=>d<=20), lejos=horarias.filter(e=>km(p,e)>20);
      const G=new Float32Array(n).fill(NaN), L=new Float32Array(n+24).fill(NaN);
      for (let h=0;h<n;h++) { let s=0,w=0; for (const [e,d] of cerca) { const v=e.horas.get(t0+h*HORA); if (Number.isFinite(v)) { const u=1/(d*d+4); s+=u*v/F(e.alt); w+=u; } } if (w) G[h]=s/w; }
      if (lejos.length) for (let h=-24;h<n;h++) { let s=0,w=0; for (const e of lejos) { const v=e.horas.get(t0+h*HORA); if (Number.isFinite(v)) { s+=v/F(e.alt); w++; } } if (w) L[h+24]=s/w; }
      for (let h=0;h<n;h++) {
        if (Number.isFinite(G[h])) { P[k][h]=.2*copia[k][h]+.8*G[h]; origen[h]|=8; continue; }
        if (cerca.some(([e])=>e.horas.size) || !lejos.length || h<23) continue;
        let g=0,b=0,c=0;
        for (let q=h-23;q<=h;q++) { if (Number.isFinite(L[q+24])) { g+=L[q+24]; c++; } b+=copia[k][q]; }
        if (c<20) continue;
        P[k][h]=b>=2 ? copia[k][h]*Math.min(5,Math.max(.2,(.5*b+.5*g)/b)) : .5*copia[k][h]+.5*L[h+24];
        origen[h]|=16;
      }
    });
    // 2) totales diarios medidos: el ritmo horario se conserva y el total del día se acerca a lo medido
    const diarias=red.filter(e=>e.diario||e.dias), dia0=Math.floor((t0-LOCAL-1)/DIA)*DIA;
    lista.forEach((p,k)=>{
      for (let d=dia0;d<=t0+n*HORA;d+=DIA) {
        const a=Math.max(0,Math.round((d+LOCAL+HORA-t0)/HORA)), b=Math.min(n-1,Math.round((d+LOCAL+DIA-t0)/HORA));
        if (b-a<20) continue;
        let conHora=0;
        for (let h=a;h<=b;h++) if (origen[h]&8) conHora++;
        if (conHora>12 && diarias.every(e=>e.id!=='propia'||km(p,e)>20)) continue;
        let s=0,w=0,cerca=1e9;
        for (const e of diarias) {
          const v=totalDia(e,d);
          if (v===null || v===undefined) continue;
          const x=km(p,e), u=1/(x*x+25);
          s+=u*v/F(e.alt); w+=u; cerca=Math.min(cerca,x);
        }
        if (!w) continue;
        const medido=s/w, peso=cerca<=25 ? .8 : .5;
        let total=0;
        for (let h=a;h<=b;h++) total+=P[k][h];
        const meta=(1-peso)*total+peso*medido;
        for (let h=a;h<=b;h++) { P[k][h]=total>1 ? P[k][h]*meta/total : meta/(b-a+1); origen[h]|=32; }
      }
    });
  }
  // Serie horaria combinada entre dos instantes para los puntos pedidos
  async function serie(ini,fin,{lista=puntos,sat=true,progreso}={}) {
    const ahora=ahoraHora(), t0=Math.ceil(ini/HORA)*HORA, n=Math.max(1,Math.round((fin-t0)/HORA)+1);
    const necesitaVivo=fin>=ahora-13*DIA;
    let v=null, viejo=null;
    if (necesitaVivo) v=await modelosVivos();
    if (!necesitaVivo || t0<v.ifs[0].t[0]) {
      const hasta=necesitaVivo ? v.ifs[0].t[0]-HORA : fin;
      try { viejo=await modeloArchivo(t0-DIA,Math.min(hasta,ahora-DIA),lista); } catch (e) { if (!v) throw e; }
    }
    const une=(a,b,k)=>{ if (!a) return b; if (!b) return a; const o={alt:b.alt}; for (const c of ['t','lluvia','nube','temp','viento','dir','dia','sol']) { const corte=b.t[0], j=a.t.findIndex(t=>t>=corte), m=j<0?a.t.length:j; o[c]=[...(a[c]||[]).slice(0,m),...(b[c]||[])]; } return o; };
    const ifs=lista.map((p,k)=>une(viejo?.series[k],v?.ifs[p.i])), icon=v ? lista.map(p=>v.icon[p.i]) : null;
    const armar=()=>({...mezclar(lista,t0,n,{ifs,icon,sat}),modelo:viejo&&!v?viejo.modelo:'ecmwf_ifs',conArchivo:!!viejo});
    return {armar,t0,n};
  }

  // ---------------------------------------------------------------- probabilidad (ensambles)
  const ensambles=new Map();
  async function ensamble(p) {
    const e=ensambles.get(p.i);
    if (e && performance.now()-e.en<3*HORA*1000) return e;
    const q=new URLSearchParams({latitude:p.lat,longitude:p.lon,hourly:'precipitation',models:'ecmwf_ifs025',forecast_days:'5',timeformat:'unixtime',timezone:'GMT'});
    const {hourly}=await json('https://ensemble-api.open-meteo.com/v1/ensemble?'+q), m=Object.keys(hourly).filter(k=>k.startsWith('precipitation')).map(k=>hourly[k]);
    if (m.length<10) throw Error('Ensamble incompleto');
    const r={en:performance.now(),t:hourly.time,m};
    ensambles.set(p.i,r);
    return r;
  }
  return {marcar,fuentes,red,puntos,serie,mezclar,modelosVivos,modeloArchivo,lluviaSatelite,humedadSuelo,nubesGOES,estacionesGSC,aeropuertos,leerCSV,totalDia,ensamble,imerg,km,ahoraHora,
    get vivo(){ return vivo; },get imergFin(){ return imergFin; },CAJA,escuchar:f=>oyentes.add(f)};
})();
